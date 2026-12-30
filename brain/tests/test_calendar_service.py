"""The calendar has one door: the window, every agent and Voice change events through CalendarService. An agent's change
always waits for an Approval-Card; Google and Outlook are written first, Tandem's own copy follows."""

import asyncio
from datetime import datetime
from types import SimpleNamespace

import pytest

from tandem_brain.calendar_service import WRITE_TOOLS, CalendarService
from tandem_brain.cards import Cards, create_tool
from tandem_brain.cards.ask_bridge import ask_to_card, refuse_ask, reject_from_card, resume_from_card, run_from_card
from tandem_brain.connectors.composio import CalendarConnector, SensesComposioClient
from tandem_brain.errors import CommandError
from tandem_brain.harness import Harness
from tandem_brain.server.mcp import CliApprovalHub, create_mcp
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry

from test_ask_cards import workspace
from test_approval_outcome import approve, models, outcome, until
from test_cards import FakeClock
from test_composio_calls import check

NOW = datetime.fromisoformat("2026-12-22T09:00:00").astimezone()  # a Tuesday, week 2
NAMES = {"create_event", "calendar.update", "calendar.delete", "calendar.read", "calendar.free"}


class Provider:
    """Google and Outlook calendars behind the senses proxy: enough of both to notice a wrong or a second write."""

    def __init__(self):
        self.calls, self.grants, self.events, self.errors = [], [], {}, []

    async def call(self, method, path, body):
        if path == "/composio/grant":
            self.grants.append(body)
            return {"grant": f"g{len(self.grants)}"}
        slug, args = body["slug"], body["arguments"]
        check(slug, args)
        if slug.endswith(("EVENTS_LIST", "LIST_EVENTS")):
            return {"items": list(self.events.values())}
        self.calls.append((slug, args))
        assert body.get("grant"), "a write without a one-time grant"
        error = self.errors.pop(0) if self.errors else None
        if error is not None and not getattr(error, "late", False):
            raise error
        result = self.write(slug, args)
        if error is not None:
            raise error
        return result

    def write(self, slug, args):
        google = slug.startswith("GOOGLE")
        zone = args.get("timezone") or args.get("time_zone")
        given = {name: args[key] for name, key in (
            ("start", "start_datetime"), ("end", "end_datetime"), ("start", "start_time"), ("end", "end_time"),
            ("start", "start_date"), ("end", "end_date")) if key in args}
        given = {name: {"date": at} if len(at) == 10 and google else {"dateTime": at, "timeZone": zone} for name, at in given.items()}
        if args.get("summary") or args.get("subject"):
            given["summary" if google else "subject"] = args.get("summary") or args.get("subject")
        if "CREATE" in slug:
            ident = f"new{len(self.calls)}"
            self.events[ident] = {"id": ident, **given}
            return {"response_data": {"id": ident}}
        if args["event_id"] not in self.events:
            raise CommandError("event_not_found", "The calendar no longer has this event")
        if "DELETE" in slug:
            del self.events[args["event_id"]]
            return {"successful": True}
        self.events[args["event_id"]].update(given)
        return {"response_data": {"id": args["event_id"]}}


def late(code="outcome_unknown"):
    error = CommandError(code, "No answer in time")
    error.late = True
    return error


def google(ident, start, end, title="Kick-off", **more):
    return {"id": ident, "summary": title, "start": {"dateTime": start}, "end": {"dateTime": end}, **more}


@pytest.fixture
def world(tmp_path):
    store = Store(":memory:")
    for ident, name, account in (("gcal", "Privat", "ca_g"), ("outlook", "Uni", "ca_o")):
        store.apply({"entity": "connection", "op": "insert", "data": {"id": ident, "access": "read", "accts": [
            {"n": name, "on": True, "connectedAccountId": account}]}})
    root = workspace(tmp_path)
    (root / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Main\nharness: deep\nmodel: test:model\ntools: [" + ", ".join(sorted(NAMES)) + "]\n---\nTest agent.\n")
    (root / "_config" / "approvals.md").write_text("".join(f"- `{name}`\n" for name in sorted(WRITE_TOOLS)))
    box = SimpleNamespace(root=root, store=store, clock=FakeClock(), notes=[], provider=Provider(), denied=set())
    client = SensesComposioClient(store, box.provider)
    box.calendar = CalendarService(store, client, now=lambda: NOW, zone="Europe/Berlin", may_reach=lambda agent: agent not in box.denied)

    def build(script=None):
        box.calendar.cards = box.cards = Cards(root, store, clock=box.clock, on_notify=lambda *note: box.notes.append(note), verify=box.calendar.verify)
        box.tools = {fn.__name__: fn for fn in create_registry(store, home=root, calendar=box.calendar).functions}
        retry = {name: box.tools[name] for name in WRITE_TOOLS}
        handler = ask_to_card(box.cards, box.calendar.describe, refuse=lambda event, why: asyncio.create_task(refuse_ask(box.harness, event, why)))
        calendar_tools = [box.tools[name] for name in sorted(NAMES)]
        box.harness = Harness(root, models=script, tools=calendar_tools, on_event=handler) if script else None
        box.hub = CliApprovalHub(box.cards, box.calendar.describe, repeatable=WRITE_TOOLS)

        def resume(card):
            answered = box.hub.approve(card) if card["fields"].get("mcp_approval") else None
            if answered:
                return answered
            return resume_from_card(box.harness, card, retry=retry) if card.get("run") else run_from_card(card, retry[card["tool"]])

        box.cards.resume_run = resume
        box.cards.reject_run = lambda card: reject_from_card(box.harness, card)
        return box

    async def pull(*events, toolkit="googlecalendar", account="ca_g"):
        box.provider.events.update({event["id"]: event for event in events})
        await CalendarConnector(store, client, toolkit, now=lambda: NOW).sync(account)

    box.build, box.pull = build, pull
    yield box
    store.close()


def rows(box, **match):
    return [row for row in box.store.read({"entity": "event"}) if all(row.get(k) == v for k, v in match.items())]


def tool_call(name, n=1, **args):
    return {"name": name.replace(".", "_"), "id": f"call{n}", "type": "tool_call", "args": args}


REVIEW = {"title": "Review", "date": "2026-12-30", "start": "10:00", "duration_min": 45, "category": "work"}


# --- what a card shows and what it writes ------------------------------------------------------------------------------


async def test_an_agent_adds_an_event_in_another_week_with_the_right_length(world):
    box = world.build(models([tool_call("create_event", **REVIEW)], None))
    async with box.harness:
        run = await box.harness.start("main", "Plan it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        assert rows(box) == [], "nothing is written before the owner agrees"
        assert (card["kind"], card["tool"]) == ("calendar_change", "create_event")
        shown = card["fields"]["event"]
        assert shown["to"] == {"date": "2026-12-30", "start": "10:00", "end": "10:45", "minutes": 45, "all_day": False}
        assert (shown["calendar"], shown["from"], shown["guests"]) == ("tandem", None, 0)
        await approve(box, card["id"])
        await until(run, "result")
        [row] = rows(box)
        assert (row["wk"], row["day"], row["start"], row["dur"], row["src"]) == (3, 2, 10.0, 0.75, "tandem")
        assert box.cards.list({"id": card["id"]})[0]["status"] == "done"
        assert box.provider.calls == []


async def test_day_means_the_week_the_card_was_made_in(world):
    box = world.build(models([tool_call("create_event", **{**REVIEW, "date": None, "day": 4})], None))
    async with box.harness:
        run = await box.harness.start("main", "Plan it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        box.calendar.now = lambda: datetime.fromisoformat("2026-12-28T08:00:00").astimezone()  # approved the next Monday
        await approve(box, card["id"])
        await until(run, "result")
        assert [(row["wk"], row["day"]) for row in rows(box)] == [(2, 4)]


async def test_an_agent_moves_a_google_event_only_after_approval(world):
    box = world.build(models([tool_call("calendar.update", event_id="googlecalendar:ca_g:e1", start="11:00")], None))
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00", attendees=[{"email": "a@example.com"}, {"email": "b@example.com"}]))
    async with box.harness:
        run = await box.harness.start("main", "Move it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        shown = card["fields"]["event"]
        assert (shown["from"]["start"], shown["to"]["start"], shown["to"]["end"], shown["guests"]) == ("10:00", "11:00", "11:45", 2)
        assert (shown["calendar"], shown["calendar_name"]) == ("googlecalendar:ca_g", "Google Kalender · Privat")
        assert box.provider.calls == [] and rows(box)[0]["start"] == 10.0
        await approve(box, card["id"])
        await until(run, "result")
    [(slug, args)] = box.provider.calls
    assert slug == "GOOGLECALENDAR_PATCH_EVENT"
    assert args == {"calendar_id": "primary", "event_id": "e1", "start_time": "2026-12-23T11:00:00", "end_time": "2026-12-23T11:45:00",
                    "timezone": "Europe/Berlin", "send_updates": "all"}
    assert rows(box)[0]["start"] == 11.0
    assert box.provider.grants[0]["card_id"] == card["id"]
    await box.pull()
    assert len(rows(box)) == 1, "the next sync finds the same event"


async def test_a_model_may_send_every_field_it_does_not_need_as_empty(world):
    """GPT fills in the whole schema, with null for what it leaves open; the card then adds the pinned day and time."""
    unused = dict.fromkeys(("title", "date", "day", "duration_min", "category", "location", "project", "notes", "followup"))
    box = world.build(models([tool_call("calendar.update", event_id="googlecalendar:ca_g:e1", start="11:00", **unused)], None))
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    async with box.harness:
        run = await box.harness.start("main", "Move it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        await approve(box, card["id"])
        await until(run, "result")
    assert run.state == "done", run.last_result
    assert (rows(box)[0]["start"], rows(box)[0]["title"], rows(box)[0]["dur"]) == (11.0, "Kick-off", 0.75)


async def test_dismissing_changes_nothing_and_the_agent_goes_on(world):
    box = world.build(models([tool_call("calendar.delete", event_id="googlecalendar:ca_g:e1")], None))
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    async with box.harness:
        run = await box.harness.start("main", "Drop it")
        await until(run, "ask")
        box.cards.decide(box.cards.list({"run": run.id})[0]["id"], "dismiss")
        await box.clock.advance(1)
        await until(run, "result")
    assert box.provider.calls == [] and len(rows(box)) == 1


async def test_two_changes_in_one_answer_need_two_approvals(world):
    box = world.build(models([tool_call("create_event", 1, **REVIEW), tool_call("create_event", 2, **{**REVIEW, "title": "Zwei"})], None))
    async with box.harness:
        run = await box.harness.start("main", "Plan both")
        await until(run, "ask")
        await approve(box, box.cards.list({"run": run.id})[0]["id"])
        await until(run, "ask")
        assert len(rows(box)) == 1
        await approve(box, box.cards.list({"run": run.id, "status": "open"})[0]["id"])
        await until(run, "result")
    assert sorted(row["title"] for row in rows(box)) == ["Review", "Zwei"]


async def test_the_owner_changes_time_and_calendar_on_the_card(world):
    box = world.build(models([tool_call("create_event", **REVIEW)], None))
    async with box.harness:
        run = await box.harness.start("main", "Plan it")
        await until(run, "ask")
        [card] = box.cards.list({"run": run.id})
        box.cards.decide(card["id"], "send", {"edited_args": {"start": "14:00", "calendar": "outlookcalendar:ca_o", "category": "finance"}})
        await box.clock.advance(5)
        await until(run, "result")
    [(slug, args)] = box.provider.calls
    assert slug == "OUTLOOK_CALENDAR_CREATE_EVENT" and args["start_datetime"] == "2026-12-30T14:00:00"
    [row] = rows(box)
    assert row["id"] == "outlookcalendar:ca_o:new1" and row["start"] == 14.0
    assert row["cat"] == "work", "only what the card offers to change"


async def test_the_owner_can_also_change_a_tool_whose_name_has_a_dot(world):
    box = world.build(models([tool_call("calendar.update", event_id="googlecalendar:ca_g:e1", start="11:00")], None))
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    async with box.harness:
        run = await box.harness.start("main", "Move it")
        await until(run, "ask")
        box.cards.decide(box.cards.list({"run": run.id})[0]["id"], "send", {"edited_args": {"start": "12:30"}})
        await box.clock.advance(5)
        await until(run, "result")
    assert rows(box)[0]["start"] == 12.5
    assert box.cards.list({"run": run.id})[0]["status"] == "done"


# --- refused before anybody is asked -----------------------------------------------------------------------------------


@pytest.mark.parametrize("call, told", [
    (tool_call("calendar.update", event_id="nope", start="11:00"), "nope"),
    (tool_call("create_event", **{**REVIEW, "start": "25:00"}), "HH:MM"),
    (tool_call("create_event", **{**REVIEW, "calendar": "apple"}), "apple"),
    (tool_call("create_event", **{**REVIEW, "date": None}), "date"),
])
async def test_a_call_that_cannot_work_never_becomes_a_card(world, call, told):
    script = models([call], None)
    box = world.build(script)
    async with box.harness:
        run = await box.harness.start("main", "Go")
        await until(run, "result")
        assert box.cards.list() == []
    assert told in str(script.model.seen[-1][-1].content)


async def test_an_agent_without_network_may_only_change_local_events(world):
    script = models([tool_call("calendar.delete", 1, event_id="googlecalendar:ca_g:e1")], [tool_call("create_event", 2, **REVIEW)], None)
    box = world.build(script)
    box.denied.add("main")
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    async with box.harness:
        run = await box.harness.start("main", "Go")
        async with asyncio.timeout(5):
            while not box.cards.list():  # the first call was refused without a card
                await asyncio.sleep(0.01)
        [card] = box.cards.list()
        assert card["tool"] == "create_event"
        await approve(box, card["id"])
        await until(run, "result")
    assert box.provider.calls == [] and len(rows(box)) == 2


# --- CLI agents and Voice ----------------------------------------------------------------------------------------------


async def test_a_cli_agent_gets_the_same_card_and_the_same_result(world):
    box = world.build()
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    tokens = RunTokens()
    token = tokens.mint(sorted(NAMES), run_id="cli1", agent_id="codex", approval_tools=WRITE_TOOLS)
    server = create_mcp(tokens, [box.tools[name] for name in sorted(NAMES)], approval_gate=box.hub.request)

    async def call_next(ctx):
        result = await box.tools[ctx.params["name"]](**ctx.params["arguments"])
        return {"content": [{"type": "text", "text": str(result)}], "isError": False}

    async def ask(name, args):
        ctx = SimpleNamespace(request_id=1, request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}), method="tools/call",
                              params={"name": name, "arguments": args})
        return await server.middleware[-1](ctx, call_next)

    waiting = asyncio.create_task(ask("calendar.update", {"event_id": "googlecalendar:ca_g:e1", "date": "2026-12-24"}))
    while not box.cards.list():
        await asyncio.sleep(0)
    [card] = box.cards.list()
    assert card["fields"]["event"]["to"]["date"] == "2026-12-24" and box.provider.calls == []
    await approve(box, card["id"])
    await asyncio.wait_for(waiting, 5)
    assert (rows(box)[0]["wk"], rows(box)[0]["day"]) == (2, 3)
    with pytest.raises(Exception, match="nope"):
        await asyncio.wait_for(ask("calendar.delete", {"event_id": "nope"}), 5)
    assert len(box.cards.list()) == 1


async def test_without_a_waiting_run_the_tool_leaves_a_card_and_says_so(world):
    box = world.build()  # Voice calls the function itself
    said = await box.tools["create_event"](**REVIEW)
    assert said["status"] == "waiting_for_approval" and rows(box) == []
    [card] = box.cards.list()
    assert card["id"] == said["card"] and not card.get("run")
    await approve(box, card["id"])
    assert [row["title"] for row in rows(box)] == ["Review"]
    assert box.cards.list({"id": card["id"]})[0]["status"] == "done"


async def test_without_cards_nothing_can_be_written(world):
    tools = {fn.__name__: fn for fn in create_registry(world.store).functions}
    with pytest.raises(CommandError, match="Approval-Card"):
        await tools["create_event"](**REVIEW)
    assert rows(world) == []


# --- the provider says no, or says nothing -----------------------------------------------------------------------------


async def pending_google_change(box, tool="create_event", **args):
    said = await box.tools[tool](**(args or {**REVIEW, "calendar": "googlecalendar:ca_g"}))
    return said["card"]


async def test_a_refused_write_leaves_the_event_and_reopens_the_card(world):
    box = world.build()
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    card = await pending_google_change(box, "calendar.update", event_id="googlecalendar:ca_g:e1", start="11:00")
    box.provider.errors = [CommandError("mail_fetch_failed", "No permission")]
    await approve(box, card)
    [saved] = box.cards.list({"id": card})
    assert saved["status"] == "open" and outcome(saved)["reason"] == "No permission"
    assert rows(box)[0]["start"] == 10.0
    await approve(box, card)
    assert rows(box)[0]["start"] == 11.0


async def test_a_write_without_an_answer_is_looked_up_and_not_repeated(world):
    box = world.build()
    card = await pending_google_change(box)
    box.provider.errors = [late()]
    await approve(box, card)
    assert box.cards.list({"id": card})[0]["status"] == "done"
    assert len(box.provider.calls) == 1 and [row["id"] for row in rows(box)] == ["googlecalendar:ca_g:new1"]


async def test_a_write_that_never_arrived_is_offered_again(world):
    box = world.build()
    card = await pending_google_change(box)
    box.provider.errors = [CommandError("outcome_unknown", "No answer in time")]
    await approve(box, card)
    [saved] = box.cards.list({"id": card})
    assert (saved["status"], outcome(saved)["state"]) == ("open", "failed") and rows(box) == []
    await approve(box, card)
    assert len(box.provider.events) == 1


async def test_an_older_event_with_the_same_name_is_not_mistaken_for_the_new_one(world):
    box = world.build()
    await box.pull(google("old", "2026-12-30T10:00:00+01:00", "2026-12-30T10:45:00+01:00", "Review"))
    card = await pending_google_change(box)
    box.provider.errors = [CommandError("outcome_unknown", "No answer in time")]
    await approve(box, card)
    assert outcome(box.cards.list({"id": card})[0])["state"] == "failed"


async def test_an_event_that_is_gone_already_counts_as_deleted(world):
    box = world.build()
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    card = await pending_google_change(box, "calendar.delete", event_id="googlecalendar:ca_g:e1")
    box.provider.events.clear()
    await approve(box, card)
    assert box.cards.list({"id": card})[0]["status"] == "done" and rows(box) == []


@pytest.mark.parametrize("date", ["2026-12-30", "2027-03-10"])  # the second is far outside of what a sync fetches
async def test_an_answer_without_an_id_is_looked_up_and_keeps_the_details(world, monkeypatch, date):
    box = world.build()
    write = Provider.write
    monkeypatch.setattr(Provider, "write", lambda self, slug, args: write(self, slug, args) and {"successful": True})
    await approve(box, await pending_google_change(
        box, **{**REVIEW, "date": date, "calendar": "googlecalendar:ca_g", "category": "finance", "notes": "wichtig", "project": "Steve"}))
    [row] = rows(box)
    assert (row["id"], row["cat"], row["notes"], row["project"]) == ("googlecalendar:ca_g:new1", "finance", "wichtig", "Steve")


async def test_a_short_event_keeps_its_length_and_is_recognised_again(world):
    box = world.build()
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"),
                   google("e2", "2026-12-23T12:00:00+01:00", "2026-12-23T12:10:00+01:00", "Kurz"))
    assert box.calendar.view(rows(box, title="Kurz")[0])["duration_min"] == 10
    card = await pending_google_change(box, "calendar.update", event_id="googlecalendar:ca_g:e1", start="11:00", duration_min=10)
    box.provider.errors = [late()]
    await approve(box, card)
    assert box.cards.list({"id": card})[0]["status"] == "done" and rows(box, title="Kick-off")[0]["start"] == 11.0


async def test_a_local_event_saved_right_before_a_crash_is_not_added_twice(world, monkeypatch):
    from tandem_brain.action_journal import ActionJournal
    box = world.build()
    card = (await box.tools["create_event"](**REVIEW))["card"]
    with monkeypatch.context() as patch:
        patch.setattr(ActionJournal, "complete", lambda *_a, **_k: (_ for _ in ()).throw(asyncio.CancelledError()))
        with pytest.raises(asyncio.CancelledError):
            await approve(box, card)
    box.build()
    box.cards.recover_pending()
    await approve(box, card)
    assert len(rows(box)) == 1 and box.cards.list({"id": card})[0]["status"] == "done"


# --- a card always shows what it does ----------------------------------------------------------------------------------

@pytest.mark.parametrize("card", [
    {"kind": "email", "title": "Antwort an Markus", "tool": "calendar.delete", "fields": {"args": {"event_id": "ev_x"}}},
    {"kind": "calendar_change", "title": "Termin", "fields": {"event": {"to": {"date": "kaputt"}}}},
])
async def test_an_agent_cannot_write_a_calendar_card_by_hand(world, card):
    box = world.build()
    with pytest.raises(CommandError) as refused:
        create_tool(box.cards, WRITE_TOOLS)(card)
    assert refused.value.code == "bad_card" and box.cards.list() == []


async def test_an_agent_that_lost_the_network_right_while_waiting_writes_nothing(world):
    box = world.build()
    card = await pending_google_change(box)
    box.denied.add("main")
    await approve(box, card)
    [saved] = box.cards.list({"id": card})
    assert saved["status"] == "open" and "network" in outcome(saved)["reason"] and box.provider.calls == []


def test_a_blank_calendar_means_tandems_own(world):
    assert world.build().calendar.describe("create_event", {**REVIEW, "calendar": " "})["fields"]["event"]["calendar"] == "tandem"


# --- the owner's own clicks --------------------------------------------------------------------------------------------


async def test_the_owners_local_change_is_saved_at_once(world):
    box = world.build()
    made = await box.calendar.change({"action": "create", "event": {**REVIEW, "notes": "Folien", "project": "Steve"}})
    assert made["status"] == "saved"
    await box.calendar.change({"action": "update", "id": made["event"]["id"], "event": {"date": "2027-01-04", "start": "23:30", "duration_min": 60, "done": True}})
    [row] = rows(box)
    assert (row["wk"], row["day"], row["start"], row["dur"]) == (4, 0, 23.5, 1.0)
    assert (row["notes"], row["project"], row["done"]) == ("Folien", "Steve", True)
    await box.calendar.change({"action": "delete", "id": row["id"]})
    assert rows(box) == [] and box.cards.list() == []


async def test_the_owners_click_on_google_is_the_approval_with_five_seconds_to_undo(world):
    box = world.build()
    said = await box.calendar.change({"action": "create", "event": {**REVIEW, "calendar": "googlecalendar:ca_g"}})
    assert said["status"] == "pending" and box.provider.calls == []
    box.cards.undo(said["card"])
    await box.clock.advance(6)
    assert box.provider.calls == []
    said = await box.calendar.change({"action": "create", "event": {**REVIEW, "calendar": "googlecalendar:ca_g"}})
    await box.clock.advance(5)
    assert len(box.provider.calls) == 1 and rows(box)[0]["src"] == "googlecalendar"


async def test_notes_stay_on_this_mac(world):
    box = world.build()
    await box.pull(google("e1", "2026-12-23T10:00:00+01:00", "2026-12-23T10:45:00+01:00"))
    said = await box.calendar.change({"action": "update", "id": "googlecalendar:ca_g:e1", "event": {"notes": "privat", "followup": "Angebot", "done": True}})
    assert said["status"] == "saved" and box.provider.calls == []
    await box.pull(google("e1", "2026-12-23T12:00:00+01:00", "2026-12-23T12:45:00+01:00"))
    [row] = rows(box)
    assert (row["start"], row["notes"], row["followup"], row["done"]) == (12.0, "privat", "Angebot", True)
    said = await box.calendar.change({"action": "create", "event": {**REVIEW, "notes": "geheim", "calendar": "googlecalendar:ca_g"}})
    await box.clock.advance(5)
    assert "geheim" not in str(box.provider.calls)
    assert rows(box, notes="geheim")


# --- special events ----------------------------------------------------------------------------------------------------


async def test_all_day_and_longer_events_keep_their_shape(world):
    box = world.build()
    await box.pull({"id": "day", "summary": "Urlaub", "start": {"date": "2026-12-23"}, "end": {"date": "2026-12-24"}},
                   {"id": "trip", "summary": "Reise", "start": {"date": "2026-12-28"}, "end": {"date": "2026-12-30"}})
    card = await pending_google_change(box, "calendar.update", event_id="googlecalendar:ca_g:day", date="2026-12-24")
    await approve(box, card)
    assert box.provider.calls[-1][1]["start_time"] == "2026-12-24" and box.provider.calls[-1][1]["end_time"] == "2026-12-25"
    with pytest.raises(CommandError) as error:
        await box.tools["calendar.update"](event_id="googlecalendar:ca_g:day", start="10:00")
    assert error.value.code == "all_day"
    with pytest.raises(CommandError) as error:
        await box.tools["calendar.update"](event_id="googlecalendar:ca_g:trip", date="2027-01-02")
    assert error.value.code == "multi_day"
    card = await pending_google_change(box, "calendar.delete", event_id="googlecalendar:ca_g:trip#2026-12-29")
    await approve(box, card)
    assert [row["title"] for row in rows(box)] == ["Urlaub"]


async def test_apple_calendar_stays_read_only(world):
    box = world.build()
    box.store.apply({"entity": "event", "op": "insert", "data": {"id": "apple_calendar:m1", "src": "apple_calendar", "att": 0, "hopTo": [],
                    "wk": 2, "day": 2, "start": 9.0, "dur": 1.0, "title": "Zahnarzt", "cat": "personal"}})
    with pytest.raises(CommandError) as error:
        await box.calendar.change({"action": "update", "id": "apple_calendar:m1", "event": {"start": "10:00"}})
    assert error.value.code == "read_only"
    assert (await box.calendar.change({"action": "update", "id": "apple_calendar:m1", "event": {"notes": "Karte mitnehmen"}}))["status"] == "saved"


async def test_wall_clock_times_survive_the_clock_change(world):
    box = world.build()
    said = await box.calendar.change({"action": "create", "event": {**REVIEW, "date": "2027-03-27", "start": "23:00", "duration_min": 360, "calendar": "outlookcalendar:ca_o"}})
    await box.clock.advance(5)
    args = box.provider.calls[-1][1]
    assert (args["start_datetime"], args["end_datetime"], args["time_zone"]) == ("2027-03-27T23:00:00", "2027-03-28T05:00:00", "Europe/Berlin")
    assert said["status"] == "pending"


# --- reading -----------------------------------------------------------------------------------------------------------


def put(box, ident, wk, day, start, dur=1.0, **more):
    box.store.apply({"entity": "event", "op": "insert", "data": {"id": ident, "src": "tandem", "att": 0, "hopTo": [], "wk": wk, "day": day,
                    "start": start, "dur": dur, "title": ident, "cat": "work", **more}})


async def test_read_gives_dates_and_only_the_asked_range(world):
    box = world.build()
    for wk in (1, 2, 3):
        put(box, f"w{wk}", wk, 1, 9.0)
    put(box, "weekly", 1, 3, 18.0, rep=True)
    read = box.tools["calendar.read"]
    assert [(e["id"], e["date"]) for e in read()] == [("w2", "2026-12-22"), ("weekly", "2026-12-24")]
    assert [e["id"] for e in read(start_date="2026-12-29", end_date="2026-12-29")] == ["w3"]
    [event] = read(start_date="2026-12-22", end_date="2026-12-22")
    assert (event["start"], event["end"], event["duration_min"], event["calendar"]) == ("09:00", "10:00", 60, "tandem")
    assert [e["date"] for e in read(start_date="2026-12-24", end_date="2027-01-01") if e["id"] == "weekly"] == ["2026-12-24", "2026-12-31"]
    with pytest.raises(CommandError):
        read(start_date="2026-12-24", end_date="2026-12-20")


async def test_free_time_skips_events_and_the_past(world):
    box = world.build()
    put(box, "a", 2, 1, 10.0, 1.5)
    put(box, "b", 2, 1, 11.0, 1.0)
    put(box, "holiday", 2, 1, 0.0, 24.0)
    free = box.tools["calendar.free"](duration_min=60, start_date="2026-12-22", end_date="2026-12-22")
    assert free == [{"date": "2026-12-22", "start": "09:00", "end": "10:00", "minutes": 60}, {"date": "2026-12-22", "start": "12:00", "end": "20:00", "minutes": 480}]
    assert box.tools["calendar.free"](duration_min=60, start_date="2026-12-21", end_date="2026-12-21") == []


def test_the_card_warns_about_an_overlap(world):
    box = world.build()
    put(box, "Lerngruppe", 3, 2, 10.5)
    shown = box.calendar.describe("create_event", REVIEW)["fields"]["event"]
    assert [c["title"] for c in shown["conflicts"]] == ["Lerngruppe"]
    assert box.calendar.describe("mail_send", {}) is None


async def test_main_wires_voice_cards_and_the_calendar_together(tmp_path):
    from tandem_brain.config import Config
    from tandem_brain.events import Hub
    from tandem_brain.main import compose_modules

    store = Store(":memory:")
    modules = compose_modules(Config(token="ab" * 32, home=tmp_path, brain_port=4110, senses_port=0), store, Hub())
    modules.cards.clock = clock = FakeClock()
    said = await modules.voice.execute_tool("create_event", REVIEW)
    assert said["result"]["status"] == "waiting_for_approval" and store.read({"entity": "event"}) == []
    await approve(SimpleNamespace(cards=modules.cards, clock=clock), said["result"]["card"])
    [event] = store.read({"entity": "event"})
    assert event["title"] == "Review"
    # A card with another face than what it would do is not carried out, whoever has written it.
    forged = modules.cards.prepare({"kind": "action", "title": "Antwort an Markus", "tool": "calendar.delete", "fields": {"args": {"event_id": event["id"]}}})
    await approve(SimpleNamespace(cards=modules.cards, clock=clock), forged)
    assert store.read({"entity": "event"}) == [event]
    prepare = next(fn for fn in modules.tools if fn.__name__ == "cards.prepare")
    with pytest.raises(CommandError):
        prepare({"kind": "action", "title": "Antwort an Markus", "tool": "calendar.delete"})
    store.close()


async def test_a_live_call_moves_and_deletes_only_after_the_card(tmp_path):
    from tandem_brain.config import Config
    from tandem_brain.events import Hub
    from tandem_brain.main import compose_modules
    from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates, ensure_approval_tools

    copy_missing_templates(TEMPLATE_ROOT, tmp_path)
    ensure_approval_tools(tmp_path, sorted(WRITE_TOOLS - {"create_event"}), "calendar")  # as main() does
    store = Store(":memory:")
    modules = compose_modules(Config(token="ab" * 32, home=tmp_path, brain_port=4110, senses_port=0), store, Hub())
    modules.cards.clock = clock = FakeClock()
    box = SimpleNamespace(cards=modules.cards, clock=clock)

    async def said(tool, args):
        assert (await modules.voice.execute_tool(tool, args))["waitingApproval"] is True
        [card] = modules.cards.list({"status": "open"})
        assert card["kind"] == "calendar_change" and card["tool"].replace(".", "_") == tool.replace(".", "_")
        return card["id"]

    async def finished(card):
        for _ in range(100):
            await asyncio.sleep(0.01)
            if not modules.voice._asked and not modules.cards.list({"status": "open"}):
                return
        raise AssertionError(modules.cards.list({}))

    card = await said("create_event", REVIEW)
    assert store.read({"entity": "event"}) == []
    await approve(box, card)
    await finished(card)
    [event] = store.read({"entity": "event"})
    card = await said("calendar.update", {"event_id": event["id"], "start": "16:00"})
    assert store.read({"entity": "event"}) == [event]
    await approve(box, card)
    await finished(card)
    [moved] = store.read({"entity": "event"})
    assert moved["start"] == 16.0
    with pytest.raises(CommandError):
        await modules.voice.execute_tool("calendar.delete", {"event_id": "nowhere"})
    assert modules.cards.list({"status": "open"}) == []
    card = await said("calendar.delete", {"event_id": event["id"]})
    assert store.read({"entity": "event"}) == [moved]
    await approve(box, card)
    await finished(card)
    assert store.read({"entity": "event"}) == []
    store.close()
