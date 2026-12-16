"""Phase 3 acceptance T22.2 (docs/phase-3/M22-acceptance.md): a Phase 2 workspace with underscore folders, migrated
by the real brain through its folder_migration card.

Builds a legacy workspace in a temp folder (`_config`, `Agents/_templates`, a Second Brain with `_context`, `_research`,
`_raw` at the root and in three projects, one project with both `_context` and `context`), starts `tandem-brain` on
it, approves the migration card, and checks: every folder renamed, the conflict reported and untouched, the agent
context read from `context/`, and a write into `sources/` refused. Exit code 1 when a check fails.

    brain/.venv/bin/python scripts/acceptance_migrated.py
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx
import websockets

import acceptance_fresh as fresh  # station(), Bridge, free_port and the brain path are shared
from tandem_brain.connectors.local_files import LocalFilesConnector
from tandem_brain.errors import CommandError

PROJECTS = ("Studium", "Verein", "Tandem")
CONFLICT = "Tandem"  # this project has both `_context` and `context`


def legacy_workspace(root: Path) -> tuple[Path, Path]:
    home, brain = root / "Tandem", root / "Second Brain"
    (home / "_config").mkdir(parents=True)
    (home / "_config" / "owner.md").write_text("# Owner\n\nName: Legacy\n", encoding="utf-8")
    (home / "Agents" / "_templates" / "scout").mkdir(parents=True)
    (home / "Agents" / "_templates" / "scout" / "AGENT.md").write_text("---\nname: Scout\n---\n", encoding="utf-8")
    for slot in ("_context", "_research", "_raw"):
        (brain / slot).mkdir(parents=True)
    for name in PROJECTS:
        project = brain / "Projekte" / name
        for slot in ("_context", "_research", "_raw"):
            (project / slot).mkdir(parents=True)
        (project / "_context" / "brief.md").write_text(f"# {name}\n\nLegacy brief for {name}.\n", encoding="utf-8")
        (project / "_raw" / "scan.txt").write_text("original source\n", encoding="utf-8")
    (brain / "Projekte" / CONFLICT / "context").mkdir()
    (brain / "Projekte" / CONFLICT / "context" / "newer.md").write_text("already here\n", encoding="utf-8")
    locations = {"root": str(brain), "raw": str(brain / "_raw"), "context": str(brain / "_context"),
                 "research": str(brain / "_research"), "projects": str(brain / "Projekte"), "agents": ""}
    (home / "Data").mkdir()
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": locations}), encoding="utf-8")
    return home, brain


async def drive(port: int, token: str, home: Path, brain: Path) -> None:
    async with websockets.connect(f"ws://127.0.0.1:{port}/bridge") as ws:
        await ws.send(json.dumps({"token": token}))
        call = fresh.Bridge(ws)
        card = await call.until("card", lambda rows: next((c for c in rows if c["kind"] == "folder_migration"), None))
        fields = (card or {}).get("fields") or {}
        renames, conflicts = fields.get("renames") or [], fields.get("conflicts") or []
        fresh.station("migration card on start", card is not None, f"{len(renames)} renames, {len(conflicts)} conflicts")
        fresh.station("conflict named on the card", any(c["from"].endswith(f"{CONFLICT}/_context") for c in conflicts))
        before = sorted(p.name for p in (brain / "Projekte" / CONFLICT).iterdir())
        if card:
            await call("cards.decide", {"id": card["id"], "decision": "send"})
            done = await call.until("card", lambda rows: next((c for c in rows if c["id"] == card["id"] and c["status"] == "done"), None), 25)
            fresh.station("card approved and done", done is not None)
    left = sorted(str(p.relative_to(home.parent)) for p in home.parent.rglob("_*") if p.is_dir())
    expected = [f"Second Brain/Projekte/{CONFLICT}/_context"]
    fresh.station("every folder renamed except the conflict", left == expected, ", ".join(left) or "none left")
    after = sorted(p.name for p in (brain / "Projekte" / CONFLICT).iterdir())
    fresh.station("conflict left unchanged", (brain / "Projekte" / CONFLICT / "_context" / "brief.md").is_file()
                  and (brain / "Projekte" / CONFLICT / "context" / "newer.md").is_file(), f"{before} → {after}")
    fresh.station("config and templates renamed", (home / "config" / "owner.md").is_file() and (home / "Agents" / "templates" / "scout").is_dir())


def main() -> int:
    root = Path(tempfile.mkdtemp(prefix="tandem-migrate-"))
    home, brain = legacy_workspace(root)
    port, token = fresh.free_port(), secrets.token_hex(16)
    env = {**os.environ, "HOME": str(root), "TANDEM_HOME": str(home), "TANDEM_BRAIN_PORT": str(port), "TANDEM_TOKEN": token}
    env.pop("TANDEM_SENSES_PORT", None)
    process = subprocess.Popen([str(fresh.BRAIN)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    try:
        for _ in range(100):
            try:
                if httpx.get(f"http://127.0.0.1:{port}/health", headers={"Authorization": f"Bearer {token}"}, timeout=0.5).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.2)
        else:
            fresh.station("brain starts", False, process.stderr.read()[-300:] if process.poll() is not None else "no /health")
            return 1
        fresh.station("brain starts", True, "legacy workspace in <tmp>")
        asyncio.run(drive(port, token, home, brain))
    finally:
        process.terminate()
        process.wait(timeout=10)
    cli = subprocess.run([str(fresh.BRAIN.parent / "tandem"), "--home", str(home), "context", "--project", PROJECTS[0], "--json"],
                         env={**os.environ, "TANDEM_HOME": str(home)}, capture_output=True, text=True)
    fresh.station("agents read context/", cli.returncode == 0 and "Legacy brief for Studium" in cli.stdout, (cli.stderr or "")[-120:])
    try:
        LocalFilesConnector(brain).write("Projekte/Studium/sources/new.txt", "changed")
        fresh.station("write into sources/ refused", False, "the write went through")
    except CommandError as error:
        fresh.station("write into sources/ refused", error.code == "read_only", error.code)
    fresh.station("source file untouched", (brain / "Projekte" / "Studium" / "sources" / "scan.txt").read_text() == "original source\n")
    print(f"SUMMARY stations_failed={len(fresh.failed)}")
    return 1 if fresh.failed else 0


if __name__ == "__main__":
    sys.exit(main())
