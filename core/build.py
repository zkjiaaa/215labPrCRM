#!/usr/bin/env python3

import json
from datetime import date
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def build() -> Path:
    root = Path(__file__).resolve().parent
    manifest = root / "manifest.json"
    package = json.loads(manifest.read_text(encoding="utf-8"))
    if package["version"] != "1.4.4":
        raise ValueError("Expected PR Core version 1.4.4")
    # Client assets must ship beside the module metadata that registers them.
    client = json.loads((root / "files/custom/Espo/Modules/PrCore/Resources/metadata/app/client.json").read_text())
    assets = client["scriptList"][1:] + [item["href"] for item in client["linkList"][1:]]
    for asset in assets:
        path = root / "files" / asset
        if not path.is_relative_to(root / "files/client/custom/modules/pr-core/src") or not path.is_file():
            raise ValueError(f"Missing or out-of-module client asset: {asset}")
    release = date.fromisoformat(package["releaseDate"])
    timestamp = (release.year, release.month, release.day, 0, 0, 0)
    target = root / "dist" / f"215lab-pr-core-{package['version']}.zip"
    target.parent.mkdir(exist_ok=True)

    sources = [manifest]
    for directory in ("files", "scripts"):
        for path in sorted((root / directory).rglob("*")):
            relative = path.relative_to(root)
            if path.is_file() and not any(part.startswith(".") for part in relative.parts):
                sources.append(path)

    with ZipFile(target, "w", compression=ZIP_DEFLATED) as archive:
        for path in sources:
            member = ZipInfo(path.relative_to(root).as_posix(), timestamp)
            archive.writestr(member, path.read_bytes(), compress_type=ZIP_DEFLATED)

    return target


if __name__ == "__main__":
    print(build())
