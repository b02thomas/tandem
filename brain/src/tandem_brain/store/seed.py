"""`tandem-brain --seed demo`: loads the fake adapter's sample data (ui/adapters/fake-data.js, read through Node so
both sides use the same rows) into an empty Store, so the pages can be compared with the fake side by side. A dev
tool: release builds ship neither the fake nor this file's source data, and it refuses a Store that holds anything."""

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

from tandem_brain.store import NEWEST_FIRST, Store

FAKE_DATA = Path(__file__).resolve().parents[4] / "ui" / "adapters" / "fake-data.js"
DUMP = "const m = await import(process.argv[1]); process.stdout.write(JSON.stringify({ data: m.DATA, settings: m.SETTINGS }));"


def demo_data(fake_data: Path = FAKE_DATA, node: str | None = None) -> tuple[dict[str, list[dict[str, Any]]], dict[str, Any]]:
    node = node or os.environ.get("TANDEM_NODE") or shutil.which("node")
    if not node:
        raise SystemExit("seed: Node.js is needed to read the fake adapter's data (set TANDEM_NODE or put node on PATH)")
    if not fake_data.is_file():
        raise SystemExit(f"seed: {fake_data} not found (the demo data lives in the source tree, not in the app)")
    out = subprocess.run([node, "--input-type=module", "-e", DUMP, fake_data.as_uri()], capture_output=True, text=True, timeout=30, check=True)
    dump = json.loads(out.stdout)
    return dump["data"], dump["settings"]


def seed(store: Store, data: dict[str, list[dict[str, Any]]], settings: dict[str, Any]) -> int:
    """Inserts every row through apply() (so each is validated); returns how many. Newest-first entities go in
    oldest first, so they read back in the fake's order."""
    if not store.is_empty():
        raise SystemExit("seed: the Store already holds data; demo data only goes into an empty one")
    n = 0
    for entity, rows in data.items():
        for row in reversed(rows) if entity in NEWEST_FIRST else rows:
            store.apply({"entity": entity, "op": "insert", "data": row}, by="seed")
            n += 1
    if settings:
        store.settings_set(settings, by="seed")
    return n
