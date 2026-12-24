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
        self.away = []  # archived: still at the provider, no longer in the inbox
        self.calls = []
        self.fail_on = {}  # call number of one kind -> exception
        self.labels = True

    def add(self, n, *, thread=None, unread=True, at=None):
        self.mails.insert(0, {"id": f"m{n}", "thread": thread or f"t{n}", "unread": unread,
                              "at": at or NOW + timedelta(minutes=n)})

    def drop(self, thread, *, deleted=False):
        if not deleted:
            self.away += [m for m in self.mails if m["thread"] == thread]
        self.mails = [m for m in self.mails if m["thread"] != thread]

    def read(self, thread):
        for m in self.mails:
            if m["thread"] == thread:
                m["unread"] = False

    def _count(self, kind, page=None):
        self.calls.append((kind, page))
        error = self.fail_on.pop((kind, sum(k == kind for k, _ in self.calls)), None)
        if error:
            raise error

    def _page(self, kind, page, size, before=None):
        self._count(kind, page)
        mails = [m for m in self.mails if before is None or m["at"] <= before]
        start = int(page or 0)
        token = str(start + size) if start + size < len(mails) else None
        return mails[start:start + size], token

    async def inbox(self, _account, page, before=None):
        return self._gmail(*self._page("full", page, 12, before))

    async def gmail_listing(self, _account, page):
        return self._gmail(*self._page("light", page, 50))

    async def outlook_inbox(self, _account, page, before=None):
        return self._outlook(*self._page("full", page, 15, before))

    async def outlook_listing(self, _account, page):
        return self._outlook(*self._page("light", page, 50))

    async def gmail_thread(self, _account, thread):
        self._count("lookup")
        found = [m for m in self.mails + self.away if m["thread"] == thread]
        if not found:
            raise CommandError("already_trashed", "Message is already in trash.")
        return self._gmail(found, None)

    async def outlook_thread(self, _account, thread):
        self._count("lookup")
        return self._outlook([m for m in self.mails if m["thread"] == thread], None)

    async def outlook_message(self, _account, message):
        self._count("lookup")
        found = [m for m in self.mails + self.away if m["id"] == message]
        if not found:
            raise CommandError("already_trashed", "Message is already in trash.")
        return self._outlook(found, None)["value"][0]

    def _gmail(self, mails, token):
        return {"nextPageToken": token, "messages": [{
            "messageId": m["id"], "threadId": m["thread"], "subject": m["id"], "sender": "a@b.de",
            "messageTimestamp": m["at"].isoformat().replace("+00:00", "Z"),
            **({"labelIds": [*([] if m in self.away else ["INBOX"]), *(["UNREAD"] if m["unread"] else [])]} if self.labels else {})} for m in mails]}

    def _outlook(self, mails, token):
        return {"next_page_token": token, "value": [{
            "id": m["id"], "conversationId": m["thread"], "subject": m["id"], "isRead": not m["unread"],
            "parentFolderId": "archive" if m in self.away else "inbox",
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
@pytest.mark.parametrize("deleted", [False, True])
async def test_read_archived_and_deleted_mail_comes_back(store, kind, tk, deleted):
    box = Mailbox()
    for n in range(5):
        box.add(n)
    await kind(store, box).sync("acc")
    box.read("t1")
    box.drop("t3", deleted=deleted)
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
@pytest.mark.parametrize("failing", [("light", 1), ("light", 2), ("lookup", 1)])
async def test_a_failed_listing_deletes_nothing(store, kind, tk, failing):
    box = Mailbox()
    for n in range(60):
        box.add(n)
    await kind(store, box).sync("acc", max_pages=9)
    box.drop("t2")
    box.drop("t58")
    box.fail_on = {failing: CommandError("rate_limited", "later")}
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


def listing(tk):
    return f"{tk}_listing", "messages" if tk == "gmail" else "value"


@pytest.mark.parametrize("kind, tk", KINDS)
@pytest.mark.parametrize("lie", ["empty page", "short page", "one mail left out"])
async def test_a_listing_that_lies_every_time_deletes_nothing(store, kind, tk, lie):
    """Missing from a list is only a reason to look: each such mail is looked up before it goes."""
    box = Mailbox()
    for n in range(80):
        box.add(n)
    await kind(store, box).sync("acc", max_pages=9)
    name, key = listing(tk)
    whole = getattr(box, name)

    async def lying(account, page):
        result = await whole(account, page)
        if lie == "empty page":
            return {key: []} if page else result
        if lie == "short page":
            return {key: result[key][:10]}
        return {**result, key: [m for m in result[key] if m["subject"] != "m70"]}

    setattr(box, name, lying)
    for _ in range(2):
        assert (await kind(store, box).reconcile("acc"))["removed"] == 0
    assert len(threads(store)) == 80


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_a_mail_nobody_can_place_stays_and_does_not_hold_up_the_others(store, kind, tk):
    box = Mailbox()
    for n in range(4):
        box.add(n)
    await kind(store, box).sync("acc")
    box.drop("t1")
    box.drop("t2")
    name = "gmail_thread" if tk == "gmail" else "outlook_message"
    whole = getattr(box, name)

    async def unsure(account, ident):
        if ident in ("t1", "m1"):
            raise CommandError("mail_fetch_failed", "strange")
        return await whole(account, ident)

    setattr(box, name, unsure)
    assert await kind(store, box).reconcile("acc") == {"removed": 1, "read": 0, "unsure": 1}
    assert set(threads(store)) == {"t0", "t1", "t3"}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_many_archived_mails_leave_over_a_few_runs(store, kind, tk):
    box = Mailbox()
    for n in range(100):
        box.add(n)
    await kind(store, box).sync("acc", max_pages=9)
    for n in range(90):
        box.drop(f"t{n}")
    for _ in range(2):
        await kind(store, box).reconcile("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(90, 100)}


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_mail_archived_during_a_pause_hides_no_other_mail(store, kind, tk):
    """A page number means another place once mail above it is gone."""
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 101):
        box.add(n)
    box.calls.clear()
    box.fail_on = {("full", 3): asyncio.CancelledError()}
    with pytest.raises(asyncio.CancelledError):
        await kind(store, box).sync("acc")
    for n in range(85, 100):
        box.drop(f"t{n}")
    await kind(store, box).sync("acc")
    assert {m["thread"] for m in box.mails} <= set(threads(store))


@pytest.mark.parametrize("kind, tk", KINDS)
@pytest.mark.parametrize("answer", ["only a link", "its own token"])
async def test_more_mail_without_a_usable_token_is_still_fetched(store, kind, tk, answer):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 61):
        box.add(n)
    name, key = ("inbox", "nextPageToken") if tk == "gmail" else ("outlook_inbox", "next_page_token")
    whole = getattr(box, name)

    async def odd(account, page, before=None):
        result = await whole(account, page, before)
        token = result.pop(key)
        if token and answer == "only a link":
            result["@odata.nextLink"] = f"https://graph.microsoft.com/v1.0/me/messages?$skip={token}"
        elif token:
            result[key] = page or token
        return result

    setattr(box, name, odd)
    await kind(store, box).sync("acc")
    assert set(threads(store)) == {f"t{n}" for n in range(61)}
    assert store.settings_get()[f"{tk}.latest.acc"] == "m60"


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_many_mails_of_one_second_do_not_stop_the_catch_up(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    for n in range(1, 21):
        box.add(n)
    for n in range(21, 61):
        box.add(n, at=NOW + timedelta(minutes=30))
    box.calls.clear()
    for n in range(2, 12, 2):
        box.fail_on[("full", n)] = CommandError("rate_limited", "later")
    for _ in range(8):
        try:
            await kind(store, box).sync("acc")
        except CommandError:
            pass
    assert {f"t{n}" for n in range(21)} <= set(threads(store))
    assert store.settings_get()[f"{tk}.latest.acc"] == "m60"


@pytest.mark.parametrize("kind, tk", KINDS)
async def test_every_interrupted_run_gets_further(store, kind, tk):
    box = Mailbox()
    box.add(0)
    await kind(store, box).sync("acc")
    last = 0
    for more in (100, 120, 5, 5, 5, 5, 5, 5, *[0] * 12):  # new mail keeps coming while the gaps are open
        for last in range(last + 1, last + more + 1):
            box.add(last)
        box.fail_on = {("full", sum(k == "full" for k, _ in box.calls) + 5): asyncio.CancelledError()}
        try:
            await kind(store, box).sync("acc")
        except asyncio.CancelledError:
            pass
    assert set(threads(store)) == {f"t{n}" for n in range(last + 1)}
    assert store.settings_get()[f"{tk}.latest.acc"] == f"m{last}"
    assert not store.settings_get()[f"{tk}.gap.acc"]


@pytest.mark.parametrize("write", [
    lambda at: str(int(at.timestamp())), lambda at: str(int(at.timestamp() * 1000)), lambda at: int(at.timestamp()),
    lambda at: at.strftime("%a, %d %b %Y %H:%M:%S +0000")])
async def test_other_ways_to_write_a_time_are_understood(store, write):
    box = Mailbox()
    box.add(0, thread="talk")
    plain = box._gmail

    def rewritten(mails, token):
        result = plain(mails, token)
        for shown, mail in zip(result["messages"], mails):
            shown["messageTimestamp"] = write(mail["at"])
        return result

    box._gmail = rewritten
    await Gmail(store, box).sync("acc")
    for n in range(1, 101):
        box.add(n, thread="talk" if n == 100 else None)
    await Gmail(store, box).sync("acc")
    assert set(threads(store)) == {"talk", *(f"t{n}" for n in range(1, 100))}
    assert threads(store)["talk"]["subj"] == "m100"


async def test_an_unknown_last_mail_counts_as_a_new_start_and_older_mail_stays_reachable(store):
    box = Mailbox()
    for n in range(101):
        box.add(n)
    store.settings_set({"gmail.latest.acc": "long gone"})
    await Gmail(store, box).sync("acc")
    assert len(box.calls) == 3
    assert store.settings_get()["gmail.backfill.acc"] == "36"
    box.calls.clear()
    await Gmail(store, box).sync("acc")
    assert len(box.calls) == 1


async def test_a_mail_moved_out_and_back_is_not_news(store):
    """Outlook gives a moved mail a new id."""
    box = Mailbox()
    box.add(0)
    await Outlook(store, box).sync("acc")
    store.apply({"entity": "thread", "op": "update", "id": "outlook:acc:t0", "data": {"unread": False}})
    box.mails[0]["id"] = "m0-again"
    await Outlook(store, box).sync("acc")
    assert threads(store)["t0"]["unread"] is False


async def test_the_page_place_and_the_lookups_reach_the_provider():
    from tandem_brain.connectors.composio import SensesComposioClient

    sent = []

    class Wire:
        async def call(self, _method, _path, body):
            sent.append((body["slug"], body["arguments"]))
            return {}

    client = SensesComposioClient.__new__(SensesComposioClient)
    client.senses, client.user_id = Wire(), "install"
    await client.inbox("ca", None, before=NOW)
    await client.outlook_inbox("ca", None, before=NOW)
    await client.gmail_thread("ca", "th")
    await client.outlook_thread("ca", "conv")
    await client.outlook_message("ca", "mid")
    await client.outlook_listing("ca", None)
    assert sent[0] == ("GMAIL_FETCH_EMAILS", {"include_payload": True, "max_results": 12, "query": f"before:{int(NOW.timestamp()) + 1}"})
    select = sent[1][1].pop("select")
    assert "body" in select and "parentFolderId" in select  # without it Outlook gives only the first 255 characters
    assert sent[1] == ("OUTLOOK_LIST_MESSAGES", {"folder": "inbox", "top": 15, "received_date_time_le": "2026-12-22T12:00:00Z"})
    assert sent[2] == ("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", {"thread_id": "th"})
    assert sent[3][0] == "OUTLOOK_LIST_MESSAGES" and sent[3][1]["folder"] == "inbox" and sent[3][1]["conversation_id"] == "conv"
    assert sent[4] == ("OUTLOOK_GET_MESSAGE", {"message_id": "mid", "select": ["id", "parentFolderId"]})
    assert "parentFolderId" in sent[5][1]["select"]


async def test_slow_polls_do_not_stretch_the_rhythm(store):
    connect(store, "gmail")
    connect(store, "gcal")
    store.settings_set({"mailWatch.gmail.acc": True})
    clock, seen = [NOW], []

    async def sync(args):
        clock[0] += timedelta(seconds=9)
        minute = round((clock[0] - NOW).total_seconds() / 60)
        if args.get("mirror") or args["toolkit"] == "googlecalendar":
            seen.append((args["toolkit"], minute))
        return {"changed": 0, "mirror": {"removed": 0, "read": 0}}

    monitor = MailMonitor(store, sync, clock=lambda: clock[0])
    for number in range(13):
        clock[0] = NOW + timedelta(minutes=5 * number, seconds=number % 2)  # the scheduler is not exact either
        await monitor.poll()
    assert [m for tk, m in seen if tk == "gmail"] == [0, 30, 60]
    assert [m for tk, m in seen if tk == "googlecalendar"] == [0, 15, 30, 45, 60]


@pytest.mark.parametrize("zone", ["America/New_York", "Asia/Tokyo", "Europe/Berlin"])
async def test_an_all_day_event_at_the_edge_of_the_window_stays(store, monkeypatch, zone):
    monkeypatch.setenv("TZ", zone)
    time.tzset()
    try:
        edge = [{"id": f"d{day}", "subject": "Frei", "isAllDay": True,
                 "start": {"dateTime": f"{day}T00:00:00.0000000", "timeZone": "UTC"},
                 "end": {"dateTime": f"{day}T23:59:00.0000000", "timeZone": "UTC"}} for day in ("2026-12-15", "2027-01-19")]
        cal = Calendar(edge)
        sync = CalendarConnector(store, cal, "outlookcalendar", now=lambda: NOW)
        await sync.sync("acc")

        async def filtered(_toolkit, _account, time_min=None, time_max=None, page=None):
            start = lambda e: e["start"]["dateTime"][:19] + "Z"  # noqa: E731
            return {"value": [e for e in edge if time_min <= start(e) < time_max]}

        cal.calendar_events = filtered
        await sync.sync("acc")
        assert set(events(store)) == {"d2026-12-15", "d2027-01-19"}
    finally:
        monkeypatch.undo()
        time.tzset()


async def test_the_past_days_of_a_running_event_stay(store, berlin):
    cal = Calendar([google("trip", "2026-12-15", "2026-12-28")])
    await CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW).sync("acc")
    before = set(events(store))
    await CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW + timedelta(days=3)).sync("acc")
    assert set(events(store)) == before


async def test_an_event_with_an_unreadable_time_is_not_a_deleted_event(store):
    cal = Calendar([google("a", "2026-12-23T09:00:00Z", "2026-12-23T10:00:00Z")])
    sync = CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW)
    await sync.sync("acc")
    cal.items = [{**cal.items[0], "start": {"dateTime": "soon"}}]
    await sync.sync("acc")
    assert set(events(store)) == {"a"}


async def test_the_night_the_clock_changes_keeps_the_end_of_an_event(store, berlin):
    cal = Calendar([google("night", "2027-03-28T01:00:00+01:00", "2027-03-28T05:00:00+02:00")])
    await CalendarConnector(store, cal, "googlecalendar", now=lambda: NOW).sync("acc")
    assert when(events(store)["night"]) == slot("2027-03-28", 1.0, 4.0)
