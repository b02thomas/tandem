"""Phase 3 acceptance T22.1 (docs/phase-3/M22-acceptance.md): a fresh workspace driven through the real brain.

Starts `tandem-brain` with a new TANDEM_HOME and HOME (so neither ~/Tandem nor ~/Desktop is touched), then over the
/bridge websocket: onboarding (workspace.create, onboarding.finish), fitness.setup (no model: the marked template
plan), approves the week plan, creates a project agent, lists updates, and finally looks for folders starting with
`_`. Prints one line per station; exit code 1 when a station fails.

    brain/.venv/bin/python scripts/acceptance_fresh.py
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from datetime import date, timedelta
from pathlib import Path

import httpx
import websockets

BRAIN = Path(__file__).resolve().parents[1] / "brain" / ".venv" / "bin" / "tandem-brain"
failed: list[str] = []


def station(name: str, ok: bool, detail: str = "") -> None:
    print(f"{'OK  ' if ok else 'FAIL'} {name}{' · ' + detail if detail else ''}", flush=True)
    if not ok:
        failed.append(name)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Bridge:
    def __init__(self, ws):
        self.ws, self.n = ws, 0

    async def __call__(self, cmd: str, args: dict | None = None):
        self.n += 1
        await self.ws.send(json.dumps({"id": self.n, "cmd": cmd, "args": args or {}}))
        while True:
            frame = json.loads(await self.ws.recv())
            if frame.get("id") == self.n:
                if not frame.get("ok"):
                    raise RuntimeError(f"{cmd}: {frame.get('error')}")
                return frame["result"]

    async def until(self, entity: str, test, seconds: float = 20.0):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            rows = await self("store.read", {"entity": entity})
            hit = test(rows)
            if hit:
                return hit
            await asyncio.sleep(0.5)
        return None


async def drive(port: int, token: str, root: Path) -> None:
    async with websockets.connect(f"ws://127.0.0.1:{port}/bridge") as ws:
        await ws.send(json.dumps({"token": token}))
        call = Bridge(ws)
        made = await call("workspace.create", {"name": "Acceptance", "projects": ["Studium", "Verein", "Tandem"]})
        await call("onboarding.finish", {"name": "Acceptance"})
        station("onboarding", Path(made["root"]).is_dir() and len(made["projects"]) == 3, made["root"].replace(str(root), "<tmp>"))

        goals = await call("fitness.setup", {"goal": "build", "sports": ["strength", "run"], "days": [0, 2, 4], "minutes": 60,
                                             "level": "intermediate", "profile": {"sex": "m", "age": 30, "h": 180, "weight": 80}, "act": 1.55})
        station("fitness goals", goals.get("goals", goals).get("sessions") == 3, json.dumps(goals.get("goals", goals)))
        plan = await call.until("card", lambda rows: next((c for c in rows if c["kind"] == "workout_plan"), None))
        station("week plan card", plan is not None, plan and plan["title"])
        if plan:
            await call("cards.decide", {"id": plan["id"], "decision": "send"})
            workouts = await call.until("workout", lambda rows: [w for w in rows if w["id"].startswith("plan:")] or None, 20)
            monday = date.fromisoformat(plan["fields"]["week"])  # days already past are not planned (M22 review)
            due = sum(monday + timedelta(days=d["day"]) >= date.today() for d in plan["fields"]["days"])
            station("plan accepted → workouts", bool(workouts) and len(workouts) == due, f"{len(workouts or [])} planned, {due} due")
            shift = await call.until("card", lambda rows: next((c for c in rows if c["kind"] == "shift" and c["status"] == "open"), None))
            events = await call("store.read", {"entity": "event"})
            station("calendar waits for its own card", shift is not None and not [e for e in events if e["id"].startswith("fit:")])

        projects = await call("store.read", {"entity": "project"})
        studium = next((p["id"] for p in projects if p.get("name") == "Studium"), None)
        station("Studium project exists", bool(studium))
        agent, notes = {}, []
        for harness in ("claude-code", "codex", "gemini-cli", "deepagents"):  # a CLI harness needs no model (§18)
            try:
                agent = await call("agents.create", {"name": "Study Scout", "role": "Finds sources for Studium", "color": "#6366f1",
                                                     "harness": harness, "project": studium})
                break
            except RuntimeError as error:
                notes.append(f"{harness}: {error}")
        listed = (await call("agents.list", {}))["agents"]  # agents are folders (Agents/<id>/AGENT.md), not store rows
        row = next((a for a in listed if a["id"] == agent.get("id")), {})
        if agent:
            station("project agent", bool(studium) and row.get("id") == agent.get("id") and row.get("project") == studium, f"{row.get('id')} harness={row.get('harness')} project={row.get('project')}")
        else:  # no senses (CLI detection runs there) and no model key: the brain names what is missing
            expected = len(notes) == 4 and all("harness_missing" in n or "needs a model" in n for n in notes)
            if expected:
                print("SKIP project agent · no installed harness detected or model configured")
            else:
                station("project agent", False, "agent creation failed")

        updates = await call("updates.list", {})
        station("updates.list answers", isinstance(updates, list), f"{len(updates)} updates")


def main() -> int:
    root = Path(tempfile.mkdtemp(prefix="tandem-accept-"))
    home, port, token = root / "Tandem", free_port(), secrets.token_hex(16)
    env = {**os.environ, "HOME": str(root), "TANDEM_HOME": str(home), "TANDEM_BRAIN_PORT": str(port), "TANDEM_TOKEN": token}
    env.pop("TANDEM_SENSES_PORT", None)
    brain = subprocess.Popen([str(BRAIN)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    try:
        for _ in range(100):
            try:
                if httpx.get(f"http://127.0.0.1:{port}/health", headers={"Authorization": f"Bearer {token}"}, timeout=0.5).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.2)
        else:
            station("brain starts", False, (brain.stderr.read() if brain.poll() is not None else "no /health")[-300:])
            return 1
        station("brain starts", True, f"home <tmp>/Tandem, port {port}")
        asyncio.run(drive(port, token, root))
        underscored = sorted(str(p.relative_to(root)) for p in root.rglob("_*") if p.is_dir() and ".venv" not in p.parts)
        station("no folder starts with _", not underscored, ", ".join(underscored[:5]) or f"searched {root.name}")
    finally:
        brain.terminate()
        brain.wait(timeout=10)
    print(f"SUMMARY stations_failed={len(failed)}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
