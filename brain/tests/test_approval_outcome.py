"""An Approval-Card shows what became of its own tool call: done only when that call worked, open again with the reason
when it failed, and "unclear" when nobody can say. The same for Tandem's own agents and for CLI agents over /mcp."""

import asyncio
from types import SimpleNamespace

import pytest

from tandem_brain.cards import Cards
from tandem_brain.cards.ask_bridge import ask_to_card, reject_from_card, resume_from_card
from tandem_brain.errors import CommandError
from tandem_brain.harness import Harness
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.server.mcp import CliApprovalHub, create_mcp
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.store import Store
from tandem_brain.tools.mail import WRITE_TOOLS, create_tools, describe_ask

from test_ask_cards import workspace
from test_cards import FakeClock
from test_mail_tools import Client, Senses


def send(n, **more):
    return {"name": "mail_send", "id": f"call{n}", "type": "tool_call",
            "args": {"account": "ca_o", "to": "me@example.com", "subject": f"Mail {n}", "body": "Hello", **more}}


class FlakySenses(Senses):
    """Fails the next executes with the given errors, then works. A 'late' one is carried out and then fails."""

    def __init__(self, *errors):
        super().__init__()
        self.errors = list(errors)
        self.gate = None

    async def call(self, method, path, body):
        if path != "/composio/execute":
            return await super().call(method, path, body)
        if self.gate:
            await self.gate.wait()
        error = self.errors.pop(0) if self.errors else None
        if error is None or getattr(error, "late", False):
            result = await super().call(method, path, body)
            if error is None:
                return result
        raise error


def models(*turns):
    from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
    from langchain_core.messages import AIMessage

    class Scripted(FakeMessagesListChatModel):
        seen: list = []

        def bind_tools(self, tools, **kwargs):
            return self

        def _generate(self, messages, *args, **kwargs):
            self.seen.append(messages)
            return super()._generate(messages, *args, **kwargs)

    model = Scripted(responses=[AIMessage(content="", tool_calls=list(t)) if t else AIMessage(content="Done.") for t in turns])
    return SimpleNamespace(chat_model=lambda _id: model, model=model)


@pytest.fixture
def world(tmp_path):
    store = Store(":memory:")
    store.apply({"entity": "connection", "op": "insert", "data": {"id": "outlook", "access": "read", "accts": [
        {"n": "Uni", "on": True, "connectedAccountId": "ca_o"}]}})
    box = SimpleNamespace(root=workspace(tmp_path), store=store, clock=FakeClock(), notes=[])

    def build(senses, script=None):
        box.senses = senses
        box.cards = Cards(box.root, store, clock=box.clock, on_notify=lambda *note: box.notes.append(note))
        mail = create_tools(store, Client(senses))
        box.tools = {fn.__name__: fn for fn in mail}
        retry = {name: box.tools[name] for name in WRITE_TOOLS}
        describe = lambda tool, args: describe_ask(store, tool, args)  # noqa: E731
        box.harness = Harness(box.root, models=script, tools=mail, on_event=ask_to_card(box.cards, describe)) if script else None
        box.hub = CliApprovalHub(box.cards, describe, repeatable=WRITE_TOOLS)

        def resume(card):
            answered = box.hub.approve(card) if card["fields"].get("mcp_approval") else None
            return answered or resume_from_card(box.harness, card, retry=retry)

        box.cards.resume_run = resume
        box.cards.reject_run = lambda card: reject_from_card(box.harness, card)
        return box

    box.build = build
    yield box
    store.close()


def subjects(senses):
    return [c["arguments"]["subject"] for c in senses.calls]


def outcome(card):
    return (card.get("fields") or {}).get("outcome") or {}


async def until(run, kind):
    async for event in run.events():
        if event["kind"] == kind:
            return event
    raise AssertionError(f"the run ended without {kind}")


async def approve(box, card_id, seconds=5):
    box.cards.decide(card_id, "send")
    await asyncio.wait_for(box.clock.advance(seconds), 10)


# --- Tandem's own agents ---------------------------------------------------------------------------------------------


async def test_two_approvals_in_one_answer_each_finish_with_their_own_call(world):
    box = world.build(Senses(), models([send(1), send(2)], None))
    async with box.harness:
        run = await box.harness.start("main", "Send both")
        await until(run, "ask")
        [first] = box.cards.list({"run": run.id})
        await approve(box, first["id"])
        assert box.cards.list({"id": first["id"]})[0]["status"] == "done", "its mail is out, whatever the run does next"
        await until(run, "ask")
        [second] = box.cards.list({"run": run.id, "status": "open"})
        assert len(box.senses.calls) == 1
        await approve(box, second["id"])
        await until(run, "result")
        assert {c["status"] for c in box.cards.list({"run": run.id})} == {"done"}
        assert sorted(subjects(box.senses)) == ["Mail 1", "Mail 2"]
        assert [g["card_id"] for g in box.senses.grants] == [first["id"], second["id"]]


async def test_a_failed_call_reopens_the_card_with_the_reason_and_can_be_tried_again(world):
    box = world.build(FlakySenses(CommandError("mail_fetch_failed", "Mailbox is full")), models([send(1)], None))
    async with box.harness:
        run = await box.harness.start("main", "Send it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        await approve(box, card["id"])
        await until(run, "result")
        [card] = box.cards.list({"run": run.id})
        assert card["status"] == "open"
        assert outcome(card) == {"state": "failed", "reason": "Mailbox is full", "code": "mail_fetch_failed"}
        assert [note[0] for note in box.notes] == ["card", "notify"], "the open window learns it too"
        assert box.store.read({"entity": "card", "id": card["id"]})[0]["fields"]["outcome"]["state"] == "failed"
        assert box.senses.calls == []

        await approve(box, card["id"])  # the agent has moved on; the owner's click is enough
        [card] = box.cards.list({"run": run.id})
        assert card["status"] == "done" and not outcome(card)
        assert box.notes[-1] == ("card", {"id": card["id"], "status": "done"})
        assert subjects(box.senses) == ["Mail 1"]


async def test_the_agent_is_told_not_to_repeat_a_failed_approved_call(world):
    script = models([send(1)], None)
    box = world.build(FlakySenses(CommandError("mail_fetch_failed", "Mailbox is full")), script)
    async with box.harness:
        run = await box.harness.start("main", "Send it")
        await until(run, "ask")
        await approve(box, box.cards.list({"run": run.id})[0]["id"])
        await until(run, "result")
    told = str(script.model.seen[-1][-1].content)
    assert "Mailbox is full" in told and "Approval-Card" in told


async def test_an_unknown_outcome_is_never_repeated_by_itself(world):
    late = CommandError("outcome_unknown", "No answer in time")
    late.late = True
    box = world.build(FlakySenses(late), models([send(1)], None))
    async with box.harness:
        run = await box.harness.start("main", "Send it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        await approve(box, card["id"])
        await until(run, "result")
        [card] = box.cards.list({"run": run.id})
        assert (card["status"], outcome(card)["state"]) == ("open", "unclear")
        assert len(box.senses.calls) == 1
        done = box.cards.decide(card["id"], "done")  # the owner looked it up
        assert done["status"] == "done"
        await box.clock.advance(10)
        assert len(box.senses.calls) == 1


async def test_a_look_at_the_provider_settles_an_unknown_outcome(world):
    unknown = CommandError("outcome_unknown", "No answer in time")
    box = world.build(FlakySenses(unknown, unknown), models([send(1)], None))
    asked = []

    async def verify(card):
        asked.append(card["id"])
        return "done" if len(asked) == 1 else "not_done"

    box.cards.verify = verify
    async with box.harness:
        run = await box.harness.start("main", "Send it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        await approve(box, card["id"])
        await until(run, "result")
        assert box.cards.list({"id": card["id"]})[0]["status"] == "done"
        assert asked == [card["id"]]


async def test_only_unclear_cards_can_be_marked_as_done_by_hand(world):
    box = world.build(Senses(), models(None))
    card_id = box.cards.prepare({"kind": "action", "title": "x", "tool": "mail_send"})
    with pytest.raises(CommandError):
        box.cards.decide(card_id, "done")


async def test_an_old_card_never_answers_the_question_of_another_one(world):
    """The first call failed and its card is open again while the run already asks about the second."""
    box = world.build(FlakySenses(CommandError("mail_fetch_failed", "Mailbox is full")), models([send(1), send(2)], None))
    async with box.harness:
        run = await box.harness.start("main", "Send both")
        await until(run, "ask")
        [first] = box.cards.list({"run": run.id})
        await approve(box, first["id"])
        await until(run, "ask")
        await approve(box, first["id"])
        assert subjects(box.senses) == [first["fields"]["args"]["subject"]]
        assert run.state == "waiting"
        [second] = box.cards.list({"run": run.id, "status": "open"})
        assert second["id"] != first["id"]


async def test_a_tool_that_cannot_be_repeated_ends_as_failed_not_as_done(world):
    def create_automation(title: str) -> str:
        """Create an automation."""
        raise CommandError("bad_rule", "No such trigger")

    (world.root / "_config" / "approvals.md").write_text("- `create_automation`\n")
    agent = world.root / "Agents" / "main" / "AGENT.md"
    agent.write_text(agent.read_text().replace("[mail_send]", "[create_automation]"))
    box = world.build(Senses(), models([{"name": "create_automation", "id": "c1", "type": "tool_call", "args": {"title": "x"}}], None))
    box.harness.tools = (create_automation,)
    async with box.harness:
        run = await box.harness.start("main", "Automate")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        await approve(box, card["id"])
        await until(run, "result")
        [card] = box.cards.list({"run": run.id})
        assert card["status"] == "failed" and "No such trigger" in outcome(card)["reason"]
        assert box.notes and "No such trigger" in box.notes[-1][1]["body"]


async def test_stopping_a_run_in_the_middle_of_its_call_leaves_the_outcome_unclear(world):
    senses = FlakySenses()
    senses.gate = asyncio.Event()
    box = world.build(senses, models([send(1)], None))
    async with box.harness:
        run = await box.harness.start("main", "Send it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        box.cards.decide(card["id"], "send")
        sending = asyncio.create_task(box.clock.advance(5))
        await asyncio.sleep(0.1)
        await run.cancel()
        await asyncio.wait_for(sending, 5)
        [card] = box.cards.list({"run": run.id})
        assert (card["status"], outcome(card)["state"]) == ("open", "unclear")


# --- CLI agents over /mcp --------------------------------------------------------------------------------------------


def cli(box, *tools):
    """The real /mcp middleware with the real tools behind it; the error shape is the MCP server's own."""
    names = [fn.__name__ for fn in tools] or ["mail_send"]
    tokens = RunTokens()
    token = tokens.mint(names, run_id="run_cli", agent_id="codex", approval_tools=names)
    server = create_mcp(tokens, tools or [box.tools["mail_send"]], approval_gate=box.hub.request)
    fns = {fn.__name__: fn for fn in tools} or box.tools

    async def call_next(ctx):
        try:
            text = await fns[ctx.params["name"]](**ctx.params["arguments"])
            return {"content": [{"type": "text", "text": text}], "isError": False}
        except Exception as error:
            return {"content": [{"type": "text", "text": f"Error executing tool: {error}"}], "isError": True}

    def start(args, name=names[0]):
        ctx = SimpleNamespace(request_id=1, method="tools/call", params={"name": name, "arguments": dict(args)},
                              request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}))
        return asyncio.create_task(server.middleware[-1](ctx, call_next))

    return start


async def test_an_approved_cli_call_really_runs_and_then_the_card_is_done(world):
    box = world.build(Senses())
    pending = cli(box)(send(1)["args"])
    await asyncio.sleep(0.05)
    [card] = box.cards.list("open")
    assert box.senses.calls == []
    await approve(box, card["id"])
    assert (await pending)["isError"] is False
    assert subjects(box.senses) == ["Mail 1"]
    assert box.senses.grants[0]["card_id"] == card["id"]
    assert box.cards.list({"id": card["id"]})[0]["status"] == "done"


async def test_the_owners_edit_reaches_a_cli_agents_call(world):
    box = world.build(Senses())
    pending = cli(box)(send(1)["args"])
    await asyncio.sleep(0.05)
    [card] = box.cards.list("open")
    box.cards.decide(card["id"], "send", {"draft": "Edited"})
    await asyncio.wait_for(box.clock.advance(5), 10)
    await pending
    assert box.senses.calls[0]["arguments"]["body"] == "Edited"


async def test_a_failed_cli_call_reopens_its_card(world):
    box = world.build(FlakySenses(CommandError("mail_fetch_failed", "Mailbox is full")))
    pending = cli(box)(send(1)["args"])
    await asyncio.sleep(0.05)
    [card] = box.cards.list("open")
    await approve(box, card["id"])
    assert (await pending)["isError"] is True
    [card] = box.cards.list("open")
    assert "Mailbox is full" in outcome(card)["reason"]
    await approve(box, card["id"])
    assert subjects(box.senses) == ["Mail 1"]


async def test_two_cli_calls_of_the_same_tool_use_their_own_card(world):
    box = world.build(Senses())
    start = cli(box)
    calls = [start(send(n)["args"]) for n in (1, 2)]
    await asyncio.sleep(0.05)
    by_subject = {c["fields"]["args"]["subject"]: c["id"] for c in box.cards.list("open")}
    for subject in ("Mail 2", "Mail 1"):
        await approve(box, by_subject[subject])
    await asyncio.gather(*calls)
    assert subjects(box.senses) == ["Mail 2", "Mail 1"]
    assert [g["card_id"] for g in box.senses.grants] == [by_subject["Mail 2"], by_subject["Mail 1"]]


async def test_a_cli_agent_that_gave_up_waiting_does_not_leave_the_card_hanging(world):
    box = world.build(Senses())
    pending = cli(box)(send(1)["args"])
    await asyncio.sleep(0.05)
    [card] = box.cards.list("open")
    pending.cancel()
    await asyncio.gather(pending, return_exceptions=True)
    await approve(box, card["id"])  # still what the owner wants
    assert subjects(box.senses) == ["Mail 1"]
    assert box.cards.list({"id": card["id"]})[0]["status"] == "done"


async def test_a_mail_tool_without_its_own_approval_borrows_none(world):
    """Another call of the same run and tool is approved right now; this one was not."""
    box = world.build(Senses())
    card_id = box.cards.prepare({"kind": "email", "title": "x", "tool": "mail_send", "run": "run_cli"})
    box.cards.decide(card_id, "send")
    token = CURRENT_RUN.set("run_cli")
    try:
        with pytest.raises(CommandError, match="Approval-Card"):
            await box.tools["mail_send"](**send(1)["args"])
    finally:
        CURRENT_RUN.reset(token)
    assert box.senses.calls == []


# --- cards without a run ---------------------------------------------------------------------------------------------


async def test_a_restart_during_sending_leaves_an_unclear_card_the_owner_can_settle(world):
    from tandem_brain.action_journal import ActionJournal

    box = world.build(Senses())
    sent = []
    box.cards.resume_run = lambda card: sent.append(card["id"]) or "ok"
    ids = [box.cards.prepare({"kind": "email", "title": f"x{n}", "tool": "mail_send"}) for n in (1, 2)]
    for card_id in ids:
        box.cards.decide(card_id, "send")
        ActionJournal(box.root).begin(f"card:{card_id}", tool="mail_send")
    box.clock.pending.clear()
    box.cards.recover_pending()
    assert {outcome(c)["state"] for c in box.cards.list("open")} == {"unclear"}
    assert box.cards.decide(ids[0], "done")["status"] == "done"
    await approve(box, ids[1])  # looked it up: it did not go out
    assert sent == [ids[1]]
    assert box.cards.list({"id": ids[1]})[0]["status"] == "done"
