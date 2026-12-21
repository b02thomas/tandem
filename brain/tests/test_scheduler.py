import asyncio
from datetime import datetime, timedelta
import json
from tandem_brain.scheduler import Scheduler


class Clock:
    def __init__(self, now):
        self.value = now
        self.callbacks = []

    def now(self):
        return self.value

    def call_later(self, delay, callback):
        handle = Handle(self.callbacks, (self.value + timedelta(seconds=delay), callback))
        self.callbacks.append(handle.item)
        return handle


class Handle:
    def __init__(self, callbacks, item):
        self.callbacks, self.item, self.cancelled = callbacks, item, False

    def cancel(self):
        self.cancelled = True
        if self.item in self.callbacks:
            self.callbacks.remove(self.item)


class Cards:
    def __init__(self, due=None): self.reopened, self.due = [], due
    def reopen_due(self, now):
        self.reopened.append(now)
        if self.due and self.due <= now: self.due = None
    def next_reopen_due(self): return self.due


def test_quiet_heartbeat_posts_nothing_and_generic_jobs_wait(tmp_path):
    clock = Clock(datetime(2026, 12, 12, 23, 0).astimezone())
    posted, called = [], []
    scheduler = Scheduler(tmp_path, clock, routes={"work": lambda: called.append("work")}, heartbeat=lambda: "[quiet] nothing to report", post=posted.append)
    scheduler.at(clock.now(), "work")
    asyncio.run(scheduler.run_due())
    assert posted == []
    assert called == []
    assert scheduler._quiet(clock.now())
    asyncio.run(scheduler._run_heartbeat())
    assert posted == []


def test_scheduler_reopens_snoozed_card_at_due_time(tmp_path):
    clock = Clock(datetime(2026, 12, 12, 9, 0).astimezone())
    cards = Cards()
    scheduler = Scheduler(tmp_path, clock, cards=cards)
    asyncio.run(scheduler.run_due())
    assert cards.reopened == [clock.now()]


def test_imported_missed_job_catches_up_once_and_keeps_same_repeat(tmp_path):
    clock = Clock(datetime(2026, 12, 12, 10, 0).astimezone())
    data = tmp_path / "Data"
    data.mkdir()
    past = clock.now() - timedelta(days=3)
    (data / "jobs.json").write_text(json.dumps({"version": 1, "jobs": [{"id": "j1", "due": int(past.timestamp() * 1000), "repeat": "weekdays", "repeatFrom": int(past.timestamp() * 1000), "paused": False, "brief": "do work"}]}))
    scheduler = Scheduler(tmp_path, clock)
    assert scheduler.import_legacy_jobs() == 1
    assert scheduler.import_legacy_jobs() == 0
    fired = []
    scheduler.routes["job"] = lambda payload: fired.append(payload["id"])
    asyncio.run(scheduler.run_due())
    assert fired == ["j1"]
    task = next(item for item in scheduler.tasks if item.route == "job")
    assert task.due > clock.now()
    assert task.due.weekday() < 5
    persisted = json.loads((data / "scheduler-jobs.json").read_text())
    assert persisted[0]["payload"]["due"] == int(task.due.timestamp() * 1000)


def test_repeat_rules_keep_month_end_and_weekdays(tmp_path):
    clock = Clock(datetime(2026, 1, 31, 8, 0).astimezone())
    scheduler = Scheduler(tmp_path, clock)
    scheduler.import_legacy_jobs(tmp_path / "missing.json")
    # A legacy monthly series anchored on Jan 31 returns to Mar 31 after February.
    from tandem_brain.scheduler import _next_repeat
    next_month = _next_repeat("monthly", int(clock.now().timestamp() * 1000), datetime(2026, 2, 1, 8, 0).astimezone())
    assert next_month == datetime(2026, 2, 28, 8, 0).astimezone()
    assert _next_repeat("monthly", int(clock.now().timestamp() * 1000), next_month) == datetime(2026, 3, 31, 8, 0).astimezone()


def test_start_arms_snooze_timer_at_card_deadline(tmp_path):
    start = datetime(2026, 12, 12, 9, 0).astimezone()
    due = start + timedelta(minutes=15)
    clock = Clock(start)
    cards = Cards(due)
    scheduler = Scheduler(tmp_path, clock, cards=cards)
    scheduler.start()
    at, callback = min(clock.callbacks, key=lambda item: item[0])
    assert at == due
    clock.value = due
    asyncio.run(callback())
    assert cards.reopened == [due]
    scheduler.stop()


def test_quiet_hours_do_not_delay_the_0200_dream(tmp_path):
    start = datetime(2026, 12, 12, 1, 59).astimezone()
    clock = Clock(start)
    dreams = []
    scheduler = Scheduler(tmp_path, clock, dream=lambda: dreams.append(clock.now()))
    scheduler.start()
    at, callback = min(clock.callbacks, key=lambda item: item[0])
    assert at == datetime(2026, 12, 12, 2, 0).astimezone()
    clock.value = at
    asyncio.run(callback())
    assert dreams == [at]
    scheduler.stop()


def test_quiet_hours_do_not_block_poll_mail(tmp_path):
    start = datetime(2026, 12, 12, 23, 0).astimezone()
    clock = Clock(start)
    polled = []

    async def poll(_payload=None):
        polled.append(clock.now())

    scheduler = Scheduler(tmp_path, clock, routes={"connectors.poll_mail": poll})
    scheduler.at(start + timedelta(seconds=10), "connectors.poll_mail")
    scheduler.start()
    due, callback = min(clock.callbacks, key=lambda item: item[0])
    assert due == start + timedelta(seconds=10)
    clock.value = due
    asyncio.run(callback())
    assert polled == [due]
    scheduler.stop()


def test_new_jobs_written_after_migration_are_picked_up(tmp_path):
    start = datetime(2026, 12, 12, 9, 0).astimezone()
    clock = Clock(start)
    data = tmp_path / "Data"
    data.mkdir()
    jobs_file = data / "jobs.json"
    jobs_file.write_text(json.dumps({"version": 1, "jobs": []}))
    scheduler = Scheduler(tmp_path, clock)
    assert scheduler.import_legacy_jobs() == 0
    later = start + timedelta(hours=2)
    jobs_file.write_text(json.dumps({"version": 1, "jobs": [{"id": "j-new", "title": "New routine", "brief": "Run it", "type": "researcher", "due": int(later.timestamp() * 1000), "repeat": None, "paused": False}]}))
    scheduler.start()
    poll_at, poll = min(clock.callbacks, key=lambda item: item[0])
    assert poll_at == start + timedelta(seconds=30)
    clock.value = poll_at
    asyncio.run(poll())
    imported = next(task for task in scheduler.tasks if task.route == "job" and task.id == "j-new")
    assert imported.due == later
    scheduler.stop()


def test_job_metadata_edits_keep_the_existing_next_due(tmp_path):
    start = datetime(2026, 12, 12, 9, 0).astimezone()
    clock = Clock(start)
    data = tmp_path / "Data"
    data.mkdir()
    old_due = int((start - timedelta(hours=2)).timestamp() * 1000)
    jobs_file = data / "jobs.json"
    record = {"id": "j-edit", "title": "Old title", "brief": "Run it", "type": "researcher", "due": old_due, "repeat": "daily", "paused": False}
    jobs_file.write_text(json.dumps({"version": 1, "jobs": [record]}))
    scheduler = Scheduler(tmp_path, clock)
    assert scheduler.import_legacy_jobs() == 1
    task = next(item for item in scheduler.tasks if item.id == "j-edit")
    assert task.due == start
    record["title"] = "Updated title"
    jobs_file.write_text(json.dumps({"version": 1, "jobs": [record]}))
    scheduler._sync_external_jobs()
    updated = next(item for item in scheduler.tasks if item.id == "j-edit")
    assert updated.due == start
    assert updated.payload["title"] == "Updated title"


def test_snooze_created_after_scheduler_start_rearms_to_its_due_time(tmp_path):
    from tandem_brain.cards import Cards as CardStore
    from tandem_brain.store import Store

    start = datetime(2026, 12, 12, 9, 0).astimezone()
    clock = Clock(start)
    store = Store(":memory:")
    cards = CardStore(tmp_path, store, clock=clock)
    card_id = cards.prepare({"title": "Reminder", "why": "Follow up", "cta": "Review"})
    scheduler = Scheduler(tmp_path, clock, cards=cards)
    scheduler.start()
    deadline = start + timedelta(minutes=15)
    cards.snooze(card_id, deadline.isoformat())
    due, _callback = min(clock.callbacks, key=lambda item: item[0])
    assert due == deadline
    scheduler.stop()
    store.close()
