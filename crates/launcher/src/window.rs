use crate::{
    hud::{HudState, HudWindow},
    windows::{Handle, open, wide},
};
use anyhow::{Context, Result, ensure};
use std::{
    cell::{Cell, RefCell},
    path::Path,
    ptr::{null, null_mut},
    rc::Rc,
    sync::mpsc,
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::Foundation as ComTypes,
    core::{Interface, PCWSTR, PWSTR},
};
use windows_sys::Win32::{
    Foundation::*,
    Graphics::{
        Dwm::DwmExtendFrameIntoClientArea,
        Gdi::{BLACK_BRUSH, ClientToScreen, GetStockObject},
    },
    System::{
        Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
        LibraryLoader::GetModuleHandleW,
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
    },
    UI::{
        Controls::MARGINS,
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, GetKeyState, VK_CONTROL, VK_F1, VK_F24, VK_LBUTTON, VK_MENU, VK_SHIFT,
        },
        WindowsAndMessaging::*,
    },
};

struct Apartment;
impl Apartment {
    fn new() -> Result<Self> {
        windows::core::HRESULT(unsafe { CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) })
            .ok()?;
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

#[derive(Clone, Copy)]
pub struct GameWindow {
    hwnd: HWND,
    pid: u32,
}

impl GameWindow {
    pub fn foreground() -> Option<Self> {
        let hwnd = unsafe { GetForegroundWindow() };
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        let process = Handle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
        if process.0.is_null() {
            return None;
        }
        let mut image = [0u16; 32768];
        let mut length = image.len() as u32;
        if unsafe { QueryFullProcessImageNameW(process.0, 0, image.as_mut_ptr(), &mut length) } == 0
        {
            return None;
        }
        let image = String::from_utf16_lossy(&image[..length as usize]);
        Path::new(&image)
            .file_name()?
            .to_str()?
            .eq_ignore_ascii_case("GenshinImpact.exe")
            .then_some(Self { hwnd, pid })
    }

    fn client_bounds(self) -> Option<[i32; 4]> {
        let mut pid = 0;
        let mut size = RECT::default();
        let mut origin = POINT::default();
        unsafe {
            GetWindowThreadProcessId(self.hwnd, &mut pid);
            if pid != self.pid
                || IsIconic(self.hwnd) != 0
                || IsWindowVisible(self.hwnd) == 0
                || GetClientRect(self.hwnd, &mut size) == 0
                || ClientToScreen(self.hwnd, &mut origin) == 0
                || size.right <= 0
                || size.bottom <= 0
            {
                return None;
            }
        }
        Some([origin.x, origin.y, size.right, size.bottom])
    }

    fn moving(self) -> bool {
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        unsafe {
            let thread = GetWindowThreadProcessId(self.hwnd, null_mut());
            (thread != 0
                && GetGUIThreadInfo(thread, &mut info) != 0
                && info.flags & GUI_INMOVESIZE != 0)
                || GetAsyncKeyState(i32::from(VK_LBUTTON)) < 0
        }
    }
}

#[derive(Default)]
struct WindowState {
    controller: RefCell<Option<ICoreWebView2Controller>>,
    close: Cell<bool>,
}

fn resize_view(hwnd: HWND, controller: &ICoreWebView2Controller) -> windows::core::Result<()> {
    let mut rect = RECT::default();
    unsafe {
        if GetClientRect(hwnd, &mut rect) != 0 {
            controller.SetBounds(ComTypes::RECT {
                left: 0,
                top: 0,
                right: rect.right,
                bottom: rect.bottom,
            })?;
        }
    }
    Ok(())
}

unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        if message == WM_NCCREATE {
            let create = &*(l as *const CREATESTRUCTW);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, create.lpCreateParams as isize);
        }
        let state = (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const WindowState).as_ref();
        if let Some(state) = state {
            match message {
                WM_CLOSE => {
                    state.close.set(true);
                    return 0;
                }
                WM_SIZE | WM_MOVE => {
                    let controller = state.controller.borrow().clone();
                    if let Some(controller) = controller {
                        let _ = if message == WM_SIZE {
                            resize_view(hwnd, &controller)
                        } else {
                            controller.NotifyParentWindowPositionChanged()
                        };
                    }
                }
                WM_DPICHANGED if GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_POPUP == 0 => {
                    let rect = &*(l as *const RECT);
                    SetWindowPos(
                        hwnd,
                        null_mut(),
                        rect.left,
                        rect.top,
                        rect.right - rect.left,
                        rect.bottom - rect.top,
                        SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                    return 0;
                }
                WM_NCDESTROY => {
                    SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                }
                _ => {}
            }
        }
        DefWindowProcW(hwnd, message, w, l)
    }
}

struct Frame {
    hwnd: HWND,
    state: Box<WindowState>,
}

impl Frame {
    fn new(overlay: bool) -> Result<Self> {
        let mut state = Box::<WindowState>::default();
        let name = wide("VisionOverlayAppWindow");
        let (title, extended, style) = if overlay {
            (
                "Vision Overlay · Game",
                WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
                WS_POPUP,
            )
        } else {
            ("Vision Overlay", WS_EX_APPWINDOW, WS_OVERLAPPEDWINDOW)
        };
        let hwnd = unsafe {
            let module = GetModuleHandleW(null());
            let class = WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: module,
                lpszClassName: name.as_ptr(),
                hCursor: LoadCursorW(null_mut(), IDC_ARROW),
                hIcon: crate::windows::app_icon(),
                hbrBackground: GetStockObject(BLACK_BRUSH),
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                ensure!(
                    GetLastError() == ERROR_CLASS_ALREADY_EXISTS,
                    "Cannot register the desktop window"
                );
            }
            CreateWindowExW(
                extended,
                name.as_ptr(),
                wide(title).as_ptr(),
                style | WS_CLIPCHILDREN,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                null_mut(),
                null_mut(),
                module,
                (&mut *state as *mut WindowState).cast(),
            )
        };
        ensure!(!hwnd.is_null(), "Cannot create the desktop window");
        Ok(Self { hwnd, state })
    }
}

impl Drop for Frame {
    fn drop(&mut self) {
        unsafe { DestroyWindow(self.hwnd) };
    }
}

fn set_page_mode(webview: &ICoreWebView2, overlay: bool) -> windows::core::Result<()> {
    unsafe {
        let settings = webview.Settings()?;
        settings.SetAreDefaultContextMenusEnabled(!overlay)?;
        settings.SetIsZoomControlEnabled(!overlay)?;
        if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() {
            settings.SetAreBrowserAcceleratorKeysEnabled(!overlay)?;
        }
    }
    let script = wide(if overlay {
        "document.documentElement.classList.add('game-overlay')"
    } else {
        "document.documentElement.classList.remove('game-overlay')"
    });
    unsafe { webview.ExecuteScript(PCWSTR(script.as_ptr()), None) }
}

fn external_link(uri: &str, initiated: bool) {
    if initiated && (uri.starts_with("https://") || uri.starts_with("http://")) {
        let _ = open(uri);
    }
}

fn block_shortcut(overlay: bool, key: u32, ctrl: bool, alt: bool, shift: bool) -> bool {
    if !overlay || (key == u32::from(b'O') && ctrl && shift && !alt) {
        return false;
    }
    ctrl || alt || (u32::from(VK_F1)..=u32::from(VK_F24)).contains(&key)
}

fn configure_webview(
    webview: &ICoreWebView2,
    url: &str,
    mode: Rc<Cell<bool>>,
    hud: Rc<HudState>,
) -> Result<()> {
    let allowed = url.to_owned();
    let guard = NavigationStartingEventHandler::create(Box::new(move |_, args| {
        if let Some(args) = args {
            let mut uri = PWSTR::null();
            let mut initiated = false.into();
            unsafe {
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !uri.starts_with(&allowed) {
                    args.SetCancel(true)?;
                    args.IsUserInitiated(&mut initiated)?;
                    external_link(&uri, initiated.as_bool());
                }
            }
        }
        Ok(())
    }));
    let links = NewWindowRequestedEventHandler::create(Box::new(|_, args| {
        if let Some(args) = args {
            let mut uri = PWSTR::null();
            let mut initiated = false.into();
            unsafe {
                args.SetHandled(true)?;
                args.IsUserInitiated(&mut initiated)?;
                args.Uri(&mut uri)?;
                external_link(&take_pwstr(uri), initiated.as_bool());
            }
        }
        Ok(())
    }));
    let loaded = NavigationCompletedEventHandler::create(Box::new(move |sender, _| {
        if let Some(sender) = sender {
            set_page_mode(&sender, mode.get())?;
        }
        Ok(())
    }));
    let local_origin = url.to_owned();
    let messages = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
        if let Some(args) = args {
            unsafe {
                let mut source = PWSTR::null();
                args.Source(&mut source)?;
                if take_pwstr(source).starts_with(&local_origin) {
                    let mut json = PWSTR::null();
                    args.WebMessageAsJson(&mut json)?;
                    hud.receive(&take_pwstr(json));
                }
            }
        }
        Ok(())
    }));
    unsafe {
        let settings = webview.Settings()?;
        settings.SetIsWebMessageEnabled(true)?;
        webview.add_NavigationStarting(&guard, &mut 0)?;
        webview.add_NewWindowRequested(&links, &mut 0)?;
        webview.add_NavigationCompleted(&loaded, &mut 0)?;
        webview.add_WebMessageReceived(&messages, &mut 0)?;
        webview.Navigate(PCWSTR(wide(url).as_ptr()))?;
    }
    Ok(())
}

pub struct AppWindow {
    desktop: Frame,
    overlay: Frame,
    hud: HudWindow,
    controller: ICoreWebView2Controller,
    webview: ICoreWebView2,
    mode: Rc<Cell<bool>>,
    game: Option<OverlaySession>,
    _apartment: Apartment,
}

struct OverlaySession {
    window: GameWindow,
    bounds: [i32; 4],
    focus_attempts: u8,
}

const OVERLAY_FOCUS_ATTEMPTS: u8 = 5;

impl AppWindow {
    pub fn new(url: &str, profile_dir: &Path) -> Result<Self> {
        let apartment = Apartment::new()?;
        let desktop = Frame::new(false)?;
        let overlay = Frame::new(true)?;
        let margins = MARGINS {
            cxLeftWidth: -1,
            ..Default::default()
        };
        windows::core::HRESULT(unsafe { DwmExtendFrameIntoClientArea(overlay.hwnd, &margins) })
            .ok()?;
        let profile_dir = wide(profile_dir);
        let (send, receive) = mpsc::channel();
        CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
            Box::new(move |handler| unsafe {
                CreateCoreWebView2EnvironmentWithOptions(
                    PCWSTR::null(),
                    PCWSTR(profile_dir.as_ptr()),
                    None,
                    &handler,
                )
                .map_err(webview2_com::Error::WindowsError)
            }),
            Box::new(move |status, environment| {
                let _ = send.send(status.map(|_| environment));
                Ok(())
            }),
        )
        .context("Microsoft Edge WebView2 Runtime is required for the desktop window")?;
        let environment = receive.recv()??.context("WebView2 environment missing")?;
        let parent = ComTypes::HWND(desktop.hwnd);
        let (send, receive) = mpsc::channel();
        CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
            Box::new(move |handler| unsafe {
                environment
                    .CreateCoreWebView2Controller(parent, &handler)
                    .map_err(webview2_com::Error::WindowsError)
            }),
            Box::new(move |status, controller| {
                let _ = send.send(status.map(|_| controller));
                Ok(())
            }),
        )?;
        let controller = receive.recv()??.context("WebView2 controller missing")?;
        *desktop.state.controller.borrow_mut() = Some(controller.clone());
        let webview = unsafe {
            controller
                .cast::<ICoreWebView2Controller2>()?
                .SetDefaultBackgroundColor(COREWEBVIEW2_COLOR::default())?;
            resize_view(desktop.hwnd, &controller)?;
            controller.SetIsVisible(true)?;
            controller.CoreWebView2()?
        };
        let mode = Rc::new(Cell::new(false));
        let hud = Rc::new(HudState::default());
        let active = mode.clone();
        let shortcuts = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                unsafe {
                    let mut key = 0;
                    args.VirtualKey(&mut key)?;
                    let down = |v: u16| GetKeyState(i32::from(v)) < 0;
                    if block_shortcut(
                        active.get(),
                        key,
                        down(VK_CONTROL),
                        down(VK_MENU),
                        down(VK_SHIFT),
                    ) {
                        args.SetHandled(true)?;
                    }
                }
            }
            Ok(())
        }));
        unsafe {
            controller.add_AcceleratorKeyPressed(&shortcuts, &mut 0)?;
        }
        configure_webview(&webview, url, mode.clone(), hud.clone())?;
        Ok(Self {
            desktop,
            overlay,
            hud: HudWindow::new(hud)?,
            controller,
            webview,
            mode,
            game: None,
            _apartment: apartment,
        })
    }

    pub fn english(&self) -> bool {
        self.hud.english()
    }

    pub fn show_desktop(&mut self) {
        self.hide_overlay(false);
        let hwnd = self.desktop.hwnd;
        unsafe {
            ShowWindow(
                hwnd,
                if IsIconic(hwnd) != 0 {
                    SW_RESTORE
                } else {
                    SW_SHOW
                },
            );
            SetForegroundWindow(hwnd);
        }
    }

    pub fn show_overlay(&mut self, game: GameWindow) -> Result<()> {
        let Some(bounds) = game.client_bounds() else {
            return Ok(());
        };
        if unsafe { GetForegroundWindow() } != game.hwnd {
            return Ok(());
        }
        let hwnd = self.overlay.hwnd;
        unsafe {
            let [x, y, width, height] = bounds;
            ensure!(
                SetWindowPos(hwnd, HWND_TOPMOST, x, y, width, height, SWP_NOACTIVATE) != 0,
                "Cannot position the game overlay"
            );
            self.game = Some(OverlaySession {
                window: game,
                bounds,
                focus_attempts: OVERLAY_FOCUS_ATTEMPTS,
            });
            self.mode.set(true);
            if let Err(error) = self
                .move_view(&self.desktop, &self.overlay)
                .and_then(|_| set_page_mode(&self.webview, true))
            {
                self.hide_overlay(false);
                return Err(error.into());
            }
            ShowWindow(self.desktop.hwnd, SW_HIDE);
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        Self::focus_overlay(hwnd, &self.controller);
        Ok(())
    }

    pub fn hide_overlay(&mut self, restore_focus: bool) -> bool {
        let Some(session) = self.game.take() else {
            return false;
        };
        let game = session.window;
        self.mode.set(false);
        let hwnd = self.overlay.hwnd;
        unsafe {
            if restore_focus
                && GetAncestor(GetForegroundWindow(), GA_ROOTOWNER) == hwnd
                && game.client_bounds().is_some()
            {
                SetForegroundWindow(game.hwnd);
            }
            ShowWindow(hwnd, SW_HIDE);
        }
        let _ = self.move_view(&self.overlay, &self.desktop);
        let _ = set_page_mode(&self.webview, false);
        true
    }

    pub fn update(&mut self) {
        let hwnd = self.overlay.hwnd;
        if self.desktop.state.close.replace(false) {
            unsafe { ShowWindow(self.desktop.hwnd, SW_HIDE) };
        }
        if self.overlay.state.close.replace(false) {
            self.hide_overlay(true);
        }
        if let Some(session) = self.game.as_mut() {
            let game = session.window;
            let foreground = unsafe { GetForegroundWindow() };
            let in_game =
                foreground == game.hwnd || unsafe { GetAncestor(foreground, GA_ROOTOWNER) } == hwnd;
            if let Some(bounds) = game.client_bounds().filter(|_| in_game) {
                if bounds != session.bounds {
                    let [x, y, width, height] = bounds;
                    unsafe {
                        SetWindowPos(
                            hwnd,
                            null_mut(),
                            x,
                            y,
                            width,
                            height,
                            SWP_NOZORDER | SWP_NOACTIVATE,
                        )
                    };
                    session.bounds = bounds;
                    if foreground == game.hwnd {
                        session.focus_attempts = OVERLAY_FOCUS_ATTEMPTS;
                    }
                }
                if session.focus_attempts > 0 && !game.moving() {
                    session.focus_attempts -= 1;
                    if Self::focus_overlay(hwnd, &self.controller) {
                        session.focus_attempts = 0;
                    }
                }
            } else {
                self.hide_overlay(false);
            }
        }
        let hud_game = if self.game.is_none() && self.hud.has_rows() {
            GameWindow::foreground().and_then(|game| {
                Some((game.client_bounds()?, unsafe { GetDpiForWindow(game.hwnd) }))
            })
        } else {
            None
        };
        self.hud.update(hud_game);
    }

    fn focus_overlay(hwnd: HWND, controller: &ICoreWebView2Controller) -> bool {
        unsafe {
            if GetAncestor(GetForegroundWindow(), GA_ROOTOWNER) != hwnd {
                SetForegroundWindow(hwnd);
            }
            GetAncestor(GetForegroundWindow(), GA_ROOTOWNER) == hwnd
                && controller
                    .MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)
                    .is_ok()
        }
    }

    fn move_view(&self, from: &Frame, to: &Frame) -> windows::core::Result<()> {
        unsafe { self.controller.SetParentWindow(ComTypes::HWND(to.hwnd))? };
        from.state.controller.borrow_mut().take();
        *to.state.controller.borrow_mut() = Some(self.controller.clone());
        resize_view(to.hwnd, &self.controller)?;
        let _ = unsafe { self.controller.NotifyParentWindowPositionChanged() };
        Ok(())
    }
}

impl Drop for AppWindow {
    fn drop(&mut self) {
        unsafe {
            let _ = self.controller.Close();
        }
    }
}

#[test]
fn overlay_suppresses_accelerators_without_affecting_desktop_or_text() {
    for k in *b"PRV+" {
        assert!(block_shortcut(true, k.into(), true, false, true));
        assert!(!block_shortcut(false, k.into(), true, false, true));
    }
    assert!(block_shortcut(true, VK_F1.into(), false, false, false));
    assert!(block_shortcut(true, b'P'.into(), false, true, false));
    assert!(!block_shortcut(true, b'O'.into(), true, false, true));
    assert!(!block_shortcut(true, b'P'.into(), false, false, true));
}

#[test]
#[ignore = "requires a Windows desktop and the WebView2 runtime"]
fn webview_accelerators_follow_page_mode() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let app = AppWindow::new("about:blank", dir.path())?;
    let settings = unsafe { app.webview.Settings()? }.cast::<ICoreWebView2Settings3>()?;
    for overlay in [false, true, false] {
        set_page_mode(&app.webview, overlay)?;
        let mut enabled = false.into();
        unsafe {
            settings.AreBrowserAcceleratorKeysEnabled(&mut enabled)?;
        }
        assert_eq!(enabled.as_bool(), !overlay);
    }
    Ok(())
}
