[English](README.md) · [Русский](README.ru.md)

# Vision Overlay

Vision Overlay is a local Windows companion for Genshin Impact. Track your inventory and progress, plan upgrades and compare builds on the desktop or over the game.

## Get started

Download the [Windows x64 installer](https://github.com/w1ldy0uth/vision-overlay/releases/download/v1.0.0/VisionOverlay-1.0.0-windows-x64-setup.exe) or the [portable ZIP](https://github.com/w1ldy0uth/vision-overlay/releases/download/v1.0.0/VisionOverlay-1.0.0-windows-x64-portable.zip). [All releases and SHA-256 checksums](https://github.com/w1ldy0uth/vision-overlay/releases).

| Edition | Start | Where your data lives |
|---|---|---|
| Installer | Run Setup, then open Vision Overlay from Start. The default installation folder is `%ProgramFiles%\Vision Overlay`. On first launch you can import a portable installation. | `%LOCALAPPDATA%\VisionOverlay` |
| Portable | Extract the entire ZIP into a writable folder and run `VisionOverlay.exe`. | `data` next to the executable |

1. Open the system tray menu and choose **Configure / enable automatic capture**. Select `GenshinImpact.exe` and approve the Windows UAC prompt.
2. Fully exit the game, launch it normally through HoYoPlay and sign in. Wait for the first snapshot to populate your profile.
3. For a full-screen overlay, select **Borderless** at your monitor's native resolution under **Settings → Graphics → Display Mode** in the game. Press **Ctrl+Shift+O** to show or hide Vision Overlay.

The desktop window needs Microsoft Edge WebView2 Runtime. If it is unavailable, the interface opens in a browser. The packages include the shared `gi.json` file from a pinned source with a recorded SHA-256 hash. They contain no personal profiles, databases or account tokens. You do not need to install Rust, Node.js or Python to run Vision Overlay.

## Features

- Start capture automatically with the game or control it manually. Switch profiles by account and server as you play.
- Browse inventory, characters, equipment, talents, constellations, parties, profile details and achievements with live updates.
- Import available Wish history and track live pulls, pity and event guarantees.
- Plan upgrades, allocate materials, count guaranteed crafts and pin up to five resources over the game.
- Compare character builds, read guides, browse domains and endgame cycles, and explore the interactive map.
- Manage local SQLite backups, retention, catalog updates and diagnostic exports.

## Compatibility

Use Windows x64, Windows PowerShell 5.1 and the global `GenshinImpact.exe` client. Only the background capture component needs administrator rights. The interface and local server run as a regular user.

Vision Overlay checks the available functions in `PktMonApi.dll` and selects either the PacketMonitor real-time API or the PktMon/ETW fallback for Windows 10. ETW needs an idle PktMon session and an empty global filter list. The app leaves other sessions and filters alone. Windows 10 compatibility varies by build. The primary backend has been tested on Windows 11.

The executables and PowerShell scripts are unsigned. Game updates may require a compatible decoder. The overlay supports windowed and borderless modes. Exclusive full screen may hide the overlay.

## Documentation

- [First launch and troubleshooting](guides/USER_GUIDE.md)
- [Build from a clean clone and run checks](guides/BUILD.md)
- [Update, migrate or uninstall](guides/MAINTENANCE.md)
- [Architecture and limitations](guides/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)
- [Third-party code and data](THIRD_PARTY_NOTICES.md)

## Development

Use Windows x64, Git, Rust/MSVC 1.99.1, Visual Studio C++ Build Tools and Node.js 24. Tests also require Python 3.14 and the packages in `requirements-dev.txt`.

```powershell
git clone https://github.com/w1ldy0uth/vision-overlay.git
cd vision-overlay
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File ./scripts/Build-Portable.ps1
```

The build verifies the compressed catalog under `packaging/catalog`. It does not read databases, profiles, keys or caches from other installations. Find the ZIP and its SHA-256 checksum in `dist`. The version comes from `workspace.package.version` in `Cargo.toml`. Both the manifest and diagnostics record the build commit.

## License and attribution

The project's original code is licensed under [Apache-2.0](LICENSE). Third-party licenses remain in effect. Game data and artwork are outside the scope of the project's license. Vision Overlay is an unofficial companion unaffiliated with HoYoverse. Game names, text, images and trademarks belong to their respective owners.
