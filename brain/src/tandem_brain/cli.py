"""Thin `tandem` CLI client (Phase 2 M16 T16.7 · CONTRACTS §15):
  - tandem context [--project <slug>] [--json]
  - tandem memory search <query>
  - tandem memory note <text> --source <src>
  - tandem ask <agent> <prompt>
Works against a running local Brain on 127.0.0.1 (with launch token) or directly offline on ~/Tandem/.
Never bypasses Approval-Cards; `sources/` remains strictly read-only."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
from typing import Any

import httpx

from tandem_brain.icm import build_context
from tandem_brain.memory import Memory
from tandem_brain.store import Store


def _default_home() -> Path:
    return Path(os.environ.get("TANDEM_HOME") or (Path.home() / "Tandem")).expanduser().resolve()


def _brain_url_and_token() -> tuple[str | None, str | None]:
    port = os.environ.get("TANDEM_BRAIN_PORT")
    token = os.environ.get("TANDEM_LAUNCH_TOKEN")
    if port and token:
        return f"http://127.0.0.1:{port}", token
    return None, None


def run_cli(argv: list[str] | None = None, *, home: Path | None = None) -> tuple[int, str]:
    parser = argparse.ArgumentParser(prog="tandem", description="Tandem local workspace CLI")
    parser.add_argument("--home", default=None, help="Path to Tandem workspace (defaults to $TANDEM_HOME or ~/Tandem)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_ctx = sub.add_parser("context", help="Print assembled ICM context for an agent or project")
    p_ctx.add_argument("--project", default=None, help="Optional project slug under Projekte/")
    p_ctx.add_argument("--task", default=None, help="Optional task hint for selective skill loading")
    p_ctx.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON instead of Markdown")

    p_mem = sub.add_parser("memory", help="Search or append to canonical Tandem Memory")
    mem_sub = p_mem.add_subparsers(dest="mem_cmd", required=True)
    p_ms = mem_sub.add_parser("search", help="Search Memory/buffer.md and Memory/topics/")
    p_ms.add_argument("query", nargs="+")
    p_mn = mem_sub.add_parser("note", help="Append a cited note to Memory/buffer.md")
    p_mn.add_argument("text", nargs="+")
    p_mn.add_argument("--source", required=True, help="Citation source (e.g. cli:claude)")

    p_ask = sub.add_parser("ask", help="Run a prompt through a Tandem workspace agent via the local Brain")
    p_ask.add_argument("agent", help="Workspace agent id (e.g. main)")
    p_ask.add_argument("prompt", nargs="+", help="Prompt text")

    ns = parser.parse_args(argv)
    ws_home = Path(ns.home).expanduser().resolve() if ns.home else (home or _default_home())

    if ns.command == "context":
        db_path = ws_home / "Data" / "tandem.db"
        store = Store(db_path) if db_path.is_file() else None
        try:
            ctx = build_context(ws_home, project=ns.project, task=ns.task, store=store)
        finally:
            if store is not None:
                store.close()
        return 0, (json.dumps(ctx, indent=2, ensure_ascii=False) if ns.as_json else ctx["text"])

    url, token = _brain_url_and_token()
    if ns.command == "memory":
        if ns.mem_cmd == "search":
            query = " ".join(ns.query).strip()
            if url and token:
                r = httpx.get(f"{url}/memory/recall", params={"q": query}, headers={"Authorization": f"Bearer {token}"}, timeout=10.0)
                r.raise_for_status()
                return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)
            mem = Memory(ws_home)
            return 0, json.dumps({"results": mem.recall(query)}, indent=2, ensure_ascii=False)

        if ns.mem_cmd == "note":
            text = " ".join(ns.text).strip()
            if url and token:
                r = httpx.post(f"{url}/memory/note", json={"text": text, "source": ns.source}, headers={"Authorization": f"Bearer {token}"}, timeout=10.0)
                r.raise_for_status()
                return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)
            mem = Memory(ws_home)
            ident = mem.note(text, ns.source)
            return 0, json.dumps({"id": ident}, indent=2, ensure_ascii=False)

    if ns.command == "ask":
        prompt_text = " ".join(ns.prompt).strip()
        if not url or not token:
            return 2, json.dumps({"error": "brain_offline", "message": "tandem ask requires a running local Brain (TANDEM_BRAIN_PORT + TANDEM_LAUNCH_TOKEN)"})
        r = httpx.post(
            f"{url}/voice/chat",
            json={"agent": ns.agent, "text": prompt_text, "via": "cli"},
            headers={"Authorization": f"Bearer {token}"},
            timeout=120.0,
        )
        r.raise_for_status()
        return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)

    return 1, "Unknown command"


def main(argv: list[str] | None = None) -> None:
    code, out = run_cli(argv)
    if out:
        print(out)
    raise SystemExit(code)


if __name__ == "__main__":
    main()
