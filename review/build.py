#!/usr/bin/env python3

import json
from datetime import date
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def build() -> Path:
    root = Path(__file__).resolve().parent
    manifest = root / "manifest.json"
    package = json.loads(manifest.read_text(encoding="utf-8"))
    release = date.fromisoformat(package["releaseDate"])
    timestamp = (release.year, release.month, release.day, 0, 0, 0)
    target = root / "dist" / f"215lab-pr-review-{package['version']}.zip"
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
