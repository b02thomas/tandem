"""Phase 2 M17 tests: Freefall Screen-Agent (SafetyGate, AXUIElement find, change-gated frames,
DeepAgent & Gemini Live tool registration)."""

from __future__ import annotations

from tandem_brain.screen import FreefallScreenEngine, SafetyGate
from tandem_brain.tools.registry import load_schemas


def test_safety_gate_blocks_risky_without_approval_and_supports_esc_twice():
    gate = SafetyGate()
    d = gate.assess(action="click", target_label="Send Email", mode="drive", approved=False)
    assert d.allowed is False
    assert d.requires_approval is True
    assert d.risk == "high"

    # Dry-run low-risk action previews without clicking
    dry = gate.assess(action="click", target_label="Search", mode="dry_run", approved=False)
    assert dry.allowed is True
    assert dry.dry_run is True

    # Secure password field is never read
    sec = gate.assess(action="read", target_label="Password", mode="drive", secure_field=True)
    assert sec.allowed is False

    # Esc×2 within 1 second aborts immediately
    assert gate.record_escape(now=10.0) is False
    assert gate.aborted is False
    assert gate.record_escape(now=10.4) is True
    assert gate.aborted is True
    blocked = gate.assess(action="click", target_label="Search", mode="drive", approved=True)
    assert blocked.allowed is False
    assert "Esc" in blocked.reason

    # Reset and pause on user input
    gate.reset()
    gate.pause_on_user_input()
    paused = gate.assess(action="click", target_label="Search", mode="drive", approved=True)
    assert paused.allowed is False
    assert paused.risk == "paused"


def test_freefall_engine_find_frame_and_background_act():
    calls: list[tuple[list[str], dict | None]] = []

    def fake_runner(args: list[str], env_extra: dict | None):
        calls.append((args, env_extra))
        if args[0] == "freefall-find":
            return {
                "ok": True,
                "window": {"app": "Safari", "title": "Inbox"},
                "matches": [
                    {"id": 1, "label": "Search", "role": "AXTextField", "secure": False, "score": 100},
                    {"id": 2, "label": "Password", "role": "AXSecureTextField", "secure": True, "value": "secret", "score": 40},
                ],
            }
        if args[0] == "freefall-frame":
            prev = args[4] if len(args) > 4 else ""
            if prev == "abcd1234":
                return {"ok": True, "changed": False, "hash": "abcd1234"}
            return {"ok": True, "changed": True, "hash": "abcd1234", "file": args[1]}
        if args[0] == "act":
            return {"ok": True, "done": ["clicked Search"]}
        return {"ok": False, "error": "unexpected"}

    engine = FreefallScreenEngine(runner=fake_runner)

    # 1. find masks secure field values
    found = engine.find("Search", target="app:Safari")
    assert found["ok"] is True
    assert len(found["matches"]) == 2
    assert "value" not in found["matches"][1]

    # 2. change-gated frame skips unchanged frame
    f1 = engine.frame(target="screen")
    assert f1["changed"] is True
    f2 = engine.frame(target="screen")
    assert f2["changed"] is False

    # 3. background mode passes BG=1 so cursor stays put
    res = engine.act(action="click", target="app:Safari", target_label="Search", control_id=1, mode="background")
    assert res["ok"] is True
    assert res["mode"] == "background"
    assert calls[-1][1] == {"BG": "1"}

    # 4. high-risk action in drive mode without approval is blocked
    blocked = engine.act(action="click", target="app:Safari", target_label="Delete all", mode="drive", approved=False)
    assert blocked["ok"] is False
    assert blocked["requires_approval"] is True


def test_freefall_tools_registered_in_brain_schemas():
    names = set(load_schemas().keys())
    assert {"screen.find", "screen.act", "screen.check", "screen.task"} <= names


def test_every_registered_tool_compiles_with_langchain_structured_tool():
    from langchain_core.tools import StructuredTool
    from tandem_brain.store import Store
    from tandem_brain.tools.registry import create_registry

    store = Store(":memory:")
    try:
        registry = create_registry(store)
        assert len(registry.functions) == 56
        for fn in registry.functions:
            tool = StructuredTool.from_function(fn)
            assert tool.name == fn.__name__
    finally:
        store.close()


def test_chat_clear_and_starter_automations():
    from tandem_brain.chat import Chat
    from tandem_brain.main import _ensure_starter_automations
    from tandem_brain.store import Store

    store = Store(":memory:")
    try:
        _ensure_starter_automations(store)
        autos = store.read({"entity": "automation"})
        assert len(autos) == 6
        assert any("Dreaming" in a["n"] for a in autos)
        # Idempotent
        _ensure_starter_automations(store)
        assert len(store.read({"entity": "automation"})) == 6

        store.apply({"entity": "message", "op": "insert", "data": {"id": "m1", "agent": "main", "who": "me", "t": "10:00", "text": "hi"}}, by="you")
        store.apply({"entity": "message", "op": "insert", "data": {"id": "m2", "agent": "other", "who": "me", "t": "10:01", "text": "keep"}}, by="you")
        chat = Chat(None, store, lambda *_a: None)
        res = chat.clear({"agent": "main"})
        assert res["cleared"] == 1
        remaining = store.read({"entity": "message"})
        assert [m["id"] for m in remaining] == ["m2"]
    finally:
        store.close()
