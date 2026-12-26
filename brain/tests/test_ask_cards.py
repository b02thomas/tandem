"""An agent's approval interrupt becomes an Approval-Card; Send resumes the run, Dismiss rejects it.

Before this bridge an interrupt only parked the run as "waiting" — no card appeared in Ready although the overlay
already announced one. These tests drive a real Deep Agents run with a scripted model end to end.
"""

from pathlib import Path

import pytest

from tandem_brain.cards import Cards
from tandem_brain.cards.ask_bridge import ask_to_card, reject_from_card, resume_from_card
from tandem_brain.harness import Harness
from tandem_brain.store import Store
from tandem_brain.tools.mail import create_tools, describe_ask

from test_cards import FakeClock
from test_mail_tools import Client, Senses


def workspace(tmp_path: Path) -> Path:
    (tmp_path / "Data").mkdir()
    (tmp_path / "Harnesses" / "deep").mkdir(parents=True)
    (tmp_path / "Harnesses" / "deep" / "HARNESS.toml").write_text('name = "DeepAgents"\nadapter = "deepagents"\n')
    (tmp_path / "Agents" / "main").mkdir(parents=True)
    (tmp_path / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Main\nharness: deep\nmodel: test:model\ntools: [mail_send]\n---\nTest agent.\n")
    (tmp_path / "_config").mkdir()
    (tmp_path / "_config" / "approvals.md").write_text("- `mail_send`\n")
    return tmp_path


def scripted_models():
    from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
    from langchain_core.messages import AIMessage

    class ScriptedChat(FakeMessagesListChatModel):
        def bind_tools(self, tools, **kwargs):
            return self

    class Models:
        model = ScriptedChat(responses=[
            AIMessage(content="", tool_calls=[{"name": "mail_send", "id": "call1", "type": "tool_call", "args": {
                "account": "ca_o", "to": "me@example.com", "subject": "Tandem approval test 7Q2X", "body": "Hello"}}]),
            AIMessage(content="Done."),
        ])

        def chat_model(self, model_id):
            return self.model

    return Models()


@pytest.fixture
def env(tmp_path):
    root = workspace(tmp_path)
    store = Store(":memory:")
    store.apply({"entity": "connection", "op": "insert", "data": {"id": "outlook", "access": "read", "accts": [
        {"n": "Uni", "on": True, "connectedAccountId": "ca_o"}]}})
    yield root, store
    store.close()


async def start(root, store, senses):
    clock = FakeClock()
    holder = {}
    cards = Cards(root, store, resume_run=lambda card: resume_from_card(holder["h"], card),
                  reject_run=lambda card: reject_from_card(holder["h"], card), clock=clock)
    mail = create_tools(store, Client(senses))
    harness = Harness(root, models=scripted_models(), tools=mail,
                      on_event=ask_to_card(cards, lambda tool, args, _agent: describe_ask(store, tool, args)))
    holder["h"] = harness
    return harness, cards, clock


async def until_ask(run):
    async for event in run.events():
        if event["kind"] == "ask":
            return event
    raise AssertionError("run finished without asking for approval")


async def test_interrupt_creates_a_card_and_send_runs_the_tool_with_a_grant(env):
    root, store = env
    senses = Senses()
    harness, cards, clock = await start(root, store, senses)
    async with harness:
        run = await harness.start("main", "Send the test mail")
        await until_ask(run)
        [card] = cards.list({"run": run.id})
        assert card["status"] == "open" and card["tool"] == "mail_send"
        assert card["app"] == "outlook" and card["to"] == "me@example.com" and card["draft"] == "Hello"
        assert senses.calls == [], "nothing leaves before approval"

        cards.decide(card["id"], "send")
        await clock.advance(4)
        assert senses.calls == [], "still inside the undo window"
        await clock.advance(1)

        assert [c["slug"] for c in senses.calls] == ["OUTLOOK_SEND_EMAIL"]
        assert senses.grants == [{"slug": "OUTLOOK_SEND_EMAIL", "account": "ca_o", "card_id": card["id"]}]
        assert senses.calls[0]["arguments"] == {"to": "me@example.com", "subject": "Tandem approval test 7Q2X", "body": "Hello"}
        assert cards.list({"run": run.id})[0]["status"] == "done"


async def test_an_edited_draft_is_what_gets_sent(env):
    root, store = env
    senses = Senses()
    harness, cards, clock = await start(root, store, senses)
    async with harness:
        run = await harness.start("main", "Send the test mail")
        await until_ask(run)
        [card] = cards.list({"run": run.id})
        cards.decide(card["id"], "send", {"draft": "Hello, edited"})
        await clock.advance(5)
        assert senses.calls[0]["arguments"]["body"] == "Hello, edited"


async def test_dismiss_sends_nothing_and_releases_the_run(env):
    root, store = env
    senses = Senses()
    harness, cards, clock = await start(root, store, senses)
    async with harness:
        run = await harness.start("main", "Send the test mail")
        await until_ask(run)
        [card] = cards.list({"run": run.id})
        cards.decide(card["id"], "dismiss")
        await clock.advance(5)
        async for event in run.events():
            if event["kind"] == "result":
                break
        assert senses.calls == [] and senses.grants == []
        assert run.state == "done"
        assert cards.list({"run": run.id})[0]["status"] == "dismissed"


def test_a_repeated_ask_event_does_not_duplicate_the_card(tmp_path):
    store = Store(":memory:")
    cards = Cards(tmp_path, store, resume_run=lambda card: None, clock=FakeClock())
    handle = ask_to_card(cards, lambda *_call: None)
    event = {"runId": "r1", "agent": "main", "kind": "ask", "data": {"askId": "a1", "tool": "create_event", "args": {"title": "x"}, "question": "Approve?"}}
    handle(event)
    handle(event)
    [card] = cards.list({"run": "r1"})
    assert card["title"] == "Approve create_event" and card["fields"]["args"] == {"title": "x"}
    store.close()


def test_spawn_agent_card_description_and_mode_edit_decision():
    from tandem_brain.cards.ask_bridge import _decision
    from tandem_brain.tools.agents_tools import describe_spawn_ask

    desc = describe_spawn_ask("agent.spawn", {
        "name": "Code Scout",
        "harness_id": "codex",
        "project": "demo-app",
        "network": True,
        "terminal": True,
        "worktree": False,
    })
    assert desc is not None
    assert desc["kind"] == "spawn_agent"
    assert desc["fields"]["name"] == "Code Scout"
    assert desc["fields"]["worktree"] is False

    card = {
        "kind": "spawn_agent",
        "tool": "agent.spawn",
        "fields": {
            **desc["fields"],
            "args": {"name": "Code Scout", "harness_id": "codex", "network": True, "terminal": True, "worktree": False},
            "worktree": True,
        },
    }
    decision = _decision(card)
    assert decision["type"] == "edit"
    assert decision["edited_action"]["name"] == "agent.spawn"
    assert decision["edited_action"]["args"]["worktree"] is True
