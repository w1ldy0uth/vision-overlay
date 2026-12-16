"""Install, start, reinstall and remove a setup in an isolated Windows test directory."""
import argparse
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import time
from urllib.request import urlopen


def verify(setup, output, previous):
    output = output.resolve()
    output.mkdir(parents=True)
    program = output / "Program Files fixture"
    local = output / "LocalAppData fixture"
    env = {**os.environ, "LOCALAPPDATA": str(local)}
    launcher = program / "VisionOverlay.exe"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    def install(path, name):
        subprocess.run(
            [str(path), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
             f"/DIR={program}", f"/LOG={output / name}"],
            check=True, timeout=180, env=env, cwd=output,
        )
        assert launcher.is_file() and not (program / "portable.json").exists()
        if path == setup:
            instructions = Path(__file__).resolve().parents[1] / "packaging/installer"
            for filename in ("README.md", "README.ru.md"):
                assert (program / filename).read_bytes() == (instructions / filename).read_bytes()
            assert (program / "README.txt").read_bytes() == (program / "README.md").read_bytes()
        return json.loads((program / "installed.json").read_text(encoding="utf-8-sig"))

    def check_runtime(data):
        cmd = [str(launcher)]
        subprocess.run(cmd + ["--check"], check=True, timeout=15, env=env, cwd=output)
        process = subprocess.Popen(cmd + ["--headless"], env=env, cwd=output)
        try:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                assert process.poll() is None, "Launcher exited during startup"
                try:
                    with urlopen(f"http://127.0.0.1:{port}/api/v1/state", timeout=2) as response:
                        state = json.load(response)
                    assert state["profiles"] == []
                    break
                except OSError:
                    time.sleep(.2)
            else:
                raise TimeoutError("Server did not start")
            assert (data / "vision-overlay.sqlite3").is_file()
            assert not (program / "data").exists()
        finally:
            subprocess.run(cmd + ["--stop"], check=True, timeout=10, env=env, cwd=output)
            assert process.wait(timeout=25) == 0

    try:
        first = install(previous or setup, "install.log")
        data = local / ("VisionOverlayDevelopment" if first["build_commit"] == "development" else "VisionOverlay")
        data.mkdir(parents=True)
        (data / "launcher.json").write_text(json.dumps({"port": port}))
        check_runtime(data)
        database = data / "vision-overlay.sqlite3"
        with sqlite3.connect(database) as sql:
            sql.execute("CREATE TABLE installer_smoke (value TEXT NOT NULL)")
            sql.execute("INSERT INTO installer_smoke VALUES ('preserve me')")
        latest = install(setup, "upgrade.log")
        if previous:
            assert first["version"] != latest["version"]
        check_runtime(data)
        with sqlite3.connect(database) as sql:
            assert sql.execute("SELECT value FROM installer_smoke").fetchone() == ("preserve me",)
    finally:
        uninstallers = list(program.glob("unins*.exe"))
        if uninstallers:
            assert len(uninstallers) == 1
            subprocess.run([str(uninstallers[0]), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"],
                           check=True, timeout=60, cwd=output, env=env)
    assert database.is_file() and not launcher.exists()
    result = {"installed": first["version"], "upgraded_to": latest["version"],
              "preserved_local_data": True, "uninstalled": True}
    (output / "verification.json").write_text(json.dumps(result, indent=2))
    print(result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("setup", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    verify(args.setup.resolve(), args.output, args.previous.resolve() if args.previous else None)
