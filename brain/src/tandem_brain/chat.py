"""Chat commands and run-event projection for the Bridge (CONTRACTS §2, §5)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any
import uuid

from tandem_brain.errors import CommandError
from tandem_brain import workspace


class Chat:
    def __init__(self, harness: Any, store: Any, publish_event: Callable[[str, dict[str, Any]], None]):
        self.harness, self.store, self.publish_event = harness, store, publish_event
        self._source_agents: dict[str, str] = {}
        self._run_via: dict[str, str] = {}

    def commands(self) -> dict[str, Callable[[dict[str, Any]], Any]]:
        return {
            "chat.send": self.send,
            "chat.mention": self.mention,
            "chat.clear": self.clear,
            "chat.voice_state": self.voice_state,
            "runs.start": self.start_lane,
        }

    def clear(self, args: dict[str, Any]) -> dict[str, Any]:
        agent = self._text(args, "agent")
        rows = [m for m in self.store.read({"entity": "message"}) if m.get("agent") == agent]
        for row in rows:
            self.store.apply({"entity": "message", "op": "delete", "id": row["id"]}, by="you")
        return {"ok": True, "agent": agent, "cleared": len(rows)}

    def voice_state(self, args: dict[str, Any]) -> dict[str, Any]:
        state = str(args.get("state") or "").strip().lower()
        if state not in {"listening", "thinking", "executing", "speaking", "idle"}:
            raise CommandError("bad_args", "state must be listening, thinking, executing, speaking, or idle")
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
        return await self._start(source=agent, target=agent, text=text, via=via)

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
            if via in {"voice", "overlay"}:
                step_label = data.get("name") or data.get("tool") or data.get("step") or ""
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
            if source:
                text = data.get("text") or (f"Run {terminal}: {data['error']}" if data.get("error") else "Run cancelled" if terminal == "cancelled" else "")
                if isinstance(text, str) and text:
                    reply_text = text
                    self._message(source, event.get("agent", row["agent"]), text)
                self._source_agents.pop(run_id, None)
            self._run_via.pop(run_id, None)
            if via in {"voice", "overlay"}:
                if via == "voice" and terminal == "done" and reply_text:
                    self.publish_event("voice.state", {"state": "speaking", "runId": run_id, "agent": row["agent"], "via": via, "text": reply_text})
                else:
                    self.publish_event("voice.state", {"state": "idle", "runId": run_id, "agent": row["agent"], "via": via})
        self.publish_event("run", published)

    async def _start(self, *, source: str | None, target: str, text: str, name: str | None = None, via: str = "workspace") -> dict[str, str]:
        if source and source != target:
            source_agent = next((agent for agent in workspace.load(self.harness.root).agents if agent["id"] == source and not agent.get("error")), None)
            if source_agent is None:
                raise CommandError("invalid_agent", f"Agent {source} is missing or invalid")
        run = await self.harness.start(target, text)
        self._run_via[run.id] = via
        if source:
            self._source_agents[run.id] = source
            self._message(source, "me", text)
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
            self._message(source, target, "", card={"agent": target, "lane": run.id, "title": text, "go": "chat"})
        if via in {"voice", "overlay"}:
            self.publish_event("voice.state", {"state": "thinking", "runId": run.id, "agent": target, "via": via})
        return {"runId": run.id}

    def _message(self, agent: str, who: str, text: str, *, card: dict[str, Any] | None = None) -> None:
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
        self.store.apply({"entity": "message", "op": "insert", "data": data}, by="agent" if who != "me" else "you")

    @staticmethod
    def _text(args: dict[str, Any], key: str) -> str:
        value = args.get(key)
        if not isinstance(value, str) or not value.strip():
            raise CommandError("bad_args", f"{key} must be a non-empty string")
        return value.strip()
