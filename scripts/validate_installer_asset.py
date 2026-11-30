"""Bind the installer and its checksum to the release tag and checkout."""
import argparse
import hashlib
import json
from pathlib import Path
import re


def validate(directory, tag, commit):
    if not re.fullmatch(r"v\d+\.\d+\.\d+(?:-beta\.\d+)?", tag):
        raise ValueError("Unexpected release tag")
    name = f"VisionOverlay-{tag[1:]}-windows-x64-setup.exe"
    if [p.name for p in directory.glob("*.exe")] != [name]:
        raise ValueError("Expected exactly the Windows x64 setup from the release")
    file = directory / name
    receipt = json.loads(file.with_suffix(".json").read_text(encoding="utf-8-sig"))
    with file.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if receipt != {
        "name": name, "version": tag[1:], "build_commit": commit,
        "sha256": digest, "bytes": file.stat().st_size,
    }:
        raise ValueError("Installer receipt does not match the requested release")
    if (directory / f"{name}.sha256").read_text(encoding="utf-8-sig").strip() != f"{digest}  {name}":
        raise ValueError("Installer checksum sidecar is invalid")
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    print(json.dumps(validate(args.directory, args.tag, args.commit)))
