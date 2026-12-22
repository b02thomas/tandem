"""Mail and calendar follow the provider: read, archived and deleted mail comes back, a long pause leaves no gap, and
connected calendars are fetched on their own. A failed or doubtful listing never deletes anything."""

import asyncio
from datetime import date, datetime, timedelta, timezone
import time

import pytest

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.connectors.composio import CalendarConnector, Gmail, MailMonitor, Outlook, connector_commands
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc)
KINDS = [(Gmail, "gmail"), (Outlook, "outlook")]


@pytest.fixture
def store(tmp_path):
    db = Store(tmp_path / "test.db")
    yield db
    db.close()


@pytest.fixture
def berlin(monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Berlin")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


class Mailbox:
    """One provider inbox, newest first, served in pages like Gmail and Outlook do."""

    def __init__(self):
        self.mails = []
        self.calls = []
        self.fail_on = {}  # call number of one kind -> exception
        self.labels = True

    def add(self, n, *, thread=None, unread=True, at=None):
        self.mails.insert(0, {"id": f"m{n}", "thread": thread or f"t{n}", "unread": unread,
                              "at": at or NOW + timedelta(minutes=n)})

    def drop(self, thread):
        self.mails = [m for m in self.mails if m["thread"] != thread]

    def read(self, thread):
        for m in self.mails:
            if m["thread"] == thread:
                m["unread"] = False

    def _page(self, kind, page, size):
        self.calls.append((kind, page))
        error = self.fail_on.pop((kind, sum(k == kind for k, _ in self.calls)), None)
        if error:
            raise error
        start = int(page or 0)
        token = str(start + size) if start + size < len(self.mails) else None
        return self.mails[start:start + size], token

    async def inbox(self, _account, page):
        return self._gmail(*self._page("full", page, 12))

    async def gmail_listing(self, _account, page):
        return self._gmail(*self._page("light", page, 50))

    async def outlook_inbox(self, _account, page):
        return self._outlook(*self._page("full", page, 15))

    async def outlook_listing(self, _account, page):
        return self._outlook(*self._page("light", page, 50))

    def _gmail(self, mails, token):
        return {"nextPageToken": token, "messages": [{
            "messageId": m["id"], "threadId": m["thread"], "subject": m["id"], "sender": "a@b.de",
            "messageTimestamp": m["at"].isoformat().replace("+00:00", "Z"),
            **({"labelIds": ["INBOX", *(["UNREAD"] if m["unread"] else [])]} if self.labels else {})} for m in mails]}

    def _outlook(self, mails, token):
        return {"next_page_token": token, "value": [{
            "id": m["id"], "conversationId": m["thread"], "subject": m["id"], "isRead": not m["unread"],
            "receivedDateTime": m["at"].isoformat().replace("+00:00", "Z")} for m in mails]}


def threads(store):
    return {t["id"].split(":")[-1]: t for t in store.read({"entity": "thread"})}


# --- a long pause leaves no gap --------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_every_mail_of_a_long_pause_arrives(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 101):
        box.add(n)
    await kind(store, box).sync("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(101)}
    assert store.settings_get()[f"{tk}.latest.acc"] == "m100"


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_first_import_stays_at_three_pages(store, kind, tk):
    box = Mailbox()
    for n in range(100):
        box.add(n)
    await kind(store, box).sync("acc")
    assert len(box.calls) == 3
    assert store.settings_get()[f"{tk}.backfill.acc"]


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_the_catch_up_stops_even_when_the_last_known_mail_was_deleted(store, kind, tk):
    box = Mailbox()
    for n in range(60):
        box.add(n)
    await kind(store, box).sync("acc")
    before = set(threads(store))
    box.drop("t59")
    box.add(60)
    box.calls.clear()
    await kind(store, box).sync("acc")
    assert len(box.calls) <= 2
    assert set(threads(store)) == before | {"t60"}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_an_interrupted_catch_up_keeps_its_pages_and_resumes(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 101):
        box.add(n)
    box.calls.clear()
    box.fail_on = {("full", 3): asyncio.CancelledError()}  # what the monitor's time limit does
    with pytest.raises(asyncio.CancelledError):
        await kind(store, box).sync("acc")
    assert len(threads(store)) > 20
    assert store.settings_get()[f"{tk}.latest.acc"] == "m0"  # not caught up yet, so not claimed
    box.add(101)
    await kind(store, box).sync("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(102)}
    assert store.settings_get()[f"{tk}.latest.acc"] == "m101"


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_a_dead_page_token_does_not_block_the_mailbox_forever(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 101):
        box.add(n)
    box.calls.clear()
    box.fail_on = {("full", n): CommandError("mail_fetch_failed", "bad token") for n in (3, 5, 7)}
    for _ in range(3):
        with pytest.raises(CommandError):
            await kind(store, box).sync("acc")
    await kind(store, box).sync("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(101)}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_an_older_message_never_overwrites_the_newer_one_of_its_thread(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    box.add(1, thread="talk")
    for n in range(2, 40):
        box.add(n)
    box.add(40, thread="talk")
    await kind(store, box).sync("acc")
    assert threads(store)["talk"]["subj"] == "m40"
    assert store.settings_get()[f"mailMsgId.{tk}:acc:talk"] == "m40"


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_an_idle_sync_reads_one_page_and_writes_nothing(store, kind, tk):
    box = Mailbox()
    for n in range(5):
        box.add(n)
    await kind(store, box).sync("acc")
    box.calls.clear()
    before = store.db.total_changes
    assert await kind(store, box).sync("acc") == []
    assert len(box.calls) == 1 and store.db.total_changes == before


# --- mirroring -------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_read_archived_and_deleted_mail_comes_back(store, kind, tk):
    box = Mailbox()
    for n in range(5):
        box.add(n)
    await kind(store, box).sync("acc")
    box.read("t1")
    box.drop("t3")
    result = await kind(store, box).reconcile("acc")
    rows = threads(store)
    assert set(rows) == {"t0", "t1", "t2", "t4"}
    assert {t for t, row in rows.items() if row["unread"]} == {"t0", "t2", "t4"}
    assert result == {"removed": 1, "read": 1}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_mail_read_in_tandem_stays_read(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    store.apply({"entity": "thread", "op": "update", "id": f"{tk}:acc:t0", "data": {"unread": False}})
    await kind(store, box).reconcile("acc")
    await kind(store, box).sync("acc", backfill=True)  # sees the same message again
    assert threads(store)["t0"]["unread"] is False
    box.add(1, thread="t0")
    await kind(store, box).sync("acc")
    assert threads(store)["t0"]["unread"] is True  # a new message is news


@pytest.mark.parametrize("kind, tk", KINDS)
@pytest.mark.parametrize("failing", [1, 2, 3])
async def test_a_failed_listing_deletes_nothing(store, kind, tk, failing):
    box = Mailbox()
    for n in range(60):
        box.add(n)
    await kind(store, box).sync("acc", max_pages=9)
    box.mails = [m for m in box.mails if m["thread"] not in ("t2", "t58")]
    box.fail_on = {("light", failing): CommandError("mail_fetch_failed", "down")}
    with pytest.raises(CommandError):
        await kind(store, box).reconcile("acc")
    assert len(threads(store)) == 60


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_an_empty_listing_deletes_nothing(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    box.mails = []
    assert await kind(store, box).reconcile("acc") == {"removed": 0, "read": 0}
    assert set(threads(store)) == {"t0"}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_one_listing_that_skips_a_mail_is_not_proof(store, kind, tk):
    box = Mailbox()
    for n in range(3):
        box.add(n)
    await kind(store, box).sync("acc")
    name = f"{tk}_listing"
    whole, seen = getattr(box, name), []

    async def flaky(account, page):
        result = await whole(account, page)
        seen.append(page)
        if len(seen) == 1:
            key = "messages" if tk == "gmail" else "value"
            result[key] = [m for m in result[key] if m.get("threadId", m.get("conversationId")) != "t1"]
        return result

    setattr(box, name, flaky)
    assert (await kind(store, box).reconcile("acc"))["removed"] == 0
    assert set(threads(store)) == {"t0", "t1", "t2"}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_the_page_limit_keeps_what_the_listing_did_not_reach(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    box.drop("t0")
    for n in range(1, 1200):
        box.add(n)
    assert (await kind(store, box).reconcile("acc"))["removed"] == 0
    assert "t0" in threads(store)


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_other_accounts_and_sources_are_left_alone(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    await kind(store, box).sync("other")
    box.drop("t0")
    box.add(1)
    await kind(store, box).reconcile("acc")
    assert {t["id"] for t in store.read({"entity": "thread"})} == {f"{tk}:other:t0"}


async def test_gmail_without_labels_never_marks_mail_as_read(store):
    box = Mailbox()
    box.add(0)
    await Gmail(store, box).sync("acc")
    box.labels = False
    assert (await Gmail(store, box).reconcile("acc"))["read"] == 0
    assert threads(store)["t0"]["unread"] is True


async def test_a_removed_mail_takes_its_open_card_with_it_and_a_restart_keeps_that(store, tmp_path):
    from tandem_brain.cards import Cards

    cards = Cards(tmp_path, store)
    box = Mailbox()
    box.add(0)
    box.add(1)
    await Gmail(store, box).sync("acc")
    cid = cards.prepare({"kind": "email", "agent": "main", "app": "gmail", "title": "Re", "thread": "gmail:acc:t0"})
    box.drop("t0")
    await Gmail(store, box, cards=cards).reconcile("acc")
    cards.sync()  # what a restart does: the card files are the truth
    assert store.read({"entity": "card", "id": cid})[0]["status"] == "dismissed"


async def test_the_sync_command_mirrors_on_request_and_survives_a_failed_mirror(store, monkeypatch):
    from tandem_brain.connectors import composio

    box = Mailbox()
    box.add(0)
    box.add(1)
    monkeypatch.setattr(composio, "SensesComposioClient", lambda _store, _senses: box)
    sync = connector_commands(store, None)["connectors.sync"]
    args = {"toolkit": "gmail", "account": "acc"}
    assert await sync(args) == {"changed": 2}
    box.drop("t0")
    assert await sync({**args, "mirror": True}) == {"changed": 1, "mirror": {"removed": 1, "read": 0}}
    box.add(2)
    box.fail_on = {("light", sum(k == "light" for k, _ in box.calls) + 1): CommandError("rate_limited", "later")}
    assert await sync({**args, "mirror": True}) == {"changed": 1, "mirror": {"error": "rate_limited"}}


# --- the monitor -----------------------------------------------------------------------------------------------------


def connect(store, conn, account="acc", **more):
    store.apply({"entity": "connection", "op": "insert", "data": {
        "id": conn, "access": "read", "accts": [{"n": account, "on": True, "connectedAccountId": account, **more}]}})


async def test_the_monitor_mirrors_every_half_hour(store):
    connect(store, "gmail")
    store.settings_set({"mailWatch.gmail.acc": True})
    clock, seen = [NOW], []

    async def sync(args):
        seen.append(args.get("mirror", False))
        return {"changed": 0, **({"mirror": {"removed": 0, "read": 0}} if args.get("mirror") else {})}

    monitor = MailMonitor(store, sync, clock=lambda: clock[0])
    for minutes in (0, 5, 25, 5, 5):
        clock[0] += timedelta(minutes=minutes)
        await monitor.poll()
    assert seen == [True, False, True, False, False]


async def test_three_failures_in_a_row_tell_the_owner_once(store):
    connect(store, "gmail")
    store.settings_set({"mailWatch.gmail.acc": True})
    notes, broken = [], [True]

    async def sync(_args):
        if broken[0]:
            raise CommandError("mail_fetch_failed", "private detail")
        return {"changed": 0}

    monitor = MailMonitor(store, sync, notify=lambda kind, data: notes.append((kind, data)))
    for _ in range(2):
        await monitor.poll()
    assert notes == []
    for _ in range(3):
        await monitor.poll()
    assert len(notes) == 1 and notes[0][0] == "notify" and "Gmail" in notes[0][1]["title"]
    assert "private detail" not in str(notes)
    broken[0] = False
    await monitor.poll()
    assert "failures" not in store.settings_get()["mailWatch.gmail.acc.status"]
    broken[0] = True
    for _ in range(3):
        await monitor.poll()
    assert len(notes) == 2


async def test_connected_calendars_are_fetched_every_quarter_hour(store):
    connect(store, "gcal", "ca_g")
    connect(store, "outlook", "ca_o")
    connect(store, "ocal", "ca_lost", lost=True)
    clock, seen = [NOW], []

    async def sync(args):
        seen.append((args["toolkit"], args["account"]))
        return {"changed": 0}

    monitor = MailMonitor(store, sync, clock=lambda: clock[0])
    await monitor.poll()
    assert seen == [("googlecalendar", "ca_g"), ("outlookcalendar", "ca_o")]
    clock[0] += timedelta(minutes=5)
    await monitor.poll()
    assert len(seen) == 2
    clock[0] += timedelta(minutes=10)
    await monitor.poll()
    assert len(seen) == 4


# --- calendar --------------------------------------------------------------------------------------------------------


class Calendar:
    def __init__(self, items=()):
        self.items = list(items)
        self.calls = []
        self.answers = []

    async def calendar_events(self, toolkit, account, time_min=None, time_max=None, page=None):
        self.calls.append((toolkit, account, time_min, time_max, page))
        if self.answers:
            answer = self.answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer
        return {"items": list(self.items)}


def google(ident, start, end, **more):
    key = "date" if len(start) == 10 else "dateTime"
    return {"id": ident, "summary": ident, "start": {key: start}, "end": {key: end}, **more}


def events(store):
    return {e["id"].split(":", 2)[-1]: e for e in store.read({"entity": "event"})}


def when(event):
    return event["wk"], event["day"], event["start"], event["dur"]


def slot(iso, start, dur):
    day = date.fromisoformat(iso)
    return calendar_week(day), day.weekday(), start, dur


async def test_times_become_local_and_all_day_events_keep_their_day(store, berlin):
    cal = Calendar([
        google("utc", "2026-12-22T09:00:00Z", "2026-12-22T09:45:00Z"),
        google("late", "2026-12-22T23:30:00Z", "2026-12-23T00:00:00Z"),
        google("summer", "2026-07-01T10:00:00+00:00", "2026-07-01T11:00:00+00:00"),
        google("holiday", "2026-12-24", "2026-12-25"),
        google("trip", "2026-12-29", "2027-01-01"),
    ])
    await CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW).sync("acc")
    rows = events(store)
    assert when(rows["utc"]) == slot("2026-12-22", 10.0, 0.75)
    assert when(rows["late"]) == slot("2026-12-23", 0.5, 0.5)
    assert when(rows["summer"]) == slot("2026-07-01", 12.0, 1.0)
    assert when(rows["holiday"]) == slot("2026-12-24", 0.0, 24.0)
    assert [when(rows[k]) for k in ("trip", "trip#2026-12-30", "trip#2026-12-31")] == [
        slot(d, 0.0, 24.0) for d in ("2026-12-29", "2026-12-30", "2026-12-31")]


async def test_outlook_times_without_an_offset_use_their_named_zone(store, berlin):
    cal = Calendar([{
        "id": "o1", "subject": "Sync", "isAllDay": False,
        "start": {"dateTime": "2026-12-22T09:00:00.0000000", "timeZone": "UTC"},
        "end": {"dateTime": "2026-12-22T10:00:00.0000000", "timeZone": "UTC"},
    }, {
        "id": "o2", "subject": "Frei", "isAllDay": True,
        "start": {"dateTime": "2026-12-24T00:00:00.0000000", "timeZone": "UTC"},
        "end": {"dateTime": "2026-12-25T00:00:00.0000000", "timeZone": "UTC"},
    }])
    await CalendarConnector(store, cal, "outlookcalendar", now=lambda: NOW).sync("acc")
    assert when(events(store)["o1"]) == slot("2026-12-22", 10.0, 1.0)
    assert when(events(store)["o2"]) == slot("2026-12-24", 0.0, 24.0)
    assert set(events(store)) == {"o1", "o2"}


async def test_vanished_and_cancelled_events_leave_only_inside_the_window(store, berlin):
    cal = Calendar([google("gone", "2026-12-23T09:00:00Z", "2026-12-23T10:00:00Z"),
                    google("off", "2026-12-23T11:00:00Z", "2026-12-23T12:00:00Z"),
                    google("far", "2027-03-01T09:00:00Z", "2027-03-01T10:00:00Z"),
                    google("stays", "2026-12-24T09:00:00Z", "2026-12-24T10:00:00Z")])
    sync = CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW)
    await sync.sync("acc")
    own = {"src": "manual", "wk": 2, "day": 2, "start": 9.0, "dur": 1.0, "title": "Eigener", "cat": "work", "att": 0, "hopTo": []}
    store.apply({"entity": "event", "op": "insert", "id": "own", "data": own})
    store.apply({"entity": "event", "op": "insert", "id": "fit:2026-12-23", "data": {**own, "src": "jarvis"}})
    store.apply({"entity": "event", "op": "insert", "id": "googlecalendar:other:x", "data": {**own, "src": "googlecalendar"}})
    cal.items = [{**cal.items[1], "status": "cancelled"}, cal.items[3]]
    await sync.sync("acc")
    assert {e["id"] for e in store.read({"entity": "event"})} == {
        "googlecalendar:acc:far", "googlecalendar:acc:stays", "own", "fit:2026-12-23", "googlecalendar:other:x"}


@pytest.mark.parametrize("answer", [CommandError("mail_fetch_failed", "down"), {"note": "no list here"}, {"items": []}])
async def test_a_doubtful_calendar_answer_deletes_nothing(store, answer):
    cal = Calendar([google("a", "2026-12-23T09:00:00Z", "2026-12-23T10:00:00Z")])
    sync = CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW)
    await sync.sync("acc")
    cal.answers = [answer]
    try:
        await sync.sync("acc")
    except CommandError:
        pass
    assert set(events(store)) == {"a"}


async def test_every_page_counts_before_anything_is_removed(store):
    one, two = (google(x, f"2026-12-23T{h}:00:00Z", f"2026-12-23T{h}:30:00Z") for x, h in (("a", "09"), ("b", "11")))
    cal = Calendar([one, two])
    sync = CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW)
    await sync.sync("acc")
    cal.answers = [{"items": [one], "nextPageToken": "p2"}, {"items": [two]}]
    assert await sync.sync("acc") == []
    assert cal.calls[-1][-1] == "p2" and set(events(store)) == {"a", "b"}


async def test_the_owners_category_survives_the_next_sync(store):
    cal = Calendar([google("a", "2026-12-23T09:00:00Z", "2026-12-23T10:00:00Z")])
    sync = CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW)
    await sync.sync("acc")
    store.apply({"entity": "event", "op": "update", "id": "googlecalendar:acc:a", "data": {"cat": "verein"}})
    cal.items = [google("a", "2026-12-23T12:00:00Z", "2026-12-23T13:00:00Z")]
    assert len(await sync.sync("acc")) == 1
    assert events(store)["a"]["cat"] == "verein"


# --- answers that look fine but are not ------------------------------------------------------------------------------


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_a_listing_with_the_oldest_mail_first_deletes_nothing_it_did_not_reach(store, kind, tk):
    box = Mailbox()
    for n in range(400):
        box.add(n)
    await kind(store, box).sync("acc")  # the newest three pages
    before = set(threads(store))
    box.mails.reverse()
    assert (await kind(store, box).reconcile("acc"))["removed"] == 0
    assert set(threads(store)) == before


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_a_page_without_a_list_does_not_close_the_gap(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 60):
        box.add(n)
    name = "inbox" if tk == "gmail" else "outlook_inbox"
    whole = getattr(box, name)

    async def broken(account, page):
        return {} if page else await whole(account, page)

    setattr(box, name, broken)
    with pytest.raises(CommandError):
        await kind(store, box).sync("acc")
    assert store.settings_get()[f"{tk}.latest.acc"] == "m0"
    setattr(box, name, whole)
    await kind(store, box).sync("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(60)}


async def test_a_calendar_that_never_worked_stays_quiet(store):
    """One Outlook sign-in covers mail and calendar, but not everyone granted both."""
    connect(store, "outlook")
    notes = []

    async def sync(_args):
        raise CommandError("mail_fetch_failed", "no calendar scope")

    clock = [NOW]
    monitor = MailMonitor(store, sync, notify=lambda *note: notes.append(note), clock=lambda: clock[0])
    for _ in range(4):
        await monitor.poll()
        clock[0] += timedelta(minutes=15)
    assert store.settings_get()["calendarWatch.outlookcalendar.acc.status"]["failures"] == 4
    assert notes == []
