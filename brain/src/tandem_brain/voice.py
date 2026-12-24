"""Voice <-> Brain protocol (Phase 2 CONTRACTS §12): context, tool bridge, turn history, and state sync."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from datetime import datetime
import asyncio
import inspect
import json
from pathlib import Path
import re
from typing import Any
import uuid

from tandem_brain.approval import running
from tandem_brain.cards import TOOL_SCHEMA as CARDS_TOOL_SCHEMA
from tandem_brain.cards.ask_bridge import approved_args
from tandem_brain.errors import CommandError
from tandem_brain.folders import config_file
from tandem_brain.harness.runner import approval_tools
from tandem_brain.memory import TOOL_SCHEMAS as MEMORY_TOOL_SCHEMAS
from tandem_brain.workspace.onboarding import load_profile

VOICE_STATES = frozenset({"connecting", "listening", "thinking", "executing", "speaking", "idle"})

DELEGATE_SCHEMA: dict[str, Any] = {
    "name": "tandem.delegate",
    "description": (
        "Delegate a multi-step, project-scoped, or complex request to a Tandem workspace agent "
        "(default 'main') running on the configured main model (Claude, ChatGPT, or Ollama)."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "task": {"type": "string", "description": "Clear instruction for the Tandem workspace agent."},
            "agent": {"type": "string", "description": "Target workspace agent id (defaults to 'main')."},
        },
        "required": ["task"],
        "additionalProperties": False,
    },
}


def _safe_alias(name: str) -> str:
    """Gemini Live function declarations require [A-Za-z_][A-Za-z0-9_.-]*; expose both canonical and underscore names."""
    return re.sub(r"[^A-Za-z0-9_]", "_", name)


def _failure(result: Any) -> str:
    """Why a tool that answered did nothing, or "" when it did its job."""
    if not isinstance(result, dict):
        return ""
    if result.get("status") == "not_connected":
        return "not connected"
    if result.get("error") or result.get("ok") is False:
        return str(result.get("error") or "it did not work")
    return ""


def _read_optional(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


class VoiceBridge:
    """Bridges Gemini Live and local Parakeet STT voice turns directly into the Tandem main agent."""

    def __init__(
        self,
        home: str | Path,
        *,
        store: Any,
        chat: Any,
        harness: Any,
        memory: Any = None,
        tool_schemas: Sequence[dict[str, Any]] = (),
        tool_functions: Sequence[Callable[..., Any]] = (),
        publish_event: Callable[[str, dict[str, Any]], None] | None = None,
        on_owner: Callable[[], None] = lambda: None,
        approval_gate: Callable[[str, str, str, dict[str, Any]], Awaitable[dict[str, Any]]] | None = None,
    ):
        self.approval_gate = approval_gate
        self._asked: set[asyncio.Task[str]] = set()  # calls waiting for the owner's yes
        self.on_owner = on_owner  # the owner said something (not a tool, not a schedule)
        self.home = Path(home).expanduser().resolve()
        self.store = store
        self.chat = chat
        self.harness = harness
        self.memory = memory
        self.publish_event = publish_event or (lambda _ev, _data: None)
        self._state: str = "idle"

        all_schemas = [*tool_schemas, CARDS_TOOL_SCHEMA, *MEMORY_TOOL_SCHEMAS, DELEGATE_SCHEMA]
        self._schemas: list[dict[str, Any]] = []
        seen: set[str] = set()
        for schema in all_schemas:
            name = schema.get("name")
            if isinstance(name, str) and name not in seen:
                seen.add(name)
                self._schemas.append(schema)

        self._offered = {alias: name for name in seen for alias in (name, _safe_alias(name))}

        self._tools: dict[str, Callable[..., Any]] = {}
        for fn in tool_functions:
            raw_name = getattr(fn, "__name__", "")
            if not raw_name:
                continue
            self._tools[raw_name] = fn
            self._tools[_safe_alias(raw_name)] = fn
            # Support dotted names for MCP/Brain tools whose Python function uses underscores (e.g. prepare_card -> cards.prepare).
            if raw_name == "prepare_card":
                self._tools["cards.prepare"] = fn
                self._tools["cards_prepare"] = fn
            elif raw_name == "memory_note":
                self._tools["memory.note"] = fn
            elif raw_name == "memory_recall":
                self._tools["memory.recall"] = fn

    def set_state(self, state: str, **extra: Any) -> dict[str, Any]:
        norm = str(state or "").strip().lower()
        if norm not in VOICE_STATES:
            raise CommandError("bad_args", f"voice state must be one of {sorted(VOICE_STATES)}")
        self._state = norm
        payload = {"state": norm, **{k: v for k, v in extra.items() if v is not None}}
        self.publish_event("voice.state", payload)
        return payload

    def context(self, active_page: str | None = None) -> dict[str, Any]:
        profile = load_profile(self.home, self.store)
        sections: list[str] = [
            f"# Tandem Assistant ({profile['workspaceTitle']})",
            f"Owner: {profile['name']}"
            + (f" · Projects folder: {profile['secondBrainRoot']}" if profile.get("secondBrainRoot") else ""),
        ]
        if active_page and str(active_page).strip():
            sections.append(f"Active workspace page: {str(active_page).strip()}")
        try:
            raw_settings = json.loads((self.home / "Data" / "settings.json").read_text(encoding="utf-8"))
            speech_lang = str(raw_settings.get("speechLang") or "").strip()
        except (OSError, ValueError, TypeError):
            speech_lang = ""
        if speech_lang and speech_lang.lower() != "auto":
            sections.append(
                f"Voice language lock: {speech_lang}. Always speak and reply in {speech_lang}, "
                "including during computer-use / screen tool execution. Never switch to English because tool outputs are in English."
            )

        for label, rel in (
            ("Workspace Rules (AGENTS.md)", Path("AGENTS.md")),
            ("Owner Profile (config/owner.md)", config_file(self.home, "owner.md").relative_to(self.home)),
            ("Voice & Tone (config/voice.md)", config_file(self.home, "voice.md").relative_to(self.home)),
            ("Memory Rules (Memory/AGENTS.md)", Path("Memory") / "AGENTS.md"),
        ):
            content = _read_optional(self.home / rel)
            if content:
                sections.append(f"## {label}\n{content}")

        if self.memory is not None:
            recent = _read_optional(self.home / "Memory" / "buffer.md")
            if recent:
                tail = "\n".join(recent.splitlines()[-30:]).strip()
                if tail:
                    sections.append(f"## Recent Memory Buffer\n{tail}")

        exported_tools = [
            {
                "name": _safe_alias(schema["name"]),
                "canonicalName": schema["name"],
                "description": schema.get("description", ""),
                "inputSchema": schema.get("inputSchema", {"type": "object", "properties": {}}),
            }
            for schema in self._schemas
        ]
        return {
            "system": "\n\n".join(sections),
            "profile": profile,
            "tools": exported_tools,
        }

    async def execute_tool(self, name: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
        if not isinstance(name, str) or not name.strip():
            raise CommandError("bad_args", "tool name must be a non-empty string")
        if args is not None and not isinstance(args, dict):
            raise CommandError("bad_args", "tool args must be an object")
        clean_name = name.strip()
        call_args = dict(args or {})

        if clean_name in {"tandem.delegate", "tandem_delegate"}:
            return await self._delegate(call_args)

        canonical = self._offered.get(clean_name)  # only what context() offers the call
        fn = self._tools.get(canonical) or self._tools.get(_safe_alias(canonical)) if canonical else None
        if fn is None:
            raise CommandError("unknown_tool", f"Unknown voice tool {clean_name}")
        if {canonical, _safe_alias(canonical)} & approval_tools(self.home):
            return await self._ask_owner(canonical, fn, call_args)

        self.set_state("executing", tool=clean_name, via="gemini-live")
        try:
            res = await self._call(canonical, fn, call_args)
            text = res if isinstance(res, str) else json.dumps(res, ensure_ascii=False)
            return {"ok": True, "tool": clean_name, "result": res, "output": text}
        finally:
            self.set_state("thinking", via="gemini-live")

    async def _call(self, name: str, fn: Callable[..., Any], args: dict[str, Any]) -> Any:
        # A screen action takes seconds: on the loop it would hold up the whole brain, Esc Esc included.
        res = await asyncio.to_thread(fn, **args) if name.startswith("screen.") else fn(**args)
        return await res if inspect.isawaitable(res) else res

    async def _ask_owner(self, name: str, fn: Callable[..., Any], args: dict[str, Any]) -> dict[str, Any]:
        """Puts a tool of config/approvals.md on an Approval-Card. The call goes on talking meanwhile, so the tool runs
        by itself once the owner says yes."""
        gate = self.approval_gate
        if gate is None:
            raise CommandError("approval_required", f"{name} needs the owner's approval, which cannot be asked for right now")
        try:
            inspect.signature(fn).bind(**args)
        except TypeError as error:  # the owner is never asked about a call that cannot run
            raise CommandError("bad_args", f"{name}: {error}") from None

        async def wait() -> str:
            """Returns why the owner was not asked, or did not decide in time."""
            # Named: Cards only reports a dismissal for a card that belongs to a run.
            verdict = await gate("voice", "main", name, args)
            if not verdict.get("approved"):
                return str(verdict.get("reason") or "")
            approval = verdict.get("call")
            given = args
            if approval is not None:
                approval.take(name)
                given = approved_args(approval.card) or args  # the owner may have changed them on the card
            try:
                with running(approval):
                    result = await self._call(name, fn, given)
                failed = _failure(result)
                if approval is not None:
                    approval.settle(failed or str(result), failed=bool(failed))
            except Exception as error:
                failed = str(error) or type(error).__name__
            if failed:
                self.publish_event("notify", {"kind": "warn", "title": f"{name} failed", "body": failed[:200]})
            else:
                self.publish_event("notify", {"kind": "ok", "title": "Done after your approval", "body": name})
            return ""

        task = asyncio.create_task(wait())
        self._asked.add(task)
        task.add_done_callback(self._asked.discard)
        await asyncio.sleep(0)  # the card is made before anyone is told about it
        if task.done() and (refused := task.result()):
            raise CommandError("bad_args", f"{name}: {refused}")
        return {
            "ok": True, "tool": name, "waitingApproval": True,
            "output": f"Not done yet: {name} is on an Approval-Card in Tandem and runs once the owner approves it there. Tell them so.",
        }

    async def _delegate(self, args: dict[str, Any]) -> dict[str, Any]:
        task = args.get("task")
        if not isinstance(task, str) or not task.strip():
            raise CommandError("bad_args", "tandem.delegate requires a non-empty task")
        target = str(args.get("agent") or "main").strip() or "main"
        self.set_state("executing", tool="tandem.delegate", agent=target, via="gemini-live")
        outcome = await self.chat_turn(agent=target, text=task.strip(), via="voice")
        return {
            "ok": outcome["ok"],
            "tool": "tandem.delegate",
            "runId": outcome["runId"],
            "status": outcome["status"],
            "waitingApproval": outcome["waitingApproval"],
            "output": outcome["text"],
        }

    async def chat_turn(self, *, agent: str = "main", text: str, via: str = "voice") -> dict[str, Any]:
        thread_id = self.chat.ensure_active_thread(agent) if hasattr(self.chat, "ensure_active_thread") else None
        started = await self.chat.send({"agent": agent, "text": text, "via": via, **({"threadId": thread_id} if thread_id else {})})
        run_id = started["runId"]
        run = self.harness.runs.get(run_id)
        if run is not None and run._task is not None:
            await run._task
        state = getattr(run, "state", "done")
        last = getattr(run, "last_result", None)
        waiting = state == "waiting"
        if waiting:
            reply_text = "Ich habe dafür eine Freigabe-Karte (Approval-Card) in Tandem vorbereitet."
        elif isinstance(last, dict):
            if last.get("status") == "failed":
                state = "failed"
                reply_text = str(last.get("error") or "Run failed")
            elif last.get("status") == "cancelled":
                state = "cancelled"
                reply_text = "Run cancelled"
            else:
                reply_text = str(last.get("text") or "")
        else:
            row = next(iter(self.store.read({"entity": "run", "id": run_id})), None)
            reply_text = str((row or {}).get("note") or "")
        return {
            "ok": state in {"done", "waiting"},
            "runId": run_id,
            "status": state,
            "text": reply_text,
            "waitingApproval": waiting,
        }

    def record_turn(
        self,
        *,
        user: str,
        assistant: str,
        via: str = "gemini-live",
        session_id: str | None = None,
    ) -> dict[str, Any]:
        user_text = str(user or "").strip()
        assistant_text = str(assistant or "").strip()
        if not user_text and not assistant_text:
            raise CommandError("bad_args", "voice turn requires user or assistant text")
        if user_text:
            self.on_owner()
        now = datetime.now().astimezone().strftime("%H:%M")
        inserted: list[str] = []
        if session_id:
            card_id = f"live_{session_id}"
            existing = next(iter(self.store.read({"entity": "message", "id": card_id})), None)
            live = dict((existing or {}).get("card") or {})
            turns = list(live.get("turns") or [])
            turns.append({"t": now, "user": user_text, "assistant": assistant_text})
            summary = assistant_text[:220] if assistant_text else user_text[:220]
            live_data = {
                "kind": "live_session",
                "id": session_id,
                "via": via,
                "startedAt": live.get("startedAt") or now,
                "updatedAt": now,
                "status": "active",
                "summary": summary,
                "tasks": list(live.get("tasks") or []),
                "turns": turns,
            }
            payload = {
                "id": card_id,
                "agent": "main",
                "who": "main",
                "t": live_data["startedAt"],
                "text": "",
                "card": live_data,
            }
            if existing is None:
                self.store.apply({"entity": "message", "op": "insert", "data": payload}, by="agent")
            else:
                self.store.apply({"entity": "message", "op": "update", "id": card_id, "data": payload}, by="agent")
            inserted.append(card_id)
        else:
            if user_text:
                uid = "msg_" + uuid.uuid4().hex
                self.store.apply(
                    {
                        "entity": "message",
                        "op": "insert",
                        "data": {"id": uid, "agent": "main", "who": "me", "t": now, "text": user_text},
                    },
                    by="you",
                )
                inserted.append(uid)
            if assistant_text:
                aid = "msg_" + uuid.uuid4().hex
                self.store.apply(
                    {
                        "entity": "message",
                        "op": "insert",
                        "data": {"id": aid, "agent": "main", "who": "main", "t": now, "text": assistant_text},
                    },
                    by="agent",
                )
                inserted.append(aid)
        memory_id = None
        if self.memory is not None and user_text and assistant_text:
            summary = f"Voice ({via}) — User: {user_text[:400]} | Tandem: {assistant_text[:500]}"
            memory_id = self.memory.note(summary, f"voice:{via}")
        self.set_state("idle", via=via)
        return {"ok": True, "messages": inserted, "memoryId": memory_id, "sessionId": session_id}

    def end_session(
        self,
        *,
        session_id: str,
        summary: str | None = None,
        tasks: list[str] | None = None,
        via: str = "gemini-live",
    ) -> dict[str, Any]:
        sid = str(session_id or "").strip()
        if not sid:
            raise CommandError("bad_args", "session_id is required")
        card_id = f"live_{sid}"
        existing = next(iter(self.store.read({"entity": "message", "id": card_id})), None)
        if existing is None:
            return {"ok": True, "sessionId": sid, "found": False}
        live = dict(existing.get("card") or {})
        turns = list(live.get("turns") or [])
        now = datetime.now().astimezone().strftime("%H:%M")
        derived_summary = (summary or "").strip() or live.get("summary") or (
            turns[-1].get("assistant") or turns[-1].get("user") if turns else "Live-Sitzung beendet."
        )
        derived_tasks = list(tasks) if tasks is not None else list(live.get("tasks") or [])
        if not derived_tasks:
            for turn in turns:
                u = str(turn.get("user") or "")
                if any(kw in u.lower() for kw in ("erinnere", "aufgabe", "todo", "prüf", "schreib", "öffne", "mach")):
                    derived_tasks.append(u[:120])
        live.update({
            "kind": "live_session",
            "status": "ended",
            "endedAt": now,
            "updatedAt": now,
            "summary": str(derived_summary)[:280],
            "tasks": derived_tasks[:6],
        })
        self.store.apply({"entity": "message", "op": "update", "id": card_id, "data": {"card": live}}, by="agent")
        self.set_state("idle", via=via)
        return {"ok": True, "sessionId": sid, "found": True, "turns": len(turns), "tasks": live["tasks"]}
