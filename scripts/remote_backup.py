#!/usr/bin/env python3
"""P5.06 Backup & isolated restore utility for a Tandem service workspace (safe SQLite hot backup + SHA-256 manifest)."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import sys


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def backup_workspace(source: Path, dest: Path) -> dict:
    src = source.expanduser().resolve()
    dst = dest.expanduser().resolve()
    if not src.is_dir():
        raise FileNotFoundError(f"Workspace not found: {src}")
    dst.mkdir(parents=True, exist_ok=True, mode=0o700)
    files: dict[str, str] = {}
    for item in sorted(src.rglob("*")):
        if not item.is_file():
            continue
        rel = item.relative_to(src)
        if rel.name.startswith(".service.lock") or rel.name.endswith(("-wal", "-shm")):
            continue
        out = dst / rel
        out.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if item.suffix == ".db":
            # Hot-consistent SQLite backup without copying a live WAL file directly.
            with sqlite3.connect(str(item)) as src_conn, sqlite3.connect(str(out)) as dst_conn:
                src_conn.backup(dst_conn)
        else:
            shutil.copy2(item, out)
        files[str(rel)] = sha256_file(out)
    manifest = {
        "version": 1,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": str(src),
        "fileCount": len(files),
        "files": files,
    }
    (dst / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def restore_workspace(backup_dir: Path, target: Path) -> dict:
    bdir = backup_dir.expanduser().resolve()
    dst = target.expanduser().resolve()
    manifest_path = bdir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing manifest.json in {bdir}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    files = manifest.get("files") or {}
    if dst.exists() and any(dst.iterdir()):
        raise FileExistsError(f"Restore target must be empty for isolated verification: {dst}")
    dst.mkdir(parents=True, exist_ok=True, mode=0o700)
    verified = 0
    for rel, expected_hash in files.items():
        rel_path = Path(rel)
        if rel_path.is_absolute() or ".." in rel_path.parts:
            raise ValueError(f"Unsafe path in manifest: {rel}")
        src_file = bdir / rel_path
        if not src_file.is_file():
            raise FileNotFoundError(f"Backup missing file: {rel}")
        actual = sha256_file(src_file)
        if actual != expected_hash:
            raise ValueError(f"Checksum mismatch for {rel}: expected {expected_hash}, got {actual}")
        out = dst / rel_path
        out.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        shutil.copy2(src_file, out)
        verified += 1
    return {"ok": True, "restored": verified, "target": str(dst)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("backup", help="Create a verified hot backup of a Tandem workspace")
    b.add_argument("--source", type=Path, required=True)
    b.add_argument("--dest", type=Path, required=True)
    r = sub.add_parser("restore", help="Restore and verify a backup into an empty isolated directory")
    r.add_argument("--backup", type=Path, required=True)
    r.add_argument("--target", type=Path, required=True)
    args = parser.parse_args(argv)
    if args.cmd == "backup":
        res = backup_workspace(args.source, args.dest)
        print(json.dumps(res, indent=2))
    else:
        res = restore_workspace(args.backup, args.target)
        print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
