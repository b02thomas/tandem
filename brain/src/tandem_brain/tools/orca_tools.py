"""Unified live agent lanes (Tandem runs + Orca CLI sessions) and steering commands."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.workspace import load as load_workspace

_ORCA_CANDIDATES = (
    "/Applications/Orca.app/Contents/Resources/bin/orca",
    "/opt/homebrew/bin/orca",
    "/usr/local/bin/orca",
)

_ACTIVE_STATES = frozenset({"running", "waiting", "blocked"})


def _find_orca() -> str | None:
    found = shutil.which("orca")
    if found:
        return found
    for candidate in _ORCA_CANDIDATES:
        if Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    return None


async def _run_orca(args: list[str], *, timeout: float = 8.0) -> tuple[bool, str, str]:
    binary = _find_orca()
    if not binary:
        return False, "", "Orca CLI nicht gefunden"
    try:
        proc = await asyncio.create_subprocess_exec(
            binary,
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.wait()
        except Exception:
            pass
        return False, "", "Orca CLI Zeitüberschreitung"
    except OSError as exc:
        return False, "", str(exc)
    return proc.returncode == 0, stdout_b.decode("utf-8", errors="replace"), stderr_b.decode("utf-8", errors="replace")


def _normalize_orca_state(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    if s in {"running", "working", "busy", "in_progress", "active", "starting"}:
        return "running"
    if s in {"waiting", "needs_input", "waiting_approval", "pending", "paused"}:
        return "waiting"
    if s in {"blocked", "stalled"}:
        return "blocked"
    if s in {"failed", "error", "crashed"}:
        return "failed"
    return "done"


def _normalize_harness(raw: Any) -> str:
    s = str(raw or "").strip().lower()
    if "claude" in s:
        return "claude-code"
    if "codex" in s or "openai" in s:
        return "codex"
    if "gemini" in s:
        return "gemini-cli"
    if "antigravity" in s or "agy" in s:
        return "antigravity"
    if "deep" in s:
        return "deepagents"
    return s or "orca"


async def list_unified_agents(
    home: Path,
    store: Any,
    *,
    include_done: bool = False,
    include_tandem: bool = True,
    limit: int = 12,
) -> dict[str, Any]:
    items: list[dict[str, Any]] = []

    if include_tandem and store is not None:
        ws_agents = {a["id"]: a for a in load_workspace(home).agents if not a.get("error")}
        runs = store.read({"entity": "run"}) or []
        for row in reversed(runs):
            status = str(row.get("status") or "done").lower()
            if status not in _ACTIVE_STATES and not include_done:
                continue
            aid = str(row.get("agent") or "main")
            ag = ws_agents.get(aid, {})
            items.append({
                "id": f"tandem:{row.get('id', '')}",
                "source": "tandem",
                "runId": str(row.get("id") or ""),
                "agentId": aid,
                "harness": _normalize_harness(ag.get("harness") or ("tandem" if aid == "main" else "deepagents")),
                "name": str(ag.get("name") or ("Tandem" if aid == "main" else aid)),
                "subtitle": str(row.get("note") or row.get("name") or "Tandem Lauf")[:120],
                "status": status if status in {"running", "waiting", "blocked", "done", "failed"} else "done",
                "kind": "run",
                "color": str(ag.get("color") or ("#F59E0B" if aid == "main" else "#4F46E5")),
                "canSend": True,
                "canStop": status in {"running", "waiting"},
                "canRead": True,
                "_sortKey": (0 if status in _ACTIVE_STATES else 1, 0),
            })

    orca_available = False
    orca_error = ""
    ok, stdout, stderr = await _run_orca(["agent", "list", "--json"], timeout=6.0)
    if ok and stdout.strip():
        try:
            payload = json.loads(stdout)
            raw_list = (payload.get("result") or {}).get("agents") if isinstance(payload, dict) else None
            if isinstance(raw_list, list):
                orca_available = True
                parsed_orca: list[dict[str, Any]] = []
                for row in raw_list:
                    if not isinstance(row, dict):
                        continue
                    sid = str(row.get("orcaSessionId") or "").strip()
                    if not sid:
                        continue
                    status = _normalize_orca_state(row.get("state"))
                    updated = int(row.get("updatedAt") or 0)
                    repo = str(row.get("repo") or "").strip()
                    ws = str(row.get("workspace") or "").strip()
                    title = str(row.get("title") or ws or row.get("agent") or "Orca Agent").strip()
                    sub_parts = [p for p in (repo, ws) if p and p != title]
                    subtitle = " · ".join(sub_parts) if sub_parts else f"Orca · {row.get('kind') or 'session'}"
                    last_msg = str(row.get("lastAssistantMessage") or "").strip()
                    parsed_orca.append({
                        "id": f"orca:{sid}",
                        "source": "orca",
                        "sessionId": sid,
                        "harness": _normalize_harness(row.get("agent")),
                        "agentType": str(row.get("agent") or "orca"),
                        "name": title[:80],
                        "subtitle": subtitle[:120],
                        "status": status,
                        "kind": str(row.get("kind") or "chat"),
                        "repo": repo,
                        "workspace": ws,
                        "lastMessage": last_msg[:260],
                        "canSend": True,
                        "canStop": False,
                        "canRead": True,
                        "_sortKey": (0 if status in _ACTIVE_STATES else 1, -updated),
                    })
                active_orca = [x for x in parsed_orca if x["status"] in _ACTIVE_STATES]
                if include_done:
                    chosen_orca = sorted(parsed_orca, key=lambda x: x["_sortKey"])[:limit]
                elif active_orca:
                    chosen_orca = sorted(active_orca, key=lambda x: x["_sortKey"])[:limit]
                else:
                    # Show the 5 most recent Orca sessions if none are actively running so the user can inspect/steer them
                    chosen_orca = sorted(parsed_orca, key=lambda x: x["_sortKey"])[:5]
                items.extend(chosen_orca)
        except ValueError:
            orca_error = "Ungültige JSON-Antwort von Orca CLI"
    elif stderr.strip():
        orca_error = stderr.strip().splitlines()[0][:140]

    items.sort(key=lambda x: x.get("_sortKey", (1, 0)))
    clean_items = [{k: v for k, v in item.items() if not k.startswith("_")} for item in items[: max(1, min(20, int(limit or 12)))]]
    active_count = sum(1 for it in clean_items if it.get("status") in _ACTIVE_STATES)
    return {
        "ok": True,
        "orcaAvailable": orca_available,
        **({"orcaError": orca_error} if orca_error and not orca_available else {}),
        "activeCount": active_count,
        "items": clean_items,
    }


def create_orca_commands_and_tools(
    home: Path,
    store: Any,
    *,
    harness: Any = None,
    chat: Any = None,
) -> tuple[dict[str, Callable[[dict[str, Any]], Any]], tuple[Callable[..., Any], ...]]:
    root = Path(home).expanduser().resolve()

    async def cmd_live_list(args: dict[str, Any] | None = None) -> dict[str, Any]:
        opts = args if isinstance(args, dict) else {}
        return await list_unified_agents(
            root,
            store,
            include_done=bool(opts.get("includeDone", False)),
            include_tandem=opts.get("includeTandem", True) is not False,
            limit=int(opts.get("limit") or 12),
        )

    async def cmd_live_send(args: dict[str, Any]) -> dict[str, Any]:
        source = str(args.get("source") or "").strip().lower()
        text = str(args.get("text") or "").strip()
        if not text:
            raise CommandError("bad_args", "Nachricht darf nicht leer sein")
        if source == "orca":
            sid = str(args.get("sessionId") or "").strip()
            if not sid:
                raise CommandError("bad_args", "sessionId fehlt für Orca-Agent")
            ok, out, err = await _run_orca(["agent", "send", sid, text], timeout=15.0)
            if not ok:
                raise CommandError("orca_failed", err.strip() or out.strip() or "Konnte Nachricht nicht an Orca senden")
            return {"ok": True, "source": "orca", "sessionId": sid, "output": out.strip()[:400]}
        if source == "tandem":
            aid = str(args.get("agentId") or "main").strip()
            if chat is None:
                raise CommandError("unavailable", "Chat-Service nicht verfügbar")
            res = await chat.send({"agent": aid, "text": text})
            return {"ok": True, "source": "tandem", "agentId": aid, **res}
        raise CommandError("bad_args", "source muss 'orca' oder 'tandem' sein")

    async def cmd_live_read(args: dict[str, Any]) -> dict[str, Any]:
        source = str(args.get("source") or "").strip().lower()
        if source == "orca":
            sid = str(args.get("sessionId") or "").strip()
            if not sid:
                raise CommandError("bad_args", "sessionId fehlt für Orca-Agent")
            ok, out, err = await _run_orca(["agent", "read", sid], timeout=10.0)
            if not ok:
                raise CommandError("orca_failed", err.strip() or "Konnte Orca-Ausgabe nicht lesen")
            return {"ok": True, "source": "orca", "sessionId": sid, "text": out.strip()[:4000]}
        if source == "tandem":
            aid = str(args.get("agentId") or "").strip()
            run_id = str(args.get("runId") or "").strip()
            if store is None:
                return {"ok": True, "source": "tandem", "text": ""}
            if run_id:
                row = next(iter(store.read({"entity": "run", "id": run_id})), None)
                if row and row.get("note"):
                    return {"ok": True, "source": "tandem", "runId": run_id, "text": str(row["note"])}
            msgs = [m for m in store.read({"entity": "message"}) if m.get("agent") == aid and m.get("who") != "me"]
            last = msgs[-1].get("text", "") if msgs else ""
            return {"ok": True, "source": "tandem", "agentId": aid, "text": str(last)[:4000]}
        raise CommandError("bad_args", "source muss 'orca' oder 'tandem' sein")

    async def cmd_live_stop(args: dict[str, Any]) -> dict[str, Any]:
        source = str(args.get("source") or "").strip().lower()
        if source == "tandem":
            run_id = str(args.get("runId") or "").strip()
            run = getattr(harness, "runs", {}).get(run_id) if harness is not None else None
            if run is None:
                raise CommandError("not_found", f"Kein aktiver Tandem-Lauf {run_id}")
            await run.cancel()
            return {"ok": True, "source": "tandem", "runId": run_id, "status": "cancelled"}
        raise CommandError("unsupported", "Direktes Stoppen wird für diesen Agent-Typ aktuell nicht unterstützt")

    # --- Agent Tools (callable by Tandem in chat; attaches interactive agent_lanes card!) ---

    async def orca_agents_list(include_done: bool = False) -> str:
        """List all currently active and recent agents across Tandem and Orca CLI, and attach an interactive live agent lanes card in chat."""
        res = await list_unified_agents(root, store, include_done=include_done, include_tandem=True, limit=12)
        if chat is not None and hasattr(chat, "record_chat_card"):
            active_n = res.get("activeCount", 0)
            chat.record_chat_card({
                "kind": "agent_lanes",
                "title": f"{active_n} aktive Agenten" if active_n else "Agenten · Tandem & Orca",
                "orcaAvailable": res.get("orcaAvailable", False),
                "activeCount": active_n,
                "items": res.get("items", []),
            })
        return json.dumps(res, ensure_ascii=False)

    orca_agents_list.__name__ = orca_agents_list.__qualname__ = "orca.agents_list"

    async def orca_agent_send(session_id: str, message: str) -> str:
        """Send a steering message to an Orca CLI agent session by its orcaSessionId."""
        res = await cmd_live_send({"source": "orca", "sessionId": session_id, "text": message})
        return json.dumps(res, ensure_ascii=False)

    orca_agent_send.__name__ = orca_agent_send.__qualname__ = "orca.agent_send"

    async def orca_agent_read(session_id: str) -> str:
        """Read the latest assistant output from an Orca CLI agent session by its orcaSessionId."""
        res = await cmd_live_read({"source": "orca", "sessionId": session_id})
        return json.dumps(res, ensure_ascii=False)

    orca_agent_read.__name__ = orca_agent_read.__qualname__ = "orca.agent_read"

    commands = {
        "agents.live_list": cmd_live_list,
        "agents.live_send": cmd_live_send,
        "agents.live_read": cmd_live_read,
        "agents.live_stop": cmd_live_stop,
    }
    return commands, (orca_agents_list, orca_agent_send, orca_agent_read)
