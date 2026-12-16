[English](MAINTENANCE.md) · [Русский](MAINTENANCE.ru.md)

# Data, updates and removal

Setup installs the application in `%ProgramFiles%\Vision Overlay` by default. The database, settings, profiles, catalogs, cache, logs and captures live in `%LOCALAPPDATA%\VisionOverlay`. Use the tray menu to open that folder. The portable edition uses `data` next to the executable.

## Backups

Open **Settings → Backups**. Choose a destination for a manual backup. Restore validates the `.visionbackup` format. Never copy a running SQLite database separately from its write-ahead log (WAL). A diagnostic ZIP cannot restore your data.

## Migrating from portable

Exit the game, wait for capture to finish and close the old server from the tray menu. Install the new version. On first launch, select the old `portable.json` to copy your user data. If automatic capture was enabled, approve UAC as the same Windows user to switch the scheduled task. Check your profile and the first live event before deleting the old folder.

## Updating and uninstalling

Choose **Check for updates** from the tray menu. The installed app compares versions on GitHub Releases and verifies the downloaded installer's SHA-256 hash. Exit the game and wait for capture to finish before updating. Vision Overlay stops the server, saves a database copy under `updates`, starts Setup with UAC and reopens after installation.

To uninstall, close the game and Vision Overlay, then use Windows Installed apps. The user data directory and manual backups remain available.

For the portable edition, follow the [portable update instructions](../packaging/README.md).

## Retention and compatibility

The app keeps three restore points per profile. Raw recordings use a ring buffer with a storage limit. Evicted segments cannot be recovered. **Settings → Data retention** shows a cleanup preview and protected data. The app does not rotate manual backups.

Older versions reject newer database schemas. Use the built-in restore feature with a compatible backup. A game patch may require a compatible decoder release.

## Endgame schedules

At startup and every 15 minutes, the server checks GitHub for a shared schedule bundle for Spiral Abyss, Imaginarium Theater and Stygian Onslaught. It saves validated data as `endgame-last-good.json` in the data directory. When the source is unavailable, the server uses the last verified bundle or the bundled schedule.

To publish a schedule, update `web/public/endgame/schedules.json` on `main` and increment `revision`. Keep the current and upcoming cycles in start-time order. To correct a bad update, republish the previous contents with a higher revision. Schedule updates do not require a new application release. Loaded cycles switch according to the game region's clock even while the page remains open.
