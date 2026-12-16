[English](ARCHITECTURE.md) · [Русский](ARCHITECTURE.ru.md)

# Architecture and limitations

`VisionOverlay.exe` starts the local server and opens the web client in WebView2. Switching between the desktop and translucent in-game views preserves the current page. The overlay uses a separate Windows window.

- `app-server` embeds the HTML, CSS and JavaScript. It serves the loopback API and server-sent events (SSE), and manages the catalog, backups and diagnostics.
- `app-store` manages SQLite, applies events in order and runs calculations.
- `capture-probe` runs separately with elevated privileges and uses Windows PktMon and a patched copy of auto-artifactarium. A watcher monitors `GenshinImpact.exe` and starts or stops capture. No custom driver is installed. The interface and server run without elevation.

## Data flow

The collector writes events to a journal before the database ingests them. Capture continues recording during a server restart. Delivery resumes when the server is available again. Snapshots establish confirmed state, live events update it and the interface flags gaps. Each profile is identified by UID and server.

Shared dispatch and PEM files are public upstream material. Session data and account authorization stay local.

## Limitations

- Windows x64 and the global `GenshinImpact.exe` client are supported. Other platforms and clients have not been tested.
- Decoding the initial packet requires a game build verified by hash. A full account state needs a login snapshot. An isolated pickup cannot establish it.
- Permanent stats exclude temporary combat effects.
- Wish history depends on the records still available through the API and valid access in the game cache.
- Genius Invokation TCG is outside the current scope.
- Executables and PowerShell scripts are unsigned. The overlay works best in borderless or windowed mode.
- Before moving or removing a portable installation, remove its old scheduled task as described in the [portable guide](../packaging/README.md). The installer manages its own task.
