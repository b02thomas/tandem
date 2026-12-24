"""Tests for Phase 2 M11: Voice <-> Brain protocol (CONTRACTS §12) and shared main chat."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest
from starlette.testclient import TestClient

from tandem_brain.approval import ApprovedCall, CallFailed, claim
from tandem_brain.cards import Cards, create_tool as cards_tool
from tandem_brain.chat import Chat
from tandem_brain.config import Config
from tandem_brain.errors import CommandError
from tandem_brain.events import Hub
from tandem_brain.harness import Harness
from tandem_brain.memory import Memory, create_tools as memory_tools
from tandem_brain.server.app import create_app
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry
from tandem_brain.voice import VoiceBridge
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates


class _FakeModels:
    def chat_model(self, _model_id: str | None = None):
        return object()


class _FakeAdapter:
    def __init__(self, events: list[dict[str, Any]]):
        self._events = events

    async def events(self, task: str, run_id: str, resume=None):
        for ev in self._events:
            yield ev


def _setup_app(tmp_path: Path, adapter_events: list[dict[str, Any]] | None = None):
    home = tmp_path / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    (home / "config" / "owner.md").write_text("# Owner\n\nName: Benedikt\n", encoding="utf-8")
    (home / "config" / "voice.md").write_text("# Voice\n\nSprich knapp und klar auf Deutsch.\n", encoding="utf-8")
    (home / "Data").mkdir(parents=True, exist_ok=True)
    store = Store(home / "Data" / "tandem.db")
    hub = Hub()
    published: list[tuple[str, dict[str, Any]]] = []

    def publish(event: str, data: dict[str, Any]) -> None:
        published.append((event, data))
        hub.publish(event, data)

    store.subscribe(lambda e: publish("changed", e))
    cards = Cards(home, store)
    memory = Memory(home, store)
    registry = create_registry(store)
    functions = (*registry.functions, cards_tool(cards), *memory_tools(memory))

    events = adapter_events or [
        {"kind": "step", "data": {"name": "calendar.read"}},
        {"kind": "progress", "data": {"text": "Prüfe deinen Kalender…"}},
        {"kind": "result", "data": {"status": "done", "text": "Morgen 18:30 ist frei."}},
    ]

    def factory(**_kwargs):
        return _FakeAdapter(events)

    harness = Harness(home, models=_FakeModels(), tools=functions, default_model="openai:gpt-5.4", adapter_factories={"deepagents": factory})
    chat = Chat(harness, store, publish)
    harness.on_event = chat.on_run_event
    voice = VoiceBridge(
        home,
        store=store,
        chat=chat,
        harness=harness,
        memory=memory,
        tool_schemas=registry.listing(),
        tool_functions=functions,
        publish_event=publish,
    )
    config = Config(home=home, brain_port=0, senses_port=None, token="m11-secret")
    app = create_app(
        config,
        commands=chat.commands(),
        events=hub.stream,
        publish_event=publish,
        tool_functions=functions,
        harness=harness,
        memory=memory,
        voice=voice,
    )
    return app, store, home, published, {"Authorization": "Bearer m11-secret"}


def test_voice_context_returns_tandem_workspace_prompt_and_tools(tmp_path: Path):
    app, store, _home, _published, headers = _setup_app(tmp_path)
    try:
        with TestClient(app) as client:
            r = client.get("/voice/context?page=inbox", headers=headers)
            assert r.status_code == 200
            body = r.json()
            assert "Tandem workspace" in body["system"]
            assert "Sprich knapp und klar auf Deutsch." in body["system"]
            assert "Memory" in body["system"]
            assert "Active workspace page: inbox" in body["system"]
            assert body["profile"]["name"] == "Benedikt"
            names = {t["name"] for t in body["tools"]}
            assert "tandem_delegate" in names
            assert "cards_prepare" in names
            assert "memory_note" in names
    finally:
        store.close()


def test_voice_tool_prepares_approval_card_and_delegates_to_main(tmp_path: Path):
    import time
    app, store, _home, _published, headers = _setup_app(tmp_path)
    try:
        with TestClient(app) as client:
            time.sleep(0.25)
            # 1. Approval-Card tool via POST /voice/tool
            r1 = client.post(
                "/voice/tool",
                headers=headers,
                json={"name": "cards_prepare", "args": {"card": {"title": "Mail an Verein senden", "kind": "email", "to": "vorstand@verein.de"}}},
            )
            assert r1.status_code == 200
            assert r1.json()["ok"] is True
            cards = store.read({"entity": "card"})
            assert any(c["title"] == "Mail an Verein senden" and c["status"] == "open" for c in cards)

            # 2. tandem.delegate runs main agent and returns final answer
            r2 = client.post(
                "/voice/tool",
                headers=headers,
                json={"name": "tandem_delegate", "args": {"task": "Ist morgen 18:30 frei?"}},
            )
            assert r2.status_code == 200
            data = r2.json()
            assert data["ok"] is True
            assert data["status"] == "done"
            assert "18:30" in data["output"]
            msgs = store.read({"entity": "message"})
            assert any(m["who"] == "me" and "18:30" in m["text"] for m in msgs)
            assert any(m["who"] == "main" and "Morgen 18:30 ist frei." in m["text"] for m in msgs)
    finally:
        store.close()


def test_voice_turn_persists_to_main_chat_and_memory_buffer(tmp_path: Path):
    app, store, home, _published, headers = _setup_app(tmp_path)
    try:
        with TestClient(app) as client:
            r = client.post(
                "/voice/turn",
                headers=headers,
                json={"user": "Erinnere mich an das Vereinsprotokoll.", "assistant": "Alles klar, ich merke es mir.", "via": "gemini-live"},
            )
            assert r.status_code == 200
            body = r.json()
            assert body["ok"] is True
            assert len(body["messages"]) == 2
            msgs = store.read({"entity": "message"})
            assert any(m["who"] == "me" and "Vereinsprotokoll" in m["text"] for m in msgs)
            assert any(m["who"] == "main" and "ich merke es mir" in m["text"] for m in msgs)
            buffer_text = (home / "Memory" / "buffer.md").read_text(encoding="utf-8")
            assert "Vereinsprotokoll" in buffer_text
    finally:
        store.close()


def test_parakeet_voice_chat_emits_unified_voice_states(tmp_path: Path):
    import time
    app, store, _home, published, headers = _setup_app(tmp_path)
    try:
        with TestClient(app) as client:
            time.sleep(0.25)
            assert client.post("/voice/state", headers=headers, json={"state": "connecting", "via": "voice", "step": "silent"}).status_code == 200
            assert client.post("/voice/state", headers=headers, json={"state": "listening", "via": "voice"}).status_code == 200
            r = client.post("/voice/chat", headers=headers, json={"agent": "main", "text": "Was steht morgen an?", "via": "voice"})
            assert r.status_code == 200
            assert r.json()["text"] == "Morgen 18:30 ist frei."
            assert client.post("/voice/state", headers=headers, json={"state": "idle", "via": "voice"}).status_code == 200

            states = [data["state"] for ev, data in published if ev == "voice.state"]
            assert next(data for ev, data in published if ev == "voice.state")["step"] == "silent"
            assert states == ["connecting", "listening", "thinking", "executing", "speaking", "idle"]
    finally:
        store.close()


def test_overlay_chat_send_via_bridge_shares_main_history(tmp_path: Path):
    import time
    app, store, _home, _published, _headers = _setup_app(tmp_path)
    try:
        with TestClient(app) as client:
            time.sleep(0.25)
            with client.websocket_connect("/bridge") as ws:
                ws.send_json({"token": "m11-secret"})
                ws.send_json({"id": 1, "cmd": "chat.send", "args": {"agent": "main", "text": "Hallo aus dem Overlay", "via": "overlay"}})
                got_reply = False
                seen_result = False
                for _ in range(25):
                    frame = ws.receive_json()
                    if frame.get("id") == 1:
                        assert frame["ok"] is True
                        got_reply = True
                    if frame.get("event") == "run" and frame.get("data", {}).get("kind") == "result":
                        assert frame["data"]["via"] == "overlay"
                        seen_result = True
                        break
                assert got_reply and seen_result
            msgs = store.read({"entity": "message"})
            assert any(m["who"] == "me" and m["text"] == "Hallo aus dem Overlay" for m in msgs)
            assert any(m["who"] == "main" and m["text"] == "Morgen 18:30 ist frei." for m in msgs)
    finally:
        store.close()


class _Gate:
    """Stands in for the Approval-Card hub: records what was asked, answers when the test says so."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, Any]]] = []
        self.answer: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()

    async def request(self, _run_id: str, _agent_id: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        self.asked.append((tool, args))
        return await self.answer


def _live_bridge(tmp_path: Path, gate: Any = None, tools: tuple[Any, ...] = ()):
    home = tmp_path / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    (home / "Data").mkdir(parents=True, exist_ok=True)
    store = Store(home / "Data" / "tandem.db")
    registry = create_registry(store)
    published: list[tuple[str, dict[str, Any]]] = []
    voice = VoiceBridge(
        home, store=store, chat=None, harness=None, tool_schemas=registry.listing(),
        tool_functions=(*registry.functions, *tools), publish_event=lambda event, data: published.append((event, data)),
        approval_gate=gate.request if gate else None,
    )
    return voice, store, published


async def _others_done() -> None:
    await asyncio.wait_for(asyncio.gather(*(asyncio.all_tasks() - {asyncio.current_task()})), 2)


EVENT = {"title": "Zahnarzt", "day": 2, "start": "10:00", "duration_min": 60, "category": "personal"}


def test_live_call_waits_for_the_owner_before_a_tool_on_the_approval_list_runs(tmp_path: Path):
    async def scenario() -> None:
        gate = _Gate()
        voice, store, published = _live_bridge(tmp_path, gate)
        before = len(store.read({"entity": "event"}))
        try:
            reply = await asyncio.wait_for(voice.execute_tool("create_event", EVENT), 2)  # the call goes on meanwhile
            assert reply["waitingApproval"] is True
            assert gate.asked == [("create_event", EVENT)]
            assert len(store.read({"entity": "event"})) == before

            gate.answer.set_result(_approved({"id": "c1", "tool": "create_event", "fields": {"args": EVENT}}))
            await _others_done()
            assert len(store.read({"entity": "event"})) == before + 1
            assert any(event == "notify" and data["kind"] == "ok" for event, data in published)
        finally:
            store.close()

    asyncio.run(scenario())


def _approved(card: dict[str, Any]) -> dict[str, Any]:
    """What CliApprovalHub answers when the owner approved this card."""
    return {"approved": True, "card": card, "call": ApprovedCall(card, repeatable=True)}


@pytest.mark.parametrize("problem", [None, CommandError("not_found", "The draft is gone"), {"error": "The draft is gone"}])
def test_live_call_hands_the_approval_to_the_tool_and_its_outcome_to_the_card(tmp_path: Path, problem: Any):
    ran: list[dict[str, Any]] = []

    async def create_event(**args: Any) -> Any:
        with claim("create_event"):  # writes only with the approval of this very call
            ran.append(args)
            if isinstance(problem, Exception):
                raise problem
            return problem or "added"

    async def scenario() -> None:
        gate = _Gate()
        voice, store, published = _live_bridge(tmp_path, gate)
        voice._tools["create_event"] = create_event
        try:
            await voice.execute_tool("create_event", EVENT)
            edited = {**EVENT, "start": "11:00"}  # the owner changed the time on the card
            verdict = _approved({"id": "c1", "tool": "create_event", "fields": {"args": edited}})
            gate.answer.set_result(verdict)
            await _others_done()
            assert ran == [edited]
            if problem is None:
                assert await asyncio.wait_for(verdict["call"].wait(), 1) == "added"
            else:
                with pytest.raises(CallFailed, match="The draft is gone") as failed:
                    await asyncio.wait_for(verdict["call"].wait(), 1)
                assert failed.value.state == "failed"
            told = [data["kind"] for event, data in published if event == "notify"]
            assert told == (["ok"] if problem is None else []), "a failure is told by its card"
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_says_why_when_no_card_was_made(tmp_path: Path):
    async def scenario() -> None:
        gate = _Gate()
        gate.answer.set_result({"approved": False, "reason": "There is no event e9"})
        voice, store, _published = _live_bridge(tmp_path, gate)
        try:
            with pytest.raises(CommandError, match="There is no event e9"):
                await voice.execute_tool("create_event", EVENT)
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_does_nothing_when_the_owner_says_no(tmp_path: Path):
    async def scenario() -> None:
        gate = _Gate()
        voice, store, _published = _live_bridge(tmp_path, gate)
        before = len(store.read({"entity": "event"}))
        try:
            await voice.execute_tool("create_event", EVENT)
            gate.answer.set_result({"approved": False})
            await _others_done()
            assert len(store.read({"entity": "event"})) == before
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_refuses_an_approval_tool_when_nobody_can_be_asked(tmp_path: Path):
    async def scenario() -> None:
        voice, store, _published = _live_bridge(tmp_path)
        before = len(store.read({"entity": "event"}))
        try:
            with pytest.raises(CommandError) as refused:
                await voice.execute_tool("create_event", EVENT)
            assert refused.value.code == "approval_required"
            assert len(store.read({"entity": "event"})) == before
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_cannot_run_a_tool_it_was_never_offered(tmp_path: Path):
    ran: list[bool] = []

    def shell_run() -> str:
        ran.append(True)
        return "done"

    async def scenario() -> None:
        voice, store, _published = _live_bridge(tmp_path, tools=(shell_run,))
        try:
            with pytest.raises(CommandError) as refused:
                await voice.execute_tool("shell_run")
            assert refused.value.code == "unknown_tool"
            assert ran == []
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_never_asks_about_a_call_that_cannot_run(tmp_path: Path):
    async def scenario() -> None:
        gate = _Gate()
        voice, store, _published = _live_bridge(tmp_path, gate)
        try:
            with pytest.raises(CommandError) as refused:
                await voice.execute_tool("create_event", {"title": "Zahnarzt"})
            assert refused.value.code == "bad_args"
            assert gate.asked == []
        finally:
            store.close()

    asyncio.run(scenario())


def test_live_call_reports_an_approved_tool_that_did_nothing_as_not_done(tmp_path: Path):
    async def scenario() -> None:
        gate = _Gate()
        voice, store, published = _live_bridge(tmp_path, gate)
        try:
            await voice.execute_tool("connect_app", {"app_id": "slack"})
            verdict = _approved({"id": "c1", "tool": "connect_app", "fields": {"args": {"app_id": "slack"}}})
            gate.answer.set_result(verdict)
            await _others_done()
            with pytest.raises(CallFailed, match="not connected"):  # so its card opens again with this reason
                await asyncio.wait_for(verdict["call"].wait(), 1)
            assert not [data for event, data in published if event == "notify"]
        finally:
            store.close()

    asyncio.run(scenario())
