[English](README.md) · [Русский](README.ru.md)

# Vision Overlay portable for Windows x64

1. Extract the entire ZIP into a writable folder outside Program Files and system directories. Do not run the app from inside the archive.
2. Run `VisionOverlay.exe`. You will see a desktop window and tray icon. The desktop window needs Microsoft Edge WebView2 Runtime. Without it, the app opens in a browser. Double-click the icon to open the interface or right-click for the menu, including **Open in browser**.
3. Choose **Configure / enable automatic capture** and select `GenshinImpact.exe`. Approve the Windows UAC prompt for capture setup. Run the interface as a regular user.
4. Fully exit and restart the game. Wait for the first snapshot and check the synchronization status.
5. Press **Ctrl+Shift+O** with the game focused to show or hide the overlay. For a full-screen view, choose **Borderless** under **Settings → Graphics → Display Mode**, then launch through HoYoPlay as usual. The tray menu also offers a one-time borderless launch.

## Requirements and bundled data

The application places the bundled shared decoder data `gi.json` in `data` on first launch. It comes from `konkers/irminsul`, `keys/gi.json`, revision `49e66bdfc43c4c6e4293e7f1b7e85b6988069ae4`. No personal account keys are bundled. See `components/reference/dispatch-source.json` for provenance and SHA-256, and `licenses/Irminsul-LICENSE.txt` for the license.

Setup checks the game build using SHA-256. A different game version may require an updated Vision Overlay release. Game files are neither distributed nor modified.

Capture requires the installed game, Windows x64 with PktMon, Windows PowerShell 5.1 and administrator privileges. The application automatically selects a compatible API. The experimental Windows 10 ETW fallback requires idle PktMon and empty global filters. The Python runtime for Wish sync is in `components/python`. No system Python, Rust or Node.js installation is required.

## Storage and capture

User data lives in `data` next to the executable. The public ZIP contains no profiles, history, database, account tokens or logs. Create and restore backups through the interface. Use a backup to transfer profiles. Avoid copying a live SQLite database.

The default port is 18789 (18788 in development). If the port is busy, the app reports an error. To change it, create `data/launcher.json` with `{"port":18790}` before starting.

Capture runs in the background. Closing the interface leaves capture running. **Close interface and server** in the tray shuts down the server. The configured watcher keeps running and capture stops after the game exits. Use **Settings → Captures and snapshots** for manual controls. Run capture from only one installation at a time.

## Moving, removing or updating

Before moving the folder, exit the game, disable automatic capture and shut down the server. Remove your old `VisionOverlay-AutoCapture-*` task in Windows Task Scheduler. Find its exact name in `data/auto-capture/configured.json`. The task uses absolute paths. Move the entire folder and configure capture again. To uninstall, perform the same shutdown and task removal steps, then delete the folder. This also removes the data inside it.

To update, close the game and server and keep a backup. Extract the new release separately, transfer `data` to the new folder and configure automatic capture again. Keep the old folder until you verify the migration. Never replace running executables or mix `components` from different versions.

## Diagnostics

Use **Settings → Captures and snapshots → Export for bug report**. Raw packets are optional and can contain session data. The application does not publish or send the archive automatically.

Executables and PowerShell scripts are unsigned. Automated build checks do not cover every user environment.
