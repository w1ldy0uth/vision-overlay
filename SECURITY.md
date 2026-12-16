[English](SECURITY.md) · [Русский](SECURITY.ru.md)

# Security and diagnostics

The API listens on loopback. Event ingestion requires a local collector token. Control endpoints check the request origin and a dedicated header. Capture runs in a separate elevated process. Run the user interface as a regular user.

## Reporting a vulnerability

If an issue involves secrets or privilege escalation, contact the maintainer through their [GitHub profile](https://github.com/w1ldy0uth) with a brief description that contains no sensitive information. Agree on a private channel before sharing any personal capture data. Keep live credentials private.

## Sharing diagnostics

Never publish tokens, `authkey` values, authorization links, your data folder, complete SQLite databases or backups. Review every diagnostic archive before sharing it. The exporter masks known secrets in text but retains UIDs and game data. Raw captures are not anonymized. The app does not upload diagnostics automatically.

`packaging/public-crypto-material.json` lists shared public upstream files verified by their exact SHA-256 hashes. The exception applies only to those files. Do not publish other keys.
