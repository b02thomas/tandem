"""M43: screen actions report every step live, wait for the owner's own click, and stop at once."""

from __future__ import annotations

import asyncio
import json
import stat
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import pytest

from tandem_brain.config import Config
from tandem_brain.events import Hub
from tandem_brain import main as main_mod
from tandem_brain.main import compose_modules
from tandem_brain.screen.announce import announced
from tandem_brain.screen.engine import FreefallScreenEngine
from tandem_brain.store import Store
from tandem_brain.tools import registry as reg_mod

SECRET = "Lieber Markus, streng geheim"

FAKE_HELPER = f"""#!{sys.executable}
import json, os, sys, time
log = open(os.environ["FAKE_LOG"], "a")
if sys.argv[1] == "freefall-find":
    print(json.dumps({{"ok": True, "matches": json.loads(os.environ.get("FAKE_MATCHES", "[]"))}})); sys.exit()
step = json.loads(sys.argv[2])["steps"][0]
log.write(json.dumps(step) + "\\n"); log.flush()
say = lambda d: (sys.stderr.write("@" + json.dumps(d) + "\\n"), sys.stderr.flush())
say({{"ev": "start", "steps": 1}})
say({{"ev": "step", "i": 0, "do": step["do"], "label": step.get("text", ""), "text": step.get("text", ""), "bounds": [10, 20, 30, 40]}})
time.sleep(float(os.environ.get("FAKE_SLEEP", "0")))
if os.environ.get("FAKE_ERROR"):
    print(json.dumps({{"ok": False, "error": os.environ["FAKE_ERROR"], "done": []}})); sys.exit()
print(json.dumps({{"ok": True, "done": ["did it"]}}))
"""


@pytest.fixture
def helper(tmp_path: Path, monkeypatch):
    path = tmp_path / "fake-hands"
    path.write_text(FAKE_HELPER, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    log = tmp_path / "acted.log"
    log.touch()
    monkeypatch.setenv("TANDEM_HANDS_BIN", str(path))
    monkeypatch.setenv("FAKE_LOG", str(log))
    return lambda: [json.loads(line) for line in log.read_text().splitlines()]


@pytest.fixture
def engine(monkeypatch):
    """A fresh shared engine, as the registry and main use it."""
    fresh = FreefallScreenEngine()
    monkeypatch.setattr(reg_mod, "_SCREEN_ENGINE", fresh)
    return fresh


@pytest.fixture
def brain(tmp_path: Path, engine):
    store = Store(tmp_path / "tandem.db")
    hub = Hub()
    config = Config(token="ab" * 32, home=tmp_path, brain_port=4119, senses_port=0)
    modules = compose_modules(config, store, hub, senses=None)
    modules.hub, modules.fns = hub, {getattr(fn, "__name__", ""): fn for fn in modules.tools}
    yield modules
    store.close()


def _listen(engine: FreefallScreenEngine) -> list[dict]:
    events: list[dict] = []
    engine.on_step = events.append
    return events


def test_each_step_is_reported_with_its_spot_and_never_what_is_typed(helper, engine):
    events = _listen(engine)
    result = engine.run_task(goal="Mail", target="app:Mail", mode="background", steps=[
        {"action": "click", "target_label": "Neue E-Mail"},
        {"action": "fill", "field": "Betreff", "text": SECRET},
        {"action": "type", "text": SECRET},
        {"action": "press", "text": SECRET},
    ])
    assert result["ok"] is True, result
    assert [(e["step"], e["total"], e["phase"]) for e in events] == [(n, 4, phase) for n in (1, 2, 3, 4) for phase in ("start", "move", "done")]
    assert [e["bounds"] for e in events if e["phase"] == "move"] == [[10, 20, 30, 40]] * 4
    assert [e["label"] for e in events if e["phase"] == "start"] == ["Neue E-Mail", "Betreff", "", ""]
    assert SECRET not in json.dumps(events, ensure_ascii=False)
    assert helper()[1] == {"do": "fill", "field": "Betreff", "text": SECRET}


def test_a_dry_run_reports_no_step(helper, engine):
    events = _listen(engine)
    assert engine.act(action="click", target_label="Suchen", mode="dry_run")["dry_run"] is True
    assert events == [] and helper() == []


def test_a_missing_permission_is_named_and_the_helpers_words_stay_here(helper, engine, monkeypatch):
    monkeypatch.setenv("FAKE_ERROR", f"Tandem needs Accessibility permission. {SECRET}")
    events = _listen(engine)
    assert engine.act(action="click", target_label="Suchen", mode="background")["ok"] is False
    assert (events[-1]["phase"], events[-1]["ok"], events[-1]["error"]) == ("error", False, "accessibility")
    assert SECRET not in json.dumps(events, ensure_ascii=False)


def test_abort_ends_the_running_helper_and_every_later_step(helper, engine, monkeypatch):
    monkeypatch.setenv("FAKE_SLEEP", "15")
    events = _listen(engine)
    began = time.monotonic()
    threading.Timer(0.6, engine.abort).start()
    result = engine.run_task(goal="x", mode="background", steps=[{"action": "click", "target_label": "A"}, {"action": "click", "target_label": "B"}])
    assert time.monotonic() - began < 5
    assert result["ok"] is False
    assert [step["text"] for step in helper()] == ["A"]
    assert events[-1]["phase"] == "abort"
    assert "error" not in [e["phase"] for e in events]
    assert engine.act(action="click", target_label="C", mode="background")["blocked"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("tool,args", [
    ("screen.act", {"action": "click", "target_label": "Senden", "mode": "background", "approved": True}),
    ("screen.task", {"goal": "Senden", "mode": "background", "approved": True, "steps": [{"action": "click", "target_label": "Senden", "approved": True}]}),
])
async def test_the_model_cannot_approve_its_own_step(helper, brain, tool, args):
    await asyncio.to_thread(brain.fns[tool], **args)
    assert helper() == []
    assert len(brain.cards.list("open")) == 1


@pytest.mark.asyncio
async def test_the_owners_click_runs_exactly_that_step_and_the_rest_once(helper, brain, engine):
    events: list[tuple[str, dict]] = []
    engine.on_step = events.append
    await asyncio.to_thread(brain.fns["screen.task"], goal="Mail an Markus", target="app:Mail", mode="background", steps=[
        {"action": "click", "target_label": "Neu"}, {"action": "click", "target_label": "Senden"}, {"action": "press", "key": "cmd+w"},
    ])
    assert [step["do"] for step in helper()] == ["click_text"]
    ask = events[-1]
    assert (ask["phase"], ask["step"], ask["total"], ask["label"]) == ("ask", 2, 3, "Senden")
    [card] = brain.cards.list("open")
    assert ask["cardId"] == card["id"]

    brain.cards.bind_loop()
    pending = brain.cards.decide(card["id"], "send")
    await brain.cards._finish_send(card["id"], pending["pending_token"])
    await brain.cards._finish_send(card["id"], pending["pending_token"])
    assert helper()[1:] == [{"do": "click_text", "text": "Senden", "confirmed": True}, {"do": "key", "key": "cmd+w"}]
    assert brain.cards.list({"id": card["id"]})[0]["status"] == "done"
    assert events[-1]["phase"] == "end"


@pytest.mark.asyncio
async def test_a_dismissed_card_does_nothing(helper, brain):
    await asyncio.to_thread(brain.fns["screen.act"], action="click", target_label="Löschen", mode="background")
    [card] = brain.cards.list("open")
    brain.cards.decide(card["id"], "dismiss")
    await asyncio.sleep(0.05)
    assert helper() == []


@pytest.mark.asyncio
async def test_an_abort_during_the_undo_time_sends_nothing(helper, brain, engine):
    await asyncio.to_thread(brain.fns["screen.act"], action="click", target_label="Senden", mode="background")
    [card] = brain.cards.list("open")
    brain.cards.bind_loop()
    pending = brain.cards.decide(card["id"], "send")
    engine.abort()
    await brain.cards._finish_send(card["id"], pending["pending_token"])
    assert helper() == []


@pytest.mark.asyncio
async def test_a_step_that_moved_since_the_question_is_not_clicked(helper, brain, monkeypatch):
    """Control ids are positions in a list: by the time of the click another button can sit there."""
    await asyncio.to_thread(brain.fns["screen.act"], action="click", target_label="Senden", control_id=7, mode="background")
    [card] = brain.cards.list("open")
    brain.cards.bind_loop()
    pending = brain.cards.decide(card["id"], "send")
    monkeypatch.setenv("FAKE_MATCHES", json.dumps([{"id": 7, "label": "Verwerfen"}]))
    await brain.cards._finish_send(card["id"], pending["pending_token"])
    assert helper() == []


@pytest.mark.asyncio
async def test_when_the_helper_wants_a_yes_the_owner_is_asked(helper, brain, monkeypatch):
    """A click by id carries no label here; the helper reads it and refuses a risky one."""
    monkeypatch.setenv("FAKE_ERROR", 'Stopped before clicking "Konto löschen": it could delete, pay, send or sign out, and the user hasn\'t said yes to that.')
    result = await asyncio.to_thread(brain.fns["screen.act"], action="click", control_id=3, mode="background")
    assert result["requires_approval"] is True
    [card] = brain.cards.list("open")
    assert card["fields"]["step"]["target_label"] == "Konto löschen"


@pytest.mark.asyncio
async def test_steps_reach_a_listener_while_the_helper_still_works(helper, brain, monkeypatch):
    monkeypatch.setenv("FAKE_SLEEP", "1.5")
    stream = brain.hub.stream()
    first = asyncio.ensure_future(anext(stream))
    await asyncio.sleep(0)
    work = asyncio.ensure_future(brain.voice.execute_tool("screen.act", {"action": "click", "target_label": "Suchen", "mode": "background"}))
    seen = []
    try:
        async with asyncio.timeout(1.2):
            frame = await first
            while not (frame["event"] == "screen.step" and frame["data"]["phase"] == "move"):
                seen.append(frame)
                frame = await anext(stream)
        assert not work.done()
        assert frame["data"]["bounds"] == [10, 20, 30, 40]
        assert (await work)["ok"] is True
    finally:
        await stream.aclose()


def test_an_abort_lasts_until_the_owner_speaks_and_takes_back_a_yes(helper, brain, engine):
    brain.cards.clock = type("Clock", (), {"now": staticmethod(datetime.now), "call_later": staticmethod(lambda *_a: None)})()
    engine.act(action="click", target_label="Senden", mode="background")
    [card] = brain.cards.list("open")
    said: list[dict] = []
    decide = main_mod._after_abort(lambda args: brain.cards.decide(args["id"], args["decision"]))
    decide({"id": card["id"], "decision": "send"})

    main_mod._screen_control("abort")
    assert brain.cards.list({"id": card["id"]})[0]["status"] == "open"
    brain.voice.record_turn(user="", assistant="Ich habe angehalten.")
    decide({"id": card["id"], "decision": "dismiss"})
    assert engine.gate.aborted is True

    main_mod._after_abort(said.append)({"agent": "main", "text": "weiter"})
    assert engine.gate.aborted is False and len(said) == 1
    main_mod._screen_control("abort")
    brain.voice.record_turn(user="mach weiter", assistant="")
    assert engine.gate.aborted is False
    assert helper() == []


@pytest.mark.asyncio
async def test_browser_click_ignores_model_approved_and_runs_after_owner_yes(brain):
    stream = brain.hub.stream()
    next_frame = asyncio.ensure_future(anext(stream))
    await asyncio.sleep(0)
    try:
        res = await asyncio.to_thread(brain.fns["browser.click"], text="Buy Now & Pay", approved=True)
        assert res["ok"] is False and res["blocked"] is True
        [card] = brain.cards.list("open")
        assert card["tool"] == "browser.click" and not next_frame.done()

        brain.cards.bind_loop()
        pending = brain.cards.decide(card["id"], "send")
        await brain.cards._finish_send(card["id"], pending["pending_token"])
        async with asyncio.timeout(1.0):
            frame = await next_frame
        assert frame == {"event": "browser.dom", "data": {"ok": True, "action": "click", "text": "Buy Now & Pay", "selector": ""}}
        assert brain.cards.list({"id": card["id"]})[0]["status"] == "done"
    finally:
        next_frame.cancel()
        await stream.aclose()


@pytest.mark.asyncio
async def test_only_start_question_and_end_are_spoken():
    said: list[tuple[str, str, dict]] = []

    class Senses:
        async def call(self, *args):
            said.append(args)

    steps = [
        {"step": 1, "phase": "start", "action": "click", "label": "Neu"}, {"step": 1, "phase": "move"}, {"step": 1, "phase": "done"},
        {"step": 2, "phase": "start", "action": "type", "label": ""}, {"step": 2, "phase": "done"},
        {"step": 3, "phase": "ask", "action": "click", "label": "Senden"}, {"step": 3, "phase": "end"},
    ]

    async def source():
        for data in steps:
            yield {"event": "screen.step", "data": data}
        yield {"event": "run", "data": {"phase": "start", "step": 1}}

    frames = [frame async for frame in announced(source, Senses())()]
    await asyncio.sleep(0)
    assert len(frames) == 8
    assert said == [("POST", "/voice/announce", {"text": text}) for text in ("Ich mache das kurz.", "Soll ich auf Senden klicken?", "Fertig.")]
