[English](USER_GUIDE.md) · [Русский](USER_GUIDE.ru.md)

# First launch

1. Download the Windows x64 installer and its `.sha256` file from the [same release](https://github.com/w1ldy0uth/vision-overlay/releases). To verify the download, compare the output of `Get-FileHash <installer.exe> -Algorithm SHA256` with the published hash.
2. Run Setup and approve the Windows UAC prompt. By default, program files go into Program Files and user data into LocalAppData.
3. Open Vision Overlay from Start. To migrate your data, select the old `portable.json` when prompted. The desktop window requires Microsoft Edge WebView2 Runtime. Without it, the interface opens in a browser.
4. Configure capture from the first-launch prompt or tray menu. Select `GenshinImpact.exe`, wait for the compatibility check and approve UAC. The required shared data file is bundled.
5. Exit the game completely, then start it as usual. Wait for the initial snapshot before relying on inventory counts.

The profile list is empty until the first snapshot arrives. Vision Overlay identifies the account and server at login and switches to the active profile on subsequent logins. Use the profile selector to browse saved profiles.

## Running and closing the app

Double-click the tray icon to open the interface. Right-click for the menu. **Open in browser** opens the same local interface in your browser. You can start and stop capture manually under **Settings → Captures and snapshots**. Start capture before connecting to the game session. If you started it mid-session, you may need to return to the login screen and enter the world again.

Closing a window or browser tab leaves the server and capture running. **Close interface and server** in the tray menu shuts down the server. A configured watcher keeps running. Capture ends when you exit the game completely. Returning to the login screen or switching accounts keeps the game process alive.

## Uninstalling

Exit the game, wait for capture to finish and choose **Close interface and server**. Run **Uninstall Vision Overlay** from the Vision Overlay folder in Start or use Windows Installed apps. The uninstaller removes the program and its automatic capture task. The database, settings and captures remain in `%LOCALAPPDATA%\VisionOverlay`.

## Server port

The default port is `18789`. If it is busy, close the other instance or add `{"port":18790}` to `launcher.json` in the data folder. Never run capture from two installations simultaneously.

## In-game overlay

With Genshin Impact focused, press **Ctrl+Shift+O**. Your current page appears over the game with a translucent background. Press the shortcut again to hide it and return focus to the game. Switching to another application hides the overlay. You can reopen the desktop window from the tray.

For a full-screen view, choose **Borderless** at the monitor's native resolution under **Settings → Graphics → Display Mode**, then launch through HoYoPlay as usual. Windowed mode also works. Windows may hide separate overlay windows in exclusive full screen.

For a one-time borderless launch, exit the game completely and choose **Launch Genshin Impact borderless** in the tray menu. The launcher uses the game path saved during capture setup or prompts for `GenshinImpact.exe`. Use HoYoPlay for game updates.

In the planner, click the eye beside a resource to display its icon and count along the left edge of the game. Select up to five resources per profile and preset. The counter reads `in stock + craftable / total needed`. A `?` indicates unconfirmed stock. The panel passes input through to the game and hides when you open the full overlay.

## Wishes and planning

If Wish sync needs fresh access, open the in-game Wish history and wait for the list to load. If pulls may be missing, the app temporarily hides live results until it reconciles the history. Unknown pity and guarantee values stay unknown.

The app locates the game folder through capture settings or the game log. On each sync it reads the URL and `authkey` from the local web cache. No manual entry is required. Reopen the in-game history if access expires. If the API is unreachable, check your connection and any VPN. Vision Overlay leaves your VPN settings and Windows routes unchanged.

To select an outgoing IPv4 interface for Wish history requests only, create `wish-sync.json` in the data folder with `{"interface_index":N}`. Replace `N` with the current `InterfaceIndex` from `Get-NetIPInterface -AddressFamily IPv4`. Interface indices are machine-specific and can change. Without this file, Windows uses the normal route. Click **Sync** to apply the change without restarting.

The planner uses confirmed levels and quantities. It allocates materials by priority and includes guaranteed crafts. Resolve unknown counts and synchronization gaps before relying on the totals.

## Character builds

Open the calculator and choose **Add build**. Pick a character, adjust the level, talents, weapon and artifacts, then compare the build with your profile. Owned characters start with their current gear. You can also build from scratch. Save a named build to edit or delete it later. The preview includes permanent personal bonuses and excludes temporary combat buffs and party effects.

## Reporting problems

If capture fails to start, open PowerShell in the application folder and run the following command.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\components\scripts\Test-CaptureEnvironment.ps1
```

The check runs without elevation and does not start capture. It reports the Windows build, the system `PktMonApi.dll` version and missing real-time API functions. It omits account data.

Automatic mode uses the `PacketMonitor*` API when available and PktMon/ETW otherwise. Permission or startup errors do not silently switch backends. ETW needs exclusive use of the global PktMon session. If another tool is using it or filters are configured, capture stops without changing them. Unrecognized filter-list output requires manual review. ETW loss, queue overflow and parsing errors suspend live tracking.

When testing from source, use `Start-RealtimeCapture.ps1 -CaptureBackend etw` to force ETW. Leave the backend on `auto` for normal use. On Windows 10, check compatibility on the actual OS build.

Under **Settings → Captures and snapshots**, select the capture, describe the issue and export a ZIP. Raw packets are optional. The archive retains UIDs and game data. Raw packets can contain session details. Review the archive before attaching anything to a public issue. Include app, game and Windows versions, time, steps to reproduce, expected behavior and actual results. Keep collector tokens, `authkey` values, authorization links and your complete data folder private. See the [security policy](../SECURITY.md).
