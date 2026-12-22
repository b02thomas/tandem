"""Tests for Phase 2 M11: Voice <-> Brain protocol (CONTRACTS §12) and shared main chat."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from starlette.testclient import TestClient

from tandem_brain.cards import Cards, create_tool as cards_tool
from tandem_brain.chat import Chat
from tandem_brain.config import Config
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
            assert client.post("/voice/state", headers=headers, json={"state": "listening", "via": "voice"}).status_code == 200
            r = client.post("/voice/chat", headers=headers, json={"agent": "main", "text": "Was steht morgen an?", "via": "voice"})
            assert r.status_code == 200
            assert r.json()["text"] == "Morgen 18:30 ist frei."
            assert client.post("/voice/state", headers=headers, json={"state": "idle", "via": "voice"}).status_code == 200

            states = [data["state"] for ev, data in published if ev == "voice.state"]
            assert states == ["listening", "thinking", "executing", "speaking", "idle"]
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
