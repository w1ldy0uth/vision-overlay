use crate::windows::wide;
use anyhow::{Result, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde::Deserialize;
use std::{
    cell::{Cell, RefCell},
    ptr::{null, null_mut},
    rc::Rc,
};
use windows_sys::Win32::{
    Foundation::*, Graphics::Gdi::*, System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::*,
};

const MAX_ROWS: usize = 5;
const ICON_SIZE: i32 = 32;
const ICON_BYTES: usize = (ICON_SIZE * ICON_SIZE * 4) as usize;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case", deny_unknown_fields)]
enum Message {
    ResourceHud {
        rows: Vec<MessageRow>,
        #[serde(default)]
        language: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MessageRow {
    label: String,
    count: String,
    icon: Option<String>,
}

#[derive(PartialEq, Eq)]
struct Row {
    fallback: String,
    count: String,
    icon: Option<Vec<u8>>,
}

#[derive(Default)]
pub struct HudState {
    rows: RefCell<Vec<Row>>,
    changed: Cell<bool>,
    english: Cell<bool>,
}

impl HudState {
    pub fn receive(&self, json: &str) {
        if json.len() > 32 * 1024 {
            return;
        }
        let Ok(Message::ResourceHud { rows, language }) = serde_json::from_str(json) else {
            return;
        };
        self.english.set(language.as_deref() == Some("en"));
        if rows.len() > MAX_ROWS || rows.iter().any(|row| row.count.len() > 96) {
            return;
        }
        let rows = rows
            .into_iter()
            .map(|row| Row {
                fallback: row.label.chars().next().unwrap_or('◇').to_string(),
                count: row.count,
                icon: row.icon.and_then(decode_icon),
            })
            .collect::<Vec<_>>();
        let mut current = self.rows.borrow_mut();
        if *current != rows {
            *current = rows;
            self.changed.set(true);
        }
    }

    pub fn has_rows(&self) -> bool {
        !self.rows.borrow().is_empty()
    }
}

fn decode_icon(base64: String) -> Option<Vec<u8>> {
    let pixels = BASE64_STANDARD.decode(base64).ok()?;
    (pixels.len() == ICON_BYTES).then_some(pixels)
}

fn scale(size: i32, dpi: u32) -> i32 {
    (size * dpi as i32 + 48) / 96
}

#[derive(PartialEq, Eq)]
struct Placement {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    dpi: u32,
}

pub struct HudWindow {
    hwnd: HWND,
    state: Rc<HudState>,
    placement: Option<Placement>,
}

impl HudWindow {
    pub fn english(&self) -> bool {
        self.state.english.get()
    }

    pub fn new(state: Rc<HudState>) -> Result<Self> {
        let class_name = wide("VisionOverlayResourceHud");
        let hwnd = unsafe {
            let module = GetModuleHandleW(null());
            let class = WNDCLASSW {
                lpfnWndProc: Some(DefWindowProcW),
                hInstance: module,
                lpszClassName: class_name.as_ptr(),
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                ensure!(
                    GetLastError() == ERROR_CLASS_ALREADY_EXISTS,
                    "Cannot register resource HUD"
                );
            }
            CreateWindowExW(
                WS_EX_TOOLWINDOW
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_LAYERED
                    | WS_EX_TRANSPARENT,
                class_name.as_ptr(),
                wide("Vision Overlay · Resources").as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                null_mut(),
                null_mut(),
                module,
                null(),
            )
        };
        ensure!(!hwnd.is_null(), "Cannot create resource HUD");
        Ok(Self {
            hwnd,
            state,
            placement: None,
        })
    }

    pub fn has_rows(&self) -> bool {
        self.state.has_rows()
    }

    pub fn update(&mut self, game: Option<([i32; 4], u32)>) {
        let placement = game.and_then(|([x, y, width, height], dpi)| {
            let dpi = dpi.max(96);
            let rows = self.state.rows.borrow();
            let longest = rows.iter().map(|row| row.count.chars().count()).max()? as i32;
            let margin = scale(16, dpi);
            let panel_width = scale(62 + 10 * longest, dpi).min(width - 2 * margin);
            let panel_height = scale(12 + 36 * rows.len() as i32, dpi);
            (panel_width >= scale(96, dpi) && height >= panel_height).then_some(Placement {
                x: x + margin,
                y: y + (height - panel_height) / 2,
                width: panel_width,
                height: panel_height,
                dpi,
            })
        });
        let Some(target) = placement else {
            if self.placement.take().is_some() {
                unsafe { ShowWindow(self.hwnd, SW_HIDE) };
            }
            return;
        };
        if self.placement.as_ref() == Some(&target) && !self.state.changed.get() {
            return;
        }
        if render_layer(self.hwnd, &target, &self.state.rows.borrow()) {
            if self.placement.is_none()
                && unsafe {
                    SetWindowPos(
                        self.hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    )
                } == 0
            {
                return;
            }
            self.placement = Some(target);
            self.state.changed.set(false);
        }
    }
}

impl Drop for HudWindow {
    fn drop(&mut self) {
        unsafe { DestroyWindow(self.hwnd) };
    }
}

fn render_layer(hwnd: HWND, target: &Placement, rows: &[Row]) -> bool {
    let width = target.width as usize;
    let height = target.height as usize;
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: target.width,
            biHeight: -target.height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        },
        ..Default::default()
    };
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return false;
        }
        let mut bits = null_mut();
        let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if bitmap.is_null() {
            DeleteDC(dc);
            return false;
        }
        let old_bitmap = SelectObject(dc, bitmap);
        std::ptr::write_bytes(bits.cast::<[u8; 4]>(), 0, width * height);
        draw_labels(dc, target, rows);
        GdiFlush();
        let pixels = std::slice::from_raw_parts_mut(bits.cast::<[u8; 4]>(), width * height);
        mask_text(pixels, width);
        for (index, row) in rows.iter().enumerate() {
            if let Some(icon) = &row.icon {
                draw_icon(pixels, width, target.dpi, index, icon);
            }
        }
        let position = POINT {
            x: target.x,
            y: target.y,
        };
        let size = SIZE {
            cx: target.width,
            cy: target.height,
        };
        let origin = POINT::default();
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let updated = UpdateLayeredWindow(
            hwnd,
            null_mut(),
            &position,
            &size,
            dc,
            &origin,
            0,
            &blend,
            ULW_ALPHA,
        ) != 0;
        SelectObject(dc, old_bitmap);
        DeleteObject(bitmap);
        DeleteDC(dc);
        updated
    }
}

fn draw_labels(dc: HDC, target: &Placement, rows: &[Row]) {
    let dpi = target.dpi;
    unsafe {
        SetBkMode(dc, TRANSPARENT as i32);
        SetTextColor(dc, 0x00ff_ffff);
        let font = CreateFontW(
            -scale(17, dpi),
            0,
            0,
            0,
            FW_SEMIBOLD as i32,
            0,
            0,
            0,
            DEFAULT_CHARSET.into(),
            OUT_DEFAULT_PRECIS.into(),
            CLIP_DEFAULT_PRECIS.into(),
            ANTIALIASED_QUALITY.into(),
            DEFAULT_PITCH.into(),
            wide("Segoe UI").as_ptr(),
        );
        let previous_font = if font.is_null() {
            null_mut()
        } else {
            SelectObject(dc, font)
        };
        for (index, row) in rows.iter().enumerate() {
            let y = scale(6 + index as i32 * 36, dpi);
            let left = scale(10, dpi);
            let icon = scale(30, dpi);
            if row.icon.is_none() {
                let mut slot = RECT {
                    left,
                    top: y,
                    right: left + icon,
                    bottom: y + scale(36, dpi),
                };
                DrawTextW(
                    dc,
                    wide(&row.fallback).as_ptr(),
                    -1,
                    &mut slot,
                    DT_NOPREFIX | DT_CENTER | DT_SINGLELINE | DT_VCENTER,
                );
            }
            let mut text = RECT {
                left: scale(48, dpi),
                top: y,
                right: target.width - left,
                bottom: y + scale(36, dpi),
            };
            DrawTextW(
                dc,
                wide(&row.count).as_ptr(),
                -1,
                &mut text,
                DT_NOPREFIX | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS,
            );
        }
        if !font.is_null() {
            SelectObject(dc, previous_font);
            DeleteObject(font);
        }
    }
}

fn mask_text(pixels: &mut [[u8; 4]], width: usize) {
    // GDI produces grayscale coverage. Convert it to premultiplied alpha,
    // with one neighboring pixel of black outline around the glyphs.
    let coverage: Vec<u8> = pixels.iter().map(|pixel| pixel[0]).collect();
    for (index, pixel) in pixels.iter_mut().enumerate() {
        let white = coverage[index];
        let x = index % width;
        let left = if x > 0 { coverage[index - 1] } else { 0 };
        let right = if x + 1 < width {
            coverage[index + 1]
        } else {
            0
        };
        let up = if index >= width {
            coverage[index - width]
        } else {
            0
        };
        let down = coverage.get(index + width).copied().unwrap_or(0);
        *pixel = [
            white,
            white,
            white,
            white.max(left).max(right).max(up).max(down),
        ];
    }
}

fn draw_icon(pixels: &mut [[u8; 4]], width: usize, dpi: u32, row: usize, icon: &[u8]) {
    let x = scale(10, dpi) as usize;
    let y = scale(9 + row as i32 * 36, dpi) as usize;
    let size = scale(30, dpi) as usize;
    let source_size = ICON_SIZE as usize;
    for dy in 0..size {
        for dx in 0..size {
            let source = ((dy * source_size / size) * source_size + dx * source_size / size) * 4;
            let alpha = icon[source + 3];
            let premultiply = |color| (u16::from(color) * u16::from(alpha) / 255) as u8;
            pixels[(y + dy) * width + x + dx] = [
                premultiply(icon[source + 2]),
                premultiply(icon[source + 1]),
                premultiply(icon[source]),
                alpha,
            ];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_valid_resource_messages_change_the_rows() {
        let state = HudState::default();
        let row = json!({"label":"Мята","count":"2 / 3","icon":null});
        state.receive(&json!({"type":"resource-hud","rows":vec![row.clone(); 5]}).to_string());
        assert_eq!(state.rows.borrow().len(), 5);
        state.receive(&json!({"type":"resource-hud","rows":vec![row; 6]}).to_string());
        assert_eq!(state.rows.borrow().len(), 5);
        state.receive(r#"{"type":"resource-hud","rows":[]}"#);
        assert!(!state.has_rows());
    }

    #[test]
    fn text_outline_leaves_empty_space_transparent() {
        let mut pixels = [[0; 4]; 9];
        pixels[4] = [255; 4];
        mask_text(&mut pixels, 3);
        assert_eq!(pixels[4], [255; 4]);
        assert_eq!(pixels[1], [0, 0, 0, 255]);
        assert_eq!(pixels[0], [0; 4]);
    }
}
