[English](BUILD.md) · [Русский](BUILD.ru.md)

# Building and testing Vision Overlay

Use Windows x64, Git, Rust/MSVC 1.99.1, Visual Studio C++ Build Tools with the Windows SDK and Node.js 24.22.1. Tests also need Python 3.14 and `requirements-dev.txt`. The toolchain is pinned in `rust-toolchain.toml` and dependencies are locked in `Cargo.lock` and `web/package-lock.json`.

## Build both editions

```powershell
git clone https://github.com/w1ldy0uth/vision-overlay.git
cd vision-overlay
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File ./scripts/Build-Portable.ps1
$compiler = & ./scripts/Prepare-InnoSetup.ps1
$payload = Get-ChildItem dist -Directory -Filter '*-windows-x64-portable' | Select-Object -First 1
& ./scripts/Build-Installer.ps1 -Payload $payload.FullName -Compiler $compiler
```

The build verifies and unpacks `packaging/catalog/bootstrap.visioncatalog.gz`, validates the full catalog in Rust, generates console reference files, builds the frontend and embeds it in the server. It builds the release executables, checks the official Python runtime against its pinned SHA-256 hash and collects licenses. The first build needs internet access for dependencies. It requires no working installation or personal database.

Pass `-CatalogBundle <file.visioncatalog>` to build with another catalog. Incomplete or damaged bundles fail validation. See `packaging/catalog/source.json` for the bundled catalog's provenance and input hashes.

Both `dist/VisionOverlay-<version>-windows-x64-portable.zip` and `dist/VisionOverlay-<version>-windows-x64-setup.exe` ship with SHA-256 files. The installer uses the verified portable payload. `workspace.package.version` determines the version. An explicit `-Version` must match. The scripts never overwrite existing output. Move previous output aside or start with a clean checkout.

## Checks

Replace `<version>` in the paths with the release number.

```powershell
python -m pip install -r requirements-dev.txt
python scripts/audit_publication.py
python scripts/check_release.py
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --all-targets --locked
cargo test -p pktmon --lib --locked
cargo test -p auto-artifactarium --lib --locked
python -m unittest discover -s scripts -p "test_*.py"
python scripts/check_contract_examples.py
npm --prefix web test
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts/Test-AutoCapturePolicy.ps1
python scripts/verify_portable.py dist/VisionOverlay-<version>-windows-x64-portable.zip --output local-data/portable-check-new
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts/Test-InstalledUpdater.ps1
python scripts/verify_installer.py dist/VisionOverlay-<version>-windows-x64-setup.exe --output local-data/installer-check-new
```

The portable check verifies the archive, hashes, embedded Python and demo probe. It starts with an empty database, checks the full catalog, `gi.json`, duplicate startup, shutdown and relocation to a path containing Cyrillic characters and spaces. It does not launch the game, live capture or Windows tasks. CI uses `--headless` to avoid depending on Explorer or the tray.

## Debugging

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts/Build-Web.ps1
cargo build --workspace --locked
./target/debug/vision-server.exe --initialize
```

Debug builds default to `local-data` and port `18788`. Portable builds use `data` beside the executable and port `18789`. The ignored `docs` directory holds private development history. Public instructions live in `guides`.

## Releases

CI checks the code and both Windows packages. Pushing a matching version tag runs the same checks and a separate publication job. The build job has read-only access. Only the tag publication job can write repository contents. Actions are pinned by commit. CI cannot reproduce every Windows and game configuration.

Python writes ZIP entry paths with forward slashes on every OS. Publication verifies each artifact's SHA-256, version and resolved tag commit. Tags ending in `-beta.N` produce prereleases. Stable versions become the latest release. Both downloads include checksum files.

Use `-Development` for local package tests. These builds use a separate installation ID and data folder, and their filenames end in `-dev`.
