[English](CHANGELOG.md) · [Русский](CHANGELOG.ru.md)

# Changelog

## 1.0.1a

- Allow configuring capture for any Genshin Impact executable. Report compressed-message decoder availability in capture settings. Native decoding still requires a verified client.

## 1.0.1

- Fixed character acquisition and wish detection in the Genshin Impact 7.3 capture format. Character progress and equipment now remain linked after acquisition.

## 1.0.0

- Updated capture and the game catalog for Genshin Impact 7.3. Added guides for Anastasya and Danica.
- Added a character build calculator with editable weapons, artifact sets and substats, talent levels, constellations, permanent bonuses and Traveler progression. Save builds per profile and compare them with your current equipment.
- Added planner preset deletion, temporary filter and sort persistence, and achievement tags.
- Added capture notifications and an application icon. Disabled browser shortcuts in the overlay to prevent accidental printing or refreshing.
- Published documentation in English and Russian. Both the Windows installer and the portable ZIP include both languages.

## 0.2.0-beta.2

- Added a Windows x64 installer with separate user data in LocalAppData.
- Added migration from portable and updates from GitHub Releases through the tray menu.
- Press Ctrl+Shift+O to open the full interface over the game. Track up to five planner resources in the game view.

## 0.1.6-beta.1 — 2026-11-30

The last release in the `beta.1` series. Subsequent work focused on the in-game overlay.

- Added 123 English and Russian character guides accessible from character details, with an element filter.
- Spiral Abyss, Imaginarium Theater and Stygian Onslaught schedules now update independently of the app. If the source is unavailable, the last verified data stays available.
- Added planner goals for unowned characters and weapons, and sortable resource allocation columns.
- Delivery can recover from a rejected update using a new snapshot within the same capture.

## 0.1.5-beta.1 — 2026-11-25

- Added English UI and game text. Select a language in the sidebar.
- Added separate map regions, underground layers, a material filter for the active preset and per-marker exploration status.
- Added named planner presets. Guaranteed crafting uses the surplus left after direct needs and adds crafting costs to total Mora.
- Domains now show today's rewards and Trounce Domain materials for the active preset.
- Added current Spiral Abyss, Imaginarium Theater and Stygian Onslaught cycle pages and a first draft of the guides section.
- Updated the profile layout, navigation and inventory icons.

## 0.1.4-beta.1 — 2026-11-22

- Added a searchable, filterable goal picker, ascension-aware level targets and grouped resources. Character and weapon details link to related goals.
- Equipped weapon goals recalculate when equipment changes. Materials are reserved once per weapon instance.
- The compact header shows Original Resin, recovery time and progress in all three endgame modes. Tooltips show seasonal Keys of Echoes and the best Onslaught time.

## 0.1.2-beta.1 — 2026-11-18

- Added IEEE 802.11 frame handling and format counters to both capture paths. Verified snapshots and live updates over Wi-Fi on Windows 11. Windows 10 ETW verification was still pending.
- Delivery retries temporary profile binding conflicts and preserves the journal on processed-event checksum mismatches. Tested recovery after restarting the same server build with the game open.

## 0.1.1-beta.1 — 2026-11-16

- Added an experimental Windows 10 PktMon/ETW backend with automatic capability detection, environment checks, explicit diagnostic selection and compatibility errors.
- Bounded ETW queues and buffers, counted losses, filtered game UDP before raw recording and added graceful shutdown.
- ETW leaves existing PktMon sessions and global filters alone. Busy sessions or unknown or nonempty filter lists prevent startup.
- Wish imports use the saved game path and fall back to the game log. API connectivity errors are reported separately without disclosing credentials.
- Added backend, queue and filtering tests and CI checks. Excluded test data from publication.

Tested forced ETW mode on Windows 11 with synthetic UDP and a saved ETL. Live Windows 10 validation was pending. Executables and PowerShell scripts were unsigned.

## 0.1.0-beta.1 — 2026-11-16

First public Windows x64 prerelease with a local web interface.

- Automatic and manual capture, live inventory and multiple accounts and servers.
- Characters, gear, permanent stats, talents, constellations and Traveler elements.
- Profiles, parties, achievements, Wish history, pity and event guarantees.
- Planner, material allocation and guaranteed crafting.
- SQLite storage, backups, retention controls and diagnostic ZIP exports.
- Portable launcher, full catalog, embedded Python and shared `gi.json`. Setup only requires the game path.
- Clean-clone builds, CI, public instructions, attribution and licenses.

Clean Windows testing was pending. Executables and scripts were unsigned. The installer and in-game overlay were still in development. Game patches could require a decoder update.
