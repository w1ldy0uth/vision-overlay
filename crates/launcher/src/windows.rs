use super::Layout;
use crate::window::{AppWindow, GameWindow};
use anyhow::{Context, Result, bail, ensure};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    ptr::{null, null_mut},
    sync::atomic::{AtomicBool, AtomicU32, Ordering},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::*,
    System::{Diagnostics::ToolHelp::*, LibraryLoader::GetModuleHandleW, Threading::*},
    UI::{
        Controls::Dialogs::*,
        HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext},
        Input::KeyboardAndMouse::{
            MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, RegisterHotKey, UnregisterHotKey,
        },
        Shell::*,
        WindowsAndMessaging::*,
    },
};
const OPEN: u32 = 1;
const SETUP: u32 = 2;
const DATA: u32 = 3;
const DISABLE: u32 = 4;
const EXIT: u32 = 5;
const BROWSER: u32 = 6;
const OVERLAY: u32 = 7;
const GAME_BORDERLESS: u32 = 8;
const UPDATE: u32 = 9;
const CALLBACK: u32 = WM_APP + 1;
static ACTION: AtomicU32 = AtomicU32::new(0);
static UPDATE_AVAILABLE: AtomicBool = AtomicBool::new(false);
pub(crate) fn wide(s: impl AsRef<std::ffi::OsStr>) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.as_ref().encode_wide().chain(Some(0)).collect()
}
pub fn error(message: &str) {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(message).as_ptr(),
            wide("Vision Overlay").as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}
fn ask(message: &str) -> bool {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(message).as_ptr(),
            wide("Vision Overlay").as_ptr(),
            MB_YESNO | MB_ICONQUESTION,
        ) == IDYES
    }
}
fn info(message: &str) {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(message).as_ptr(),
            wide("Vision Overlay").as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}
pub(crate) fn open(target: impl AsRef<std::ffi::OsStr>) -> Result<()> {
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            wide("open").as_ptr(),
            wide(target).as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    ensure!((result as isize) > 32, "Cannot open the browser or folder");
    Ok(())
}
fn choose(title: &str, filter: &str) -> Result<Option<PathBuf>> {
    let mut buffer = vec![0u16; 32768];
    let title = wide(title);
    let filter = wide(filter);
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.lpstrFile = buffer.as_mut_ptr();
    dialog.nMaxFile = buffer.len() as u32;
    dialog.lpstrTitle = title.as_ptr();
    dialog.lpstrFilter = filter.as_ptr();
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        let code = unsafe { CommDlgExtendedError() };
        ensure!(code == 0, "File dialog failed: {code}");
        return Ok(None);
    }
    use std::os::windows::ffi::OsStringExt;
    let end = buffer.iter().position(|n| *n == 0).unwrap();
    Ok(Some(std::ffi::OsString::from_wide(&buffer[..end]).into()))
}

fn game_is_running() -> Result<bool> {
    any_process_running(&["GenshinImpact.exe"])
}

fn any_process_running(names: &[&str]) -> Result<bool> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    ensure!(
        snapshot != INVALID_HANDLE_VALUE,
        "Не удалось проверить, запущена ли игра"
    );
    let snapshot = Handle(snapshot);
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    ensure!(
        unsafe { Process32FirstW(snapshot.0, &mut entry) } != 0,
        "Не удалось прочитать список процессов"
    );
    loop {
        let length = entry
            .szExeFile
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..length]);
        if names
            .iter()
            .any(|candidate| name.eq_ignore_ascii_case(candidate))
        {
            return Ok(true);
        }
        if unsafe { Process32NextW(snapshot.0, &mut entry) } == 0 {
            ensure!(
                unsafe { GetLastError() } == ERROR_NO_MORE_FILES,
                "Не удалось проверить, запущена ли игра"
            );
            return Ok(false);
        }
    }
}

fn launch_borderless(layout: &Layout) -> Result<()> {
    if game_is_running()? {
        info(
            "Чтобы запустить Genshin Impact без рамки, полностью закройте игру и повторите запуск из трея.",
        );
        return Ok(());
    }
    let saved_game = fs::read(layout.data.join("body-codec.json"))
        .ok()
        .and_then(|config| serde_json::from_slice::<serde_json::Value>(&config).ok())
        .and_then(|config| config["client_directory"].as_str().map(PathBuf::from))
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join("GenshinImpact.exe"))
        .filter(|game| game.is_file());
    let game = match saved_game {
        Some(game) => game,
        None => match choose(
            "Выберите GenshinImpact.exe",
            "Genshin Impact\0GenshinImpact.exe\0\0",
        )? {
            Some(game) => game,
            None => return Ok(()),
        },
    };
    ensure!(
        game.file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("GenshinImpact.exe")),
        "Выберите GenshinImpact.exe"
    );
    let folder = game.parent().context("Не удалось определить папку игры")?;
    let width = unsafe { GetSystemMetrics(SM_CXSCREEN) };
    let height = unsafe { GetSystemMetrics(SM_CYSCREEN) };
    ensure!(
        width > 0 && height > 0,
        "Не удалось определить размер основного монитора"
    );
    let arguments = format!(
        "-popupwindow -screen-fullscreen 0 -screen-width {width} -screen-height {height} -single-instance"
    );
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            wide("open").as_ptr(),
            wide(&game).as_ptr(),
            wide(arguments).as_ptr(),
            wide(folder).as_ptr(),
            SW_SHOWNORMAL,
        )
    };
    ensure!(
        result as isize > 32,
        "Не удалось запустить Genshin Impact. Проверьте, что клиент обновлён в HoYoPlay, и подтвердите запрос Windows, если он появится."
    );
    Ok(())
}
fn fingerprint(path: &Path, expected: &str) -> Result<()> {
    let mut file = fs::File::open(path).context("Game client file missing")?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    ensure!(
        format!("{:x}", hash.finalize()) == expected,
        "This game build is not supported by the startup packet decoder. A compatible Vision Overlay build is required."
    );
    Ok(())
}
fn configure(layout: &Layout, disable: bool) -> Result<()> {
    let script = layout.components.join("scripts/Configure-AutoCapture.ps1");
    let pending = layout.data.join("portable-migration.json");
    let migration: Option<PortableMigration> = if !disable && pending.is_file() {
        Some(serde_json::from_slice(&fs::read(&pending)?)?)
    } else {
        None
    };
    let mut args = format!(
        "-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File \"{}\" -ExpectedDataRoot \"{}\"{}",
        script.display(),
        layout.data.display(),
        if disable { " -Disable" } else { "" }
    );
    if let Some(previous) = &migration {
        ensure!(
            !previous.root.to_string_lossy().contains('"'),
            "Invalid portable migration directory"
        );
        args.push_str(&format!(" -FromPortable \"{}\"", previous.root.display()));
        if previous.disabled {
            args.push_str(" -KeepDisabled");
        }
    }
    let mut task: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    let verb = wide("runas");
    let program = wide(system_powershell()?);
    let args = wide(args);
    let cwd = wide(&layout.root);
    task.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    task.fMask = SEE_MASK_NOCLOSEPROCESS;
    task.lpVerb = verb.as_ptr();
    task.lpFile = program.as_ptr();
    task.lpParameters = args.as_ptr();
    task.lpDirectory = cwd.as_ptr();
    task.nShow = SW_HIDE;
    ensure!(
        unsafe { ShellExecuteExW(&mut task) } != 0,
        "Capture configuration was cancelled or could not start"
    );
    let process = Handle(task.hProcess);
    ensure!(
        unsafe { WaitForSingleObject(process.0, 120000) } == WAIT_OBJECT_0,
        "Capture configuration timed out"
    );
    let mut code = 1;
    unsafe { GetExitCodeProcess(process.0, &mut code) };
    ensure!(
        code == 0,
        "Capture configuration failed; see data/auto-capture logs"
    );
    if migration.is_some() {
        fs::remove_file(pending)?;
    }
    Ok(())
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PortableMigration {
    root: PathBuf,
    disabled: bool,
}

fn instance_id(root: &Path) -> String {
    format!(
        "Local\\VisionOverlayPortable-{:x}",
        Sha256::digest(root.to_string_lossy().to_lowercase().as_bytes())
    )
}

fn copy_portable_data(source: &Path, destination: &Path, top_level: bool) -> Result<()> {
    use std::os::windows::fs::MetadataExt;
    const REPARSE_POINT: u32 = 0x400;
    ensure!(
        fs::symlink_metadata(source)?.file_attributes() & REPARSE_POINT == 0,
        "Cannot migrate a redirected data directory"
    );
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        if top_level
            && matches!(
                name.to_str(),
                Some(
                    "auto-capture"
                        | "updates"
                        | "launcher-stop"
                        | "first-run.json"
                        | "portable-migration.json"
                        | "vision-overlay.sqlite3-shm"
                )
            )
        {
            continue;
        }
        let metadata = fs::symlink_metadata(entry.path())?;
        if metadata.file_attributes() & REPARSE_POINT != 0 {
            continue;
        }
        let target = destination.join(name);
        if metadata.is_dir() {
            fs::create_dir(&target)?;
            copy_portable_data(&entry.path(), &target, false)?;
        } else if metadata.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn migrate_portable(layout: &Layout) -> Result<()> {
    if !ask(
        "Перенести данные из переносимой версии Vision Overlay? Сначала закройте игру и старый экземпляр приложения через меню трея.",
    ) {
        return Ok(());
    }
    let Some(marker) = choose(
        "Выберите portable.json в старой папке Vision Overlay",
        "Vision Overlay\0portable.json\0\0",
    )?
    else {
        return Ok(());
    };
    ensure!(
        marker
            .file_name()
            .is_some_and(|name| name == "portable.json"),
        "Select the previous portable.json"
    );
    let previous = Layout::open(marker.parent().context("Invalid portable directory")?)?;
    ensure!(
        !previous.installed && previous.data.join("vision-overlay.sqlite3").is_file(),
        "The selected portable installation has no profile database"
    );
    ensure!(
        !any_process_running(&["GenshinImpact.exe", "capture-probe.exe"])?,
        "Закройте Genshin Impact и дождитесь окончания захвата до переноса данных."
    );
    let old_mutex = unsafe { CreateMutexW(null(), 0, wide(instance_id(&previous.root)).as_ptr()) };
    let running = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    let _old_instance = Handle(old_mutex);
    ensure!(
        !old_mutex.is_null() && !running,
        "Закройте старую копию Vision Overlay через меню трея."
    );
    let address = SocketAddr::from(([127, 0, 0, 1], previous.port()?));
    let _old_port = TcpListener::bind(address)
        .context("Старый сервер всё ещё работает. Закройте его перед переносом.")?;
    let parent = layout
        .data
        .parent()
        .context("Local data parent unavailable")?;
    fs::create_dir_all(parent)?;
    let stage = tempfile::Builder::new()
        .prefix("VisionOverlay-migration-")
        .tempdir_in(parent)?;
    copy_portable_data(&previous.data, stage.path(), true)?;
    if previous.data.join("auto-capture/configured.json").is_file() {
        fs::write(
            stage.path().join("portable-migration.json"),
            serde_json::to_vec(&PortableMigration {
                root: previous.root,
                disabled: previous.data.join("auto-capture/disabled").is_file(),
            })?,
        )?;
    }
    fs::rename(stage.path(), &layout.data)
        .context("Cannot publish portable migration without replacing existing data")?;
    Ok(())
}

fn start_update(layout: &Layout) -> Result<()> {
    ensure!(
        layout.installed && !layout.development,
        "Обновление из приложения доступно для установленной релизной версии."
    );
    Command::new(system_powershell()?)
        .args(["-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File"])
        .arg(layout.components.join("scripts/Update-Installed.ps1"))
        .current_dir(&layout.root)
        .creation_flags(0x08000000)
        .spawn()
        .context("Cannot open the application updater")?;
    Ok(())
}

fn system_powershell() -> Result<PathBuf> {
    let windows = std::env::var_os("WINDIR").context("Windows directory not available")?;
    Ok(PathBuf::from(windows).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
}
fn setup(layout: &Layout) -> Result<()> {
    info(
        "Настройка захвата: выберите GenshinImpact.exe из папки игры. Для настройки автозахвата Windows запросит права администратора. Необходимые данные декодера уже включены в комплект. Инструкция — в README.txt комплекта.",
    );
    let bytes = layout.bundled_keys()?;
    let Some(game) = choose(
        "Выберите GenshinImpact.exe",
        "Genshin Impact\0GenshinImpact.exe\0\0",
    )?
    else {
        return Ok(());
    };
    ensure!(
        game.file_name().is_some_and(|n| n == "GenshinImpact.exe"),
        "Select GenshinImpact.exe"
    );
    let client = game.parent().context("Game directory missing")?;
    fingerprint(
        &game,
        "b3001fc110b63e0e0ce24a77386e71d0eefaffaae244ea0c72645a659cb5ea6e",
    )?;
    fingerprint(
        &client.join("GenshinImpact_Data/Managed/Metadata/global-metadata.dat"),
        "4ed10538735861ad87b027d30039e2afb92e334f1b4de4f643e17c9c79d19fd7",
    )?;
    if layout.data.join("body-codec.json").exists()
        && !ask("Заменить ранее настроенный путь к игре?")
    {
        return Ok(());
    }
    fs::write(layout.data.join("gi.json"), bytes)?;
    fs::write(
        layout.data.join("body-codec.json"),
        serde_json::to_vec_pretty(&serde_json::json!({"client_directory":client}))?,
    )?;
    configure(layout, false)?;
    info(
        "Автозахват настроен. Если игра уже запущена, полностью закройте и запустите её снова. После перемещения папки приложения повторите настройку.",
    );
    Ok(())
}
pub(crate) struct Handle(pub(crate) HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}
struct Server {
    child: Child,
    stop: PathBuf,
}
impl Server {
    fn shutdown(&mut self) {
        let _ = fs::write(&self.stop, "stop");
        for _ in 0..150 {
            if self.child.try_wait().ok().flatten().is_some() {
                let _ = fs::remove_file(&self.stop);
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        // Never terminate a writer in the middle of a transaction or backup.
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.shutdown();
    }
}
unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if message == WM_HOTKEY && w == OVERLAY as usize {
        ACTION.store(OVERLAY, Ordering::Relaxed);
        return 0;
    }
    if message == CALLBACK {
        if l as u32 == WM_LBUTTONDBLCLK {
            ACTION.store(OPEN, Ordering::Relaxed);
        }
        if l as u32 == WM_RBUTTONUP {
            unsafe {
                let menu = CreatePopupMenu();
                for (id, label) in [
                    (OPEN, "Открыть Vision Overlay"),
                    (BROWSER, "Открыть в браузере"),
                    (GAME_BORDERLESS, "Запустить Genshin Impact без рамки"),
                    (SETUP, "Настроить / включить автозахват"),
                    (DISABLE, "Отключить автоматический захват"),
                    (DATA, "Открыть папку данных"),
                    (UPDATE, "Проверить обновления"),
                    (EXIT, "Закрыть интерфейс и сервер"),
                ] {
                    if id == UPDATE && !UPDATE_AVAILABLE.load(Ordering::Relaxed) {
                        continue;
                    }
                    AppendMenuW(menu, MF_STRING, id as usize, wide(label).as_ptr());
                }
                let mut point: POINT = std::mem::zeroed();
                GetCursorPos(&mut point);
                SetForegroundWindow(hwnd);
                let selected = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_NONOTIFY,
                    point.x,
                    point.y,
                    0,
                    hwnd,
                    null(),
                ) as u32;
                DestroyMenu(menu);
                if selected != 0 {
                    ACTION.store(selected, Ordering::Relaxed);
                }
            }
        }
        return 0;
    }
    unsafe { DefWindowProcW(hwnd, message, w, l) }
}
pub(crate) fn app_icon() -> HICON {
    // MAKEINTRESOURCEW(1) selects the icon embedded by build.rs.
    unsafe { LoadIconW(GetModuleHandleW(null()), std::ptr::without_provenance(1)) }
}

struct Tray {
    hwnd: HWND,
    icon: NOTIFYICONDATAW,
}
impl Tray {
    fn new() -> Result<Self> {
        unsafe {
            let class = wide("VisionOverlayPortableTray");
            let module = GetModuleHandleW(null());
            let mut wc: WNDCLASSW = std::mem::zeroed();
            wc.lpfnWndProc = Some(window_proc);
            wc.hInstance = module;
            wc.lpszClassName = class.as_ptr();
            ensure!(RegisterClassW(&wc) != 0, "Cannot register launcher window");
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                wide("Vision Overlay").as_ptr(),
                0,
                0,
                0,
                0,
                0,
                null_mut(),
                null_mut(),
                module,
                null(),
            );
            ensure!(!hwnd.is_null(), "Cannot create launcher window");
            let mut icon: NOTIFYICONDATAW = std::mem::zeroed();
            icon.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
            icon.hWnd = hwnd;
            icon.uID = 1;
            icon.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
            icon.uCallbackMessage = CALLBACK;
            icon.hIcon = app_icon();
            let label = wide("Vision Overlay — двойной клик: открыть; ПКМ: меню");
            icon.szTip[..label.len()].copy_from_slice(&label);
            ensure!(
                Shell_NotifyIconW(NIM_ADD, &icon) != 0,
                "Cannot add notification icon"
            );
            Ok(Self { hwnd, icon })
        }
    }
}
impl Drop for Tray {
    fn drop(&mut self) {
        unsafe {
            UnregisterHotKey(self.hwnd, OVERLAY as i32);
            Shell_NotifyIconW(NIM_DELETE, &self.icon);
            DestroyWindow(self.hwnd);
        }
    }
}

fn app_window<'a>(
    window: &'a mut Option<AppWindow>,
    url: &str,
    data: &Path,
) -> Result<&'a mut AppWindow> {
    if window.is_none() {
        *window = Some(AppWindow::new(url, &data.join("webview2"))?);
    }
    Ok(window.as_mut().expect("WebView created"))
}

fn show_app(window: &mut Option<AppWindow>, url: &str, data: &Path) -> Result<()> {
    match app_window(window, url, data) {
        Ok(window) => window.show_desktop(),
        Err(error) => {
            info(&format!(
                "Не удалось открыть десктопное окно. Веб-интерфейс откроется в браузере.\n\n{error:#}"
            ));
            open(url)?;
        }
    }
    Ok(())
}

pub fn run(layout: Layout) -> Result<()> {
    let stop = layout.data.join("launcher-stop");
    if std::env::args().any(|a| a == "--stop") {
        if layout.data.is_dir() {
            fs::write(stop, "stop")?;
        }
        return Ok(());
    }
    let id = instance_id(&layout.root);
    let handle = unsafe { CreateMutexW(null(), 0, wide(&id).as_ptr()) };
    let exists = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    ensure!(
        !handle.is_null(),
        "Cannot acquire application instance lock"
    );
    let _instance = Handle(handle);
    let show = Handle(unsafe { CreateEventW(null(), 0, 0, wide(format!("{id}-show")).as_ptr()) });
    ensure!(!show.0.is_null(), "Cannot create application window event");
    if exists {
        if std::env::args().any(|a| a == "--no-browser") {
            return Ok(());
        }
        ensure!(
            unsafe { SetEvent(show.0) } != 0,
            "Cannot show the existing application window"
        );
        return Ok(());
    }
    let headless = std::env::args().any(|a| a == "--headless");
    if layout.installed && !layout.data.exists() && !headless {
        migrate_portable(&layout)?;
    }
    layout.initialize().with_context(|| {
        format!(
            "Не удалось подготовить папку данных {}",
            layout.data.display()
        )
    })?;
    if layout.installed
        && !headless
        && layout.data.join("portable-migration.json").is_file()
        && let Err(error) = configure(&layout, false)
    {
        info(&format!(
            "Данные перенесены. Повторите настройку автозахвата через меню трея.\n\n{error:#}"
        ));
    }
    let port = layout.port()?;
    let url = format!("http://127.0.0.1:{port}/");
    if stop.exists() {
        fs::remove_file(&stop)?;
    }
    // Never silently connect to another installation on an occupied port.
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let reservation = TcpListener::bind(address).context(
        "Application port is occupied. Close the other instance or set port in data/launcher.json",
    )?;
    let server_stop = layout
        .data
        .join(format!("server-stop-{}", uuid::Uuid::new_v4()));
    let stdout = fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(layout.data.join("logs/launcher-server.stdout.log"))?;
    let stderr = fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(layout.data.join("logs/launcher-server.stderr.log"))?;
    drop(reservation);
    let child = Command::new(layout.components.join("vision-server.exe"))
        .args(["--initialize", "--port", &port.to_string(), "--db"])
        .arg(layout.data.join("vision-overlay.sqlite3"))
        .arg("--shutdown-file")
        .arg(&server_stop)
        .current_dir(&layout.root)
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(stdout)
        .stderr(stderr)
        .spawn()
        .context("Cannot start packaged server")?;
    let mut server = Server {
        child,
        stop: server_stop,
    };
    let deadline = Instant::now() + Duration::from_secs(45);
    loop {
        if let Some(status) = server.child.try_wait()? {
            bail!("Server exited ({status}); see data/logs/launcher-server.stderr.log")
        }
        if let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(200)) {
            stream.set_read_timeout(Some(Duration::from_millis(500)))?;
            let _ = write!(
                stream,
                "GET /api/v1/state HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
            );
            let mut bytes = [0; 256];
            if stream
                .read(&mut bytes)
                .is_ok_and(|n| bytes[..n].starts_with(b"HTTP/1.1 200"))
            {
                break;
            }
        }
        ensure!(
            Instant::now() < deadline,
            "Server startup timed out; see data/logs"
        );
        thread::sleep(Duration::from_millis(100));
    }
    let tray = if headless {
        None
    } else {
        UPDATE_AVAILABLE.store(layout.installed && !layout.development, Ordering::Relaxed);
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        Some(Tray::new()?)
    };
    let mut notifications =
        (!headless).then(|| crate::notifications::Notifications::new(&layout.data));
    let mut window = None;
    if let Some(tray) = tray.as_ref()
        && unsafe {
            RegisterHotKey(
                tray.hwnd,
                OVERLAY as i32,
                MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT,
                u32::from(b'O'),
            )
        } == 0
    {
        info(
            "Не удалось зарегистрировать Ctrl+Shift+O. Проверьте, свободно ли это сочетание клавиш.",
        );
    }
    if !headless && !std::env::args().any(|a| a == "--no-browser") {
        show_app(&mut window, &url, &layout.data)?;
    }
    if !headless
        && !layout.data.join("first-run.json").exists()
        && !std::env::args().any(|a| a == "--no-browser")
    {
        fs::write(layout.data.join("first-run.json"), "{}")?;
        if ask(
            "Vision Overlay работает в трее. Настроить захват игры сейчас? Для просмотра приложения можно выбрать «Нет» и настроить захват позже через меню значка.",
        ) && let Err(e) = setup(&layout)
        {
            error(&format!("{e:#}"));
        }
    }
    loop {
        let mut message: MSG = unsafe { std::mem::zeroed() };
        while unsafe { PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) } != 0 {
            unsafe {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
        if let Some(notifications) = &mut notifications {
            notifications.update(window.as_ref().is_some_and(AppWindow::english));
        }
        let action = ACTION.swap(0, Ordering::Relaxed);
        let open_requested =
            !headless && unsafe { WaitForSingleObject(show.0, 0) } == WAIT_OBJECT_0;
        if let Some(window) = window.as_mut() {
            window.update();
        }
        let result = match action {
            OPEN => show_app(&mut window, &url, &layout.data),
            BROWSER => open(&url),
            GAME_BORDERLESS => launch_borderless(&layout),
            OVERLAY
                if window
                    .as_mut()
                    .is_some_and(|window| window.hide_overlay(true)) =>
            {
                Ok(())
            }
            OVERLAY => match GameWindow::foreground() {
                Some(game) => app_window(&mut window, &url, &layout.data)
                    .and_then(|window| window.show_overlay(game)),
                None => Ok(()),
            },
            DATA => open(&layout.data),
            SETUP => setup(&layout),
            DISABLE => configure(&layout, true),
            UPDATE => start_update(&layout),
            _ if open_requested => show_app(&mut window, &url, &layout.data),
            _ => Ok(()),
        };
        if let Err(e) = result {
            error(&format!("{e:#}"));
        }
        if action == EXIT || stop.exists() {
            let _ = fs::remove_file(&stop);
            break;
        }
        if let Some(status) = server.child.try_wait()? {
            bail!("Application server stopped ({status}); see data/logs")
        }
        thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_copy_keeps_durable_data_and_skips_old_control_files() {
        let source = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        let durable = [
            "vision-overlay.sqlite3",
            "vision-overlay.sqlite3-wal",
            "launcher.json",
        ];
        for file in durable
            .iter()
            .chain(["vision-overlay.sqlite3-shm", "launcher-stop"].iter())
        {
            fs::write(source.path().join(file), file).unwrap();
        }
        fs::create_dir(source.path().join("auto-capture")).unwrap();
        fs::write(source.path().join("auto-capture/command.json"), "{}").unwrap();
        fs::create_dir(source.path().join("webview2")).unwrap();
        fs::write(source.path().join("webview2/settings"), "tracked goals").unwrap();
        copy_portable_data(source.path(), target.path(), true).unwrap();
        for file in durable {
            assert_eq!(fs::read_to_string(target.path().join(file)).unwrap(), file);
            assert!(source.path().join(file).is_file());
        }
        assert_eq!(
            fs::read_to_string(target.path().join("webview2/settings")).unwrap(),
            "tracked goals"
        );
        for path in [
            "vision-overlay.sqlite3-shm",
            "launcher-stop",
            "auto-capture",
        ] {
            assert!(!target.path().join(path).exists());
        }
    }
}
