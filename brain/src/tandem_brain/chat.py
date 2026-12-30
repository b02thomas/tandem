"""Chat commands and run-event projection for the Bridge (CONTRACTS §2, §5)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
import inspect
import time
from typing import Any
import uuid

from tandem_brain.errors import CommandError
from tandem_brain.harness.steps import format_tool_label
from tandem_brain import workspace
from tandem_brain.voice import VOICE_STATES


class Chat:
    def __init__(self, harness: Any, store: Any, publish_event: Callable[[str, dict[str, Any]], None]):
        self.harness, self.store, self.publish_event = harness, store, publish_event
        self._source_agents: dict[str, str] = {}
        self._run_threads: dict[str, str] = {}
        self._run_via: dict[str, str] = {}
        self._run_steps: dict[str, list[dict[str, Any]]] = {}
        self._run_started: dict[str, float] = {}
        self._pending_doc_cards: list[dict[str, Any]] = []

    def record_chat_card(self, card: dict[str, Any]) -> None:
        if isinstance(card, dict) and card.get("kind"):
            self._pending_doc_cards.append(card)

    def record_document_card(self, card: dict[str, Any]) -> None:
        if isinstance(card, dict) and card.get("kind") == "document":
            self._pending_doc_cards.append(card)

    def commands(self) -> dict[str, Callable[[dict[str, Any]], Any]]:
        return {
            "chat.send": self.send,
            "chat.mention": self.mention,
            "chat.clear": self.clear,
            "chat.new_with_context": self.new_with_context,
            "chat.voice_state": self.voice_state,
            "chat.threads_list": self.threads_list,
            "chat.thread_create": self.thread_create,
            "chat.thread_switch": self.thread_switch,
            "chat.thread_rename": self.thread_rename,
            "chat.thread_archive": self.thread_archive,
            "chat.thread_messages": self.thread_messages,
            "runs.start": self.start_lane,
        }

    # --- Persistent Multi-Thread management (Phase 7 M30 · T30.1) ---

    def _supports_threads(self) -> bool:
        return hasattr(self.store, "columns") and "chat_thread" in getattr(self.store, "columns", {})

    def ensure_active_thread(self, agent: str, *, title: str = "Haupt-Thread") -> str | None:
        """Return the active persistent thread ID for `agent`, creating a default thread if needed."""
        if not self._supports_threads():
            return None
        settings = self.store.settings_get()
        active_id = settings.get(f"activeChatThread.{agent}")
        all_rows = [r for r in self.store.read({"entity": "chat_thread"}) if r.get("agent") == agent]
        if isinstance(active_id, str) and any(r["id"] == active_id and not r.get("archived") for r in all_rows):
            return active_id
        live = [r for r in all_rows if not r.get("archived")]
        if live:
            tid = live[-1]["id"]
            self.store.settings_set({f"activeChatThread.{agent}": tid})
            return tid
        now_iso = datetime.now().astimezone().isoformat(timespec="seconds")
        tid = f"thr_{agent}_{uuid.uuid4().hex[:10]}"
        self.store.apply({
            "entity": "chat_thread", "op": "insert",
            "data": {"id": tid, "agent": agent, "title": title, "created_at": now_iso, "updated_at": now_iso, "archived": False},
        }, by="agent")
        self.store.settings_set({f"activeChatThread.{agent}": tid})
        return tid

    def threads_list(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        include_archived = bool(args.get("includeArchived"))
        active_id = self.ensure_active_thread(agent)
        rows = [
            r for r in self.store.read({"entity": "chat_thread"})
            if r.get("agent") == agent and (include_archived or not r.get("archived"))
        ] if self._supports_threads() else []
        rows.sort(key=lambda r: str(r.get("updated_at") or r.get("created_at") or ""), reverse=True)
        return {"agent": agent, "activeThreadId": active_id, "threads": rows}

    def thread_create(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        title = str(args.get("title") or "Neuer Thread").strip() or "Neuer Thread"
        folder = str(args.get("folder") or "").strip() or None
        branch = str(args.get("worktreeBranch") or "").strip() or None
        switch = args.get("switch", True) is not False
        now_iso = datetime.now().astimezone().isoformat(timespec="seconds")
        tid = f"thr_{agent}_{uuid.uuid4().hex[:10]}"
        row_data: dict[str, Any] = {
            "id": tid, "agent": agent, "title": title[:120],
            "created_at": now_iso, "updated_at": now_iso, "archived": False,
        }
        if folder:
            row_data["folder"] = folder
        if branch:
            row_data["worktree_branch"] = branch
        if self._supports_threads():
            self.store.apply({"entity": "chat_thread", "op": "insert", "data": row_data}, by="you")
            if switch:
                self.store.settings_set({f"activeChatThread.{agent}": tid})
        self.publish_event("chat.thread", {"action": "created", "agent": agent, "thread": row_data, "active": switch})
        return {"ok": True, "thread": row_data, "activeThreadId": tid if switch else self.ensure_active_thread(agent)}

    def thread_switch(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        tid = self._text(args, "threadId")
        if self._supports_threads():
            row = next(iter(self.store.read({"entity": "chat_thread", "id": tid})), None)
            if row is None or row.get("agent") != agent:
                raise CommandError("not_found", f"No chat thread {tid} for agent {agent}")
            self.store.settings_set({f"activeChatThread.{agent}": tid})
        self.publish_event("chat.thread", {"action": "switched", "agent": agent, "threadId": tid})
        return {"ok": True, "agent": agent, "activeThreadId": tid}

    def thread_rename(self, args: dict[str, Any]) -> dict[str, Any]:
        tid = self._text(args, "threadId")
        title = self._text(args, "title")[:120]
        if not self._supports_threads():
            raise CommandError("not_found", f"No chat thread {tid}")
        row = next(iter(self.store.read({"entity": "chat_thread", "id": tid})), None)
        if row is None:
            raise CommandError("not_found", f"No chat thread {tid}")
        now_iso = datetime.now().astimezone().isoformat(timespec="seconds")
        self.store.apply({"entity": "chat_thread", "op": "update", "id": tid, "data": {"title": title, "updated_at": now_iso}}, by="you")
        self.publish_event("chat.thread", {"action": "renamed", "agent": row["agent"], "threadId": tid, "title": title})
        return {"ok": True, "threadId": tid, "title": title}

    def thread_archive(self, args: dict[str, Any]) -> dict[str, Any]:
        tid = self._text(args, "threadId")
        archived = args.get("archived", True) is not False
        if not self._supports_threads():
            raise CommandError("not_found", f"No chat thread {tid}")
        row = next(iter(self.store.read({"entity": "chat_thread", "id": tid})), None)
        if row is None:
            raise CommandError("not_found", f"No chat thread {tid}")
        self.store.apply({"entity": "chat_thread", "op": "update", "id": tid, "data": {"archived": archived}}, by="you")
        active_id = self.ensure_active_thread(row["agent"])
        self.publish_event("chat.thread", {"action": "archived", "agent": row["agent"], "threadId": tid, "activeThreadId": active_id})
        return {"ok": True, "threadId": tid, "archived": archived, "activeThreadId": active_id}

    def thread_messages(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        tid = args.get("threadId") or self.ensure_active_thread(agent)
        limit = max(1, min(200, int(args.get("limit") or 50)))
        msgs = [m for m in self.store.read({"entity": "message"}) if m.get("agent") == agent]
        if tid:
            # Older messages without thread_id belong to the oldest/default thread
            all_threads = [r for r in self.store.read({"entity": "chat_thread"}) if r.get("agent") == agent] if self._supports_threads() else []
            default_tid = all_threads[0]["id"] if all_threads else tid
            msgs = [m for m in msgs if m.get("thread_id") == tid or (not m.get("thread_id") and tid == default_tid)]
        return {"agent": agent, "threadId": tid, "messages": msgs[-limit:]}

    def clear(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        rows = [m for m in self.store.read({"entity": "message"}) if m.get("agent") == agent]
        for row in rows:
            self.store.apply({"entity": "message", "op": "delete", "id": row["id"]}, by="you")
        return {"ok": True, "agent": agent, "cleared": len(rows)}

    def new_with_context(self, args: dict[str, Any]) -> dict[str, Any]:
        """Archive the active chat thread first, then open a new conversation with a verifiable summary and pinned facts."""
        agent = self._text(args, "agent")
        pinned_raw = args.get("pinnedFacts")
        pinned_facts = [str(f).strip() for f in pinned_raw if isinstance(f, str) and f.strip()] if isinstance(pinned_raw, list) else []
        rows = [m for m in self.store.read({"entity": "message"}) if m.get("agent") == agent]
        now = datetime.now().astimezone()
        archive_id = f"arch_{now.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"

        # 1. Persist verifiable markdown archive under Memory/chats/
        archive_rel = f"Memory/chats/{now.strftime('%Y-%m-%d')}-{agent}-{archive_id[-6:]}.md"
        root = getattr(self.harness, "root", None)
        if root is not None:
            archive_path = root / archive_rel
            archive_path.parent.mkdir(parents=True, exist_ok=True)
            lines = [f"# Chat Archive · {agent} ({now.isoformat(timespec='minutes')})", ""]
            for row in rows:
                who = row.get("who", "main")
                stamp = row.get("t", "")
                text = str(row.get("text") or "").strip()
                live = row.get("card") if isinstance(row.get("card"), dict) and row["card"].get("kind") == "live_session" else None
                if isinstance(live, dict):
                    lines.append(f"## Live-Sitzung ({live.get('startedAt', stamp)}) — {live.get('summary', '')}")
                    for turn in live.get("turns") or []:
                        if turn.get("user"):
                            lines.append(f"- **You** ({turn.get('t', '')}): {turn['user']}")
                        if turn.get("assistant"):
                            lines.append(f"- **Tandem** ({turn.get('t', '')}): {turn['assistant']}")
                elif text:
                    lines.append(f"- **{who}** ({stamp}): {text}")
            archive_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        # 2. Extract summary + open tasks from previous messages & Prepared cards
        highlights: list[str] = []
        open_tasks: list[str] = []
        for row in rows[-8:]:
            raw_card = row.get("card") if isinstance(row.get("card"), dict) else None
            live = raw_card if raw_card and raw_card.get("kind") == "live_session" else None
            if isinstance(live, dict):
                if live.get("summary"):
                    highlights.append(str(live["summary"])[:160])
                for t in live.get("tasks") or []:
                    if str(t).strip() and str(t).strip() not in open_tasks:
                        open_tasks.append(str(t).strip())
            else:
                txt = str(row.get("text") or "").strip()
                if txt and not (raw_card and raw_card.get("kind") == "context_handoff"):
                    highlights.append(f"{row.get('who', 'main')}: {txt[:140]}")
                    if row.get("who") == "me" and any(k in txt.lower() for k in ("todo", "aufgabe", "offen", "erinnere", "bitte", "prüf", "send")):
                        if txt[:120] not in open_tasks:
                            open_tasks.append(txt[:120])
        for card in self.store.read({"entity": "card"}):
            if card.get("status") == "open":
                title = str(card.get("title") or card.get("subj") or "").strip()
                if title and title not in open_tasks:
                    open_tasks.append(f"Prepared: {title[:100]}")

        agent_row = next((a for a in self.store.read({"entity": "agent"}) if a.get("id") == agent), None)
        if agent_row and agent_row.get("context_file"):
            pinned_facts.append(f"Angeheftete Datei: {agent_row['context_file']}")

        summary = (
            f"Archiviert: {len(rows)} Einträge. " + (" | ".join(highlights[-3:]) if highlights else "Neuer Verlauf gestartet.")
        )[:400]

        # 3. Store archive metadata in settings for retrieval (full transcript lives in Memory/chats/)
        self.store.settings_set({
            f"chatArchive.{archive_id}": {
                "id": archive_id,
                "agent": agent,
                "createdAt": now.isoformat(timespec="seconds"),
                "path": archive_rel,
                "messageCount": len(rows),
                "summary": summary,
                "openTasks": open_tasks[:8],
                "pinnedFacts": pinned_facts[:8],
            },
        })

        # 4. Clear active messages (in current thread) and open a fresh persistent checkpoint thread
        for row in rows:
            self.store.apply({"entity": "message", "op": "delete", "id": row["id"]}, by="you")
        new_thread_id: str | None = None
        if self._supports_threads():
            created = self.thread_create({"agent": agent, "title": f"Chat · {now.strftime('%d.%m. %H:%M')}", "switch": True})
            new_thread_id = created["thread"]["id"]
        context_card = {
            "kind": "context_handoff",
            "archiveId": archive_id,
            "archivePath": archive_rel,
            "messageCount": len(rows),
            "summary": summary,
            "openTasks": open_tasks[:8],
            "pinnedFacts": pinned_facts[:8],
        }
        msg_id = "msg_" + uuid.uuid4().hex
        msg_data: dict[str, Any] = {
            "id": msg_id,
            "agent": agent,
            "who": agent,
            "t": now.strftime("%H:%M"),
            "text": "",
            "card": context_card,
        }
        if new_thread_id:
            msg_data["thread_id"] = new_thread_id
        self.store.apply({"entity": "message", "op": "insert", "data": msg_data}, by="agent")
        return {"ok": True, "agent": agent, "threadId": new_thread_id, "archiveId": archive_id, "archivePath": archive_rel, "archived": len(rows), "contextCard": context_card}

    def voice_state(self, args: dict[str, Any]) -> dict[str, Any]:
        state = str(args.get("state") or "").strip().lower()
        if state not in VOICE_STATES:
            raise CommandError("bad_args", f"state must be one of {sorted(VOICE_STATES)}")
        payload: dict[str, Any] = {"state": state}
        for key in ("via", "runId", "agent", "step", "text"):
            if args.get(key) is not None:
                payload[key] = args[key]
        self.publish_event("voice.state", payload)
        return payload

    async def start_lane(self, args: dict[str, Any]) -> dict[str, str]:
        return await self._start(source=None, target=self._text(args, "agent"),
                                 text=self._text(args, "note"), name=self._text(args, "name"))

    async def send(self, args: dict[str, Any]) -> dict[str, str]:
        agent = self._text(args, "agent")
        text = self._text(args, "text")
        via_raw = args.get("via")
        via = via_raw.strip().lower() if isinstance(via_raw, str) and via_raw.strip() else "workspace"
        thread_id = args.get("threadId")
        if not isinstance(thread_id, str) or not thread_id.strip():
            thread_id = self.ensure_active_thread(agent)
        return await self._start(source=agent, target=agent, text=text, via=via, thread_id=thread_id)

    async def mention(self, args: dict[str, Any]) -> dict[str, str]:
        source = self._text(args, "agent")
        target = self._text(args, "target")
        text = self._text(args, "text")
        if source == target:
            raise CommandError("bad_args", "A handoff target must be a different agent")
        return await self._start(source=source, target=target, text=text)

    def on_run_event(self, event: dict[str, Any]) -> None:
        """Project each Harness event once to Store and the Bridge event stream."""
        run_id = event.get("runId")
        if not isinstance(run_id, str):
            return
        row = next(iter(self.store.read({"entity": "run", "id": run_id})), None)
        if row is None:
            return

        kind, data = event.get("kind"), event.get("data") or {}
        published = event
        if not isinstance(data, dict):
            data = {}
        source = self._source_agents.get(run_id)
        via = self._run_via.get(run_id, "workspace")
        if source or via:
            published = {**event, **({"thread": source} if source else {}), "via": via}
        if kind == "step":
            self.store.apply({"entity": "run", "op": "update", "id": run_id, "data": {"status": "running", "pct": max(row["pct"], 20)}}, by="agent")
            self._record_step(run_id, data)
            if via in {"voice", "overlay"}:
                step_label = data.get("label") or data.get("name") or data.get("tool") or data.get("step") or ""
                self.publish_event("voice.state", {"state": "executing", "runId": run_id, "agent": row["agent"], "via": via, "step": str(step_label)})
        elif kind == "progress":
            text = data.get("text")
            update = {"status": "running", "pct": max(row["pct"], 50)}
            if isinstance(text, str) and text:
                update["note"] = text[:240]
            self.store.apply({"entity": "run", "op": "update", "id": run_id, "data": update}, by="agent")
        elif kind == "ask":
            self.store.apply({"entity": "run", "op": "update", "id": run_id, "data": {"status": "waiting", "pct": 80, "note": "Waiting for approval"}}, by="agent")
            if via in {"voice", "overlay"}:
                self.publish_event("voice.state", {"state": "idle", "runId": run_id, "agent": row["agent"], "via": via, "waitingApproval": True})
        elif kind == "result":
            status = data.get("status")
            terminal = "failed" if status == "failed" else "cancelled" if status == "cancelled" else "done"
            note = data.get("text") or data.get("error") or terminal.capitalize()
            self.store.apply({"entity": "run", "op": "update", "id": run_id, "data": {"status": terminal, "pct": 100, "note": str(note)[:240]}}, by="agent")
            reply_text = ""
            chat_tid = self._run_threads.pop(run_id, None)
            raw_steps = self._run_steps.pop(run_id, [])
            started_at = self._run_started.pop(run_id, None)
            elapsed_sec = max(1, round(time.monotonic() - started_at)) if started_at is not None else 0
            final_steps: list[dict[str, Any]] | None = None
            if raw_steps:
                final_steps = [
                    {
                        "label": s.get("label") or "Schritt",
                        "result": s.get("result") or "",
                        "status": "fail" if s.get("status") in {"fail", "failed", "error"} else "done",
                        **({"totalSeconds": elapsed_sec} if idx == len(raw_steps) - 1 and elapsed_sec else {}),
                    }
                    for idx, s in enumerate(raw_steps)
                ]
            if source:
                text = data.get("text") or (f"Run {terminal}: {data['error']}" if data.get("error") else "Run cancelled" if terminal == "cancelled" and not data.get("superseded") else "")
                pending_docs = list(self._pending_doc_cards)
                self._pending_doc_cards.clear()
                if isinstance(text, str) and text:
                    reply_text = text
                    first_doc = pending_docs.pop(0) if pending_docs else None
                    self._message(source, event.get("agent", row["agent"]), text, card=first_doc, steps=final_steps, thread_id=chat_tid)
                for extra_doc in pending_docs:
                    self._message(source, event.get("agent", row["agent"]), "", card=extra_doc, thread_id=chat_tid)
                self._source_agents.pop(run_id, None)
            self._run_via.pop(run_id, None)
            if via in {"voice", "overlay"}:
                if via == "voice" and terminal == "done" and reply_text:
                    self.publish_event("voice.state", {"state": "speaking", "runId": run_id, "agent": row["agent"], "via": via, "text": reply_text})
                else:
                    self.publish_event("voice.state", {"state": "idle", "runId": run_id, "agent": row["agent"], "via": via})
        self.publish_event("run", published)

    async def _start(self, *, source: str | None, target: str, text: str, name: str | None = None, via: str = "workspace", thread_id: str | None = None) -> dict[str, str]:
        if source and source != target:
            source_agent = next((agent for agent in workspace.load(self.harness.root).agents if agent["id"] == source and not agent.get("error")), None)
            if source_agent is None:
                raise CommandError("invalid_agent", f"Agent {source} is missing or invalid")
        # T30.1: persistent LangGraph checkpoint thread_id for same-agent chats (handoffs keep isolated run threads).
        cp_tid = thread_id if (thread_id and source == target) else None
        start_params = inspect.signature(self.harness.start).parameters
        if cp_tid and ("thread_id" in start_params or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in start_params.values())):
            run = await self.harness.start(target, text, thread_id=cp_tid)
        else:
            run = await self.harness.start(target, text)
        self._run_via[run.id] = via
        self._run_started[run.id] = time.monotonic()
        self._run_steps[run.id] = []
        if thread_id:
            self._run_threads[run.id] = thread_id
            if self._supports_threads():
                existing_thr = next(iter(self.store.read({"entity": "chat_thread", "id": thread_id})), None)
                if existing_thr is not None:
                    now_iso = datetime.now().astimezone().isoformat(timespec="seconds")
                    patch: dict[str, Any] = {"updated_at": now_iso}
                    if existing_thr.get("title") in {"Neuer Thread", "Haupt-Thread"} and len(text.strip()) >= 4:
                        patch["title"] = text.strip().splitlines()[0][:54]
                    self.store.apply({"entity": "chat_thread", "op": "update", "id": thread_id, "data": patch}, by="agent")
        if source:
            self._source_agents[run.id] = source
            self._message(source, "me", text, thread_id=thread_id)
        self.store.apply({
            "entity": "run", "op": "insert", "data": {
                "id": run.id,
                "name": name or text[:80],
                "agent": target,
                "status": "running",
                "pct": 0,
                "note": "Starting",
                "sandbox": str(run.agent.get("sandbox") or "workspace scoped"),
            },
        }, by="you")
        if source and source != target:
            self._message(source, target, "", card={"agent": target, "lane": run.id, "title": text, "go": "chat"}, thread_id=thread_id)
        if via in {"voice", "overlay"}:
            self.publish_event("voice.state", {"state": "thinking", "runId": run.id, "agent": target, "via": via})
        return {"runId": run.id, **({"threadId": thread_id} if thread_id else {})}

    def _record_step(self, run_id: str, data: dict[str, Any]) -> None:
        steps = self._run_steps.setdefault(run_id, [])
        tool = str(data.get("tool") or data.get("name") or data.get("step") or "").strip()
        raw_args = data.get("args") if isinstance(data.get("args"), dict) else None
        label = str(data.get("label") or "").strip() or (format_tool_label(tool, raw_args) if tool else "Arbeitet …")
        res = str(data.get("result") or data.get("summary") or data.get("detail") or "").strip()
        status = str(data.get("status") or "").strip().lower()
        is_fail = status in {"fail", "failed", "error"}
        is_done = status in {"done", "failed", "fail", "error"} or bool(res)
        if is_done:
            # Update matching running step in place so tool-start + tool-end become one clean step entry
            for existing in reversed(steps):
                if existing.get("status") == "run" and (existing.get("tool") == tool or existing.get("label") == label or not tool):
                    existing["status"] = "fail" if is_fail else "done"
                    if res:
                        existing["result"] = res
                    return
            steps.append({"tool": tool, "label": label, "result": res, "status": "fail" if is_fail else "done"})
        else:
            for existing in steps:
                if existing.get("status") == "run":
                    existing["status"] = "done"
            steps.append({"tool": tool, "label": label, "result": "", "status": "run"})

    def _message(self, agent: str, who: str, text: str, *, card: dict[str, Any] | None = None, steps: list[dict[str, Any]] | None = None, thread_id: str | None = None) -> None:
        now = datetime.now().astimezone()
        data: dict[str, Any] = {
            "id": "msg_" + uuid.uuid4().hex,
            "agent": agent,
            "who": who,
            "t": now.strftime("%H:%M"),
            "text": text,
        }
        if card is not None:
            data["card"] = card
        if steps:
            data["steps"] = steps
        if thread_id and self._supports_threads():
            data["thread_id"] = thread_id
        self.store.apply({"entity": "message", "op": "insert", "data": data}, by="agent" if who != "me" else "you")

    @staticmethod
    def _text(args: dict[str, Any], key: str) -> str:
        value = args.get(key)
        if not isinstance(value, str) or not value.strip():
            raise CommandError("bad_args", f"{key} must be a non-empty string")
        return value.strip()
