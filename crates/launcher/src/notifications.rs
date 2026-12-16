use crate::windows::wide;
use serde::Deserialize;
use std::{
    fs,
    mem::size_of,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    time::{Duration, Instant, SystemTime},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::Gdi::*,
    System::LibraryLoader::GetModuleHandleW,
    UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
};

#[derive(Deserialize, Default)]
struct Status {
    state: String,
    capture_run_id: Option<String>,
    last_run_id: Option<String>,
    last_exit_code: Option<i32>,
}

#[derive(Debug, PartialEq)]
enum Notice {
    Ready,
    Finished,
    Failed(i32),
}

// The watcher publishes a heartbeat for the same run every two seconds.
// Ignore a pre-existing ready or failed state when the launcher itself starts.
fn transition(old: &Status, new: &Status) -> Option<Notice> {
    if new.state == "ready"
        && new.capture_run_id.is_some()
        && (old.state != "ready" || old.capture_run_id != new.capture_run_id)
    {
        return Some(Notice::Ready);
    }
    if new.capture_run_id.is_none()
        && new.last_run_id.is_some()
        && (old.capture_run_id == new.last_run_id || old.last_run_id != new.last_run_id)
    {
        return match new.last_exit_code {
            Some(0) => Some(Notice::Finished),
            Some(code) => Some(Notice::Failed(code)),
            None => None,
        };
    }
    None
}

fn read_status(file: &Path) -> Option<Status> {
    let meta = fs::metadata(file).ok()?;
    if meta.len() > 65536 || meta.modified().ok()?.elapsed().ok()? > Duration::from_secs(15) {
        return None;
    }
    let text = fs::read_to_string(file).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

pub struct Notifications {
    file: PathBuf,
    previous: Status,
    modified: Option<SystemTime>,
    next_poll: Instant,
    popup: Option<(Popup, Instant)>,
}

impl Notifications {
    pub fn new(data: &Path) -> Self {
        let file = data.join("auto-capture/status.json");
        Self {
            previous: read_status(&file).unwrap_or_default(),
            file,
            modified: None,
            next_poll: Instant::now(),
            popup: None,
        }
    }

    pub fn update(&mut self, english: bool) {
        let now = Instant::now();
        if self.popup.as_ref().is_some_and(|(_, end)| now >= *end) {
            self.popup = None;
        }
        if now < self.next_poll {
            return;
        }
        self.next_poll = now + Duration::from_millis(500);
        let Ok(modified) = fs::metadata(&self.file).and_then(|m| m.modified()) else {
            return;
        };
        if Some(modified) == self.modified {
            return;
        }
        let Some(status) = read_status(&self.file) else {
            return;
        };
        self.modified = Some(modified);
        let event = transition(&self.previous, &status);
        self.previous = status;
        if let Some(event) = event {
            let text = match (event, english) {
                (Notice::Ready, false) => {
                    "Захват начался\nCtrl+Shift+O  ·  Открыть оверлей".to_owned()
                }
                (Notice::Ready, true) => {
                    "Capture started\nCtrl+Shift+O  ·  Open overlay".to_owned()
                }
                (Notice::Finished, false) => "Захват завершён".to_owned(),
                (Notice::Finished, true) => "Capture finished".to_owned(),
                (Notice::Failed(code), false) => {
                    format!("Ошибка захвата\nКод {code}  ·  См. «Захваты и снимки»")
                }
                (Notice::Failed(code), true) => {
                    format!("Capture failed\nCode {code}  ·  See Captures & Snapshots")
                }
            };
            self.popup = Popup::show(&text).map(|p| (p, now + Duration::from_secs(5)));
        }
    }
}

// A separate click-through window also works when the WebView is hidden or the game just quit.
struct Popup(HWND);

impl Drop for Popup {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
        }
    }
}

impl Popup {
    fn show(text: &str) -> Option<Self> {
        unsafe {
            let class = wide("VisionOverlayCaptureNotification");
            let module = GetModuleHandleW(null());
            let wc = WNDCLASSW {
                lpfnWndProc: Some(paint_popup),
                hInstance: module,
                lpszClassName: class.as_ptr(),
                ..Default::default()
            };
            if RegisterClassW(&wc) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                return None;
            }
            let foreground = GetForegroundWindow();
            let monitor = MonitorFromWindow(foreground, MONITOR_DEFAULTTOPRIMARY);
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return None;
            }
            let dpi = GetDpiForWindow(foreground).max(96) as i32;
            let scale = |v| v * dpi / 96;
            let width = scale(392);
            let height = scale(if text.contains('\n') { 94 } else { 72 });
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_LAYERED
                    | WS_EX_TRANSPARENT,
                class.as_ptr(),
                wide(text).as_ptr(),
                WS_POPUP,
                info.rcWork.right - width - scale(24),
                info.rcWork.top + scale(24),
                width,
                height,
                null_mut(),
                null_mut(),
                module,
                null(),
            );
            if hwnd.is_null() {
                return None;
            }
            SetLayeredWindowAttributes(hwnd, 0, 245, LWA_ALPHA);
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            Some(Self(hwnd))
        }
    }
}

unsafe extern "system" fn paint_popup(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_NCHITTEST {
            return HTTRANSPARENT as LRESULT;
        }
        if msg != WM_PAINT {
            return DefWindowProcW(hwnd, msg, w, l);
        }
        let mut ps = PAINTSTRUCT::default();
        let dc = BeginPaint(hwnd, &mut ps);
        let mut rect = RECT::default();
        GetClientRect(hwnd, &mut rect);
        let brush = CreateSolidBrush(0x0018140c);
        FillRect(dc, &rect, brush);
        DeleteObject(brush);
        let dpi = GetDpiForWindow(hwnd) as i32;
        let scale = |v| v * dpi / 96;
        let mut text = [0u16; 192];
        let len = GetWindowTextW(hwnd, text.as_mut_ptr(), text.len() as i32);
        let body = String::from_utf16_lossy(&text[..len as usize]);
        SetBkMode(dc, TRANSPARENT as i32);
        rect.left = scale(18);
        for (index, line) in std::iter::once("◇  VISION OVERLAY")
            .chain(body.lines())
            .enumerate()
        {
            let title = index == 0;
            let font = CreateFontW(
                -scale(if title { 13 } else { 16 }),
                0,
                0,
                0,
                if index == 2 { 400 } else { 600 },
                0,
                0,
                0,
                1,
                0,
                0,
                0,
                0,
                wide("Segoe UI").as_ptr(),
            );
            let old = SelectObject(dc, font);
            SetTextColor(dc, if title { 0x00bfd886 } else { 0x00e6e5db });
            rect.top = scale(10 + index as i32 * 23);
            let mut buffer = wide(line);
            DrawTextW(
                dc,
                buffer.as_mut_ptr(),
                -1,
                &mut rect,
                DT_NOPREFIX | DT_SINGLELINE,
            );
            SelectObject(dc, old);
            DeleteObject(font);
        }
        EndPaint(hwnd, &ps);
        0
    }
}

#[test]
fn notice_per_transition_including_short_failed_runs() {
    let idle = Status::default();
    let run = |state: &str| Status {
        state: state.into(),
        capture_run_id: Some("run".into()),
        last_run_id: Some("run".into()),
        ..Status::default()
    };
    let stopped = |code| Status {
        last_run_id: Some("run".into()),
        last_exit_code: Some(code),
        ..Status::default()
    };
    assert_eq!(transition(&idle, &run("starting")), None);
    assert_eq!(
        transition(&run("starting"), &run("ready")),
        Some(Notice::Ready)
    );
    assert_eq!(transition(&run("ready"), &run("ready")), None);
    assert_eq!(transition(&run("ready"), &run("stopping")), None);
    assert_eq!(
        transition(&run("stopping"), &stopped(0)),
        Some(Notice::Finished)
    );
    assert_eq!(
        transition(&run("ready"), &stopped(2)),
        Some(Notice::Failed(2))
    );
    assert_eq!(transition(&idle, &stopped(-1)), Some(Notice::Failed(-1)));
    assert_eq!(transition(&stopped(2), &stopped(2)), None);
    assert_eq!(transition(&run("ready"), &idle), None);
}

#[test]
fn ignores_stale_and_truncated_watcher_data() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("status.json");
    fs::write(&file, b"{").unwrap();
    assert!(read_status(&file).is_none());
    fs::write(
        &file,
        "\u{feff}{\"state\":\"ready\",\"capture_run_id\":\"abc\"}",
    )
    .unwrap();
    assert_eq!(read_status(&file).unwrap().state, "ready");
    fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(30))
        .unwrap();
    assert!(read_status(&file).is_none());
}
