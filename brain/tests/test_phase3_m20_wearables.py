"""T20.5: the wearables.* commands and the scheduled sync, on the real Scheduler with a fake clock."""

import asyncio
from datetime import datetime, timedelta

import pytest
from test_phase3_m20_connectors import FakeGarmin, FakeKeys, _inline

from tandem_brain.connectors.wearables import GarminConnector, SyncResult
from tandem_brain.errors import CommandError
from tandem_brain.scheduler import Scheduler
from tandem_brain.store import Store
from tandem_brain.wearables import ROUTE, Wearables, wearables_commands


class Clock:
    def __init__(self, now):
        self.value = now

    def now(self):
        return self.value

    def call_later(self, delay, callback):
        return None


class Recorder:
    """Stands in for every connector: records which source synced, or fails when told to."""

    def __init__(self):
        self.runs: list[tuple[str, datetime]] = []
        self.fail: set[str] = set()


class Service(Wearables):
    def __init__(self, *args, recorder, clock, **kwargs):
        super().__init__(*args, clock=clock.now, **kwargs)
        self.recorder, self.fake_clock = recorder, clock

    def _connector(self, source):
        if source["kind"] == "garmin_direct" and self.garmin is not None:
            return super()._connector(source)
        recorder, clock, sid = self.recorder, self.fake_clock, source["id"]

        class One:
            async def sync(self, account, since=None):
                if sid in recorder.fail:
                    raise RuntimeError(f"{sid} answered 500")
                recorder.runs.append((sid, clock.now()))
                return SyncResult(days=1, watermark=clock.now().isoformat())

        return One(), ""


class FakeCards:
    def __init__(self):
        self.prepared = []

    def prepare(self, card):
        if any(c["id"] == card["id"] for c in self.prepared):
            raise CommandError("already_exists", "exists")
        self.prepared.append(card)
        return card["id"]


START = datetime(2026, 12, 16, 9, 0).astimezone()


@pytest.fixture
def setup(tmp_path):
    store = Store(tmp_path / "w.db")
    clock = Clock(START)
    recorder = Recorder()
    cards = FakeCards()
    scheduler = Scheduler(tmp_path, clock)
    service = Service(store, scheduler=scheduler, cards=cards, recorder=recorder, clock=clock)
    scheduler.routes[ROUTE] = service.route
    yield store, clock, scheduler, service, recorder, cards
    store.close()


def source(store, id, kind, interval):
    store.apply({"entity": "wearable_source", "op": "insert", "data": {"id": id, "kind": kind, "label": id.split(":")[0].title(), "interval_min": interval}})


def plan(service):
    """The repeating tasks alone, without the one start-up sync schedule_all adds."""
    for row in service.list():
        service.schedule(row)


def advance(clock, scheduler, minutes):
    clock.value = clock.value + timedelta(minutes=minutes)
    asyncio.run(scheduler.run_due())


def test_every_passes_its_payload_and_cancel_removes_the_task(tmp_path):
    clock, calls = Clock(START), []
    scheduler = Scheduler(tmp_path, clock, routes={"r": calls.append})
    keep = scheduler.every(timedelta(minutes=15), "r", {"id": "a"})
    gone = scheduler.every(timedelta(minutes=15), "r", {"id": "b"})
    assert scheduler.cancel(gone) is True and scheduler.cancel(gone) is False
    clock.value += timedelta(minutes=15)
    asyncio.run(scheduler.run_due())
    assert [c["id"] for c in calls] == ["a"]
    assert any(t.id == keep for t in scheduler.tasks)


def test_three_sources_run_at_their_intervals_with_their_id(setup):
    store, clock, scheduler, service, recorder, _ = setup
    source(store, "whoop:ca_w", "whoop", 15)
    source(store, "strava:ca_s", "strava", 60)
    source(store, "garmin", "garmin_direct", 30)
    plan(service)
    seen = []
    for minute in (15, 30, 45, 60):
        advance(clock, scheduler, 15)
        seen.append((minute, sorted(sid for sid, at in recorder.runs if at == clock.now())))
    assert seen == [
        (15, ["whoop:ca_w"]),
        (30, ["garmin", "whoop:ca_w"]),
        (45, ["whoop:ca_w"]),
        (60, ["garmin", "strava:ca_s", "whoop:ca_w"]),
    ]
    assert store.read({"entity": "wearable_source", "id": "garmin"})[0]["last_sync"] == clock.now().isoformat(timespec="seconds")


def test_changing_the_interval_replaces_the_task_and_disconnect_stops_it(setup):
    store, clock, scheduler, service, recorder, _ = setup
    source(store, "whoop:ca_w", "whoop", 15)
    source(store, "strava:ca_s", "strava", 15)
    plan(service)
    old = service.tasks["whoop:ca_w"]
    updated = service.set({"id": "whoop:ca_w", "interval_min": 30})
    assert updated["interval_min"] == 30 and service.tasks["whoop:ca_w"] != old
    assert not any(t.id == old for t in scheduler.tasks)
    asyncio.run(service.disconnect({"id": "strava:ca_s"}))
    assert store.read({"entity": "wearable_source", "id": "strava:ca_s"}) == []
    for _ in range(4):
        advance(clock, scheduler, 15)
    runs = [(sid, (at - START).seconds // 60) for sid, at in recorder.runs]
    assert runs == [("whoop:ca_w", 30), ("whoop:ca_w", 60)]  # new rhythm only; strava never again
    service.set({"id": "whoop:ca_w", "on": False})
    assert "whoop:ca_w" not in service.tasks
    advance(clock, scheduler, 30)
    assert len(recorder.runs) == 2


def test_interval_floors_are_bad_args(setup):
    store, _, _, service, _, _ = setup
    source(store, "whoop:ca_w", "whoop", 60)
    source(store, "garmin", "garmin_direct", 60)
    with pytest.raises(CommandError) as low:
        service.set({"id": "whoop:ca_w", "interval_min": 14})
    assert low.value.code == "bad_args"
    with pytest.raises(CommandError) as garmin:
        service.set({"id": "garmin", "interval_min": 29})
    assert garmin.value.code == "bad_args"
    assert service.set({"id": "whoop:ca_w", "interval_min": 15})["interval_min"] == 15
    assert service.set({"id": "garmin", "interval_min": 30})["interval_min"] == 30
    with pytest.raises(CommandError):
        service.set({"id": "garmin", "interval_min": "30"})


def test_a_failed_sync_sets_error_logs_a_full_run_and_the_third_prepares_a_card(setup):
    store, clock, scheduler, service, recorder, cards = setup
    source(store, "strava:ca_s", "strava", 15)
    recorder.fail.add("strava:ca_s")
    plan(service)
    for _ in range(4):
        advance(clock, scheduler, 15)
    row = store.read({"entity": "wearable_source", "id": "strava:ca_s"})[0]
    assert row["error"] == "strava:ca_s answered 500"
    runs = store.read({"entity": "automation_run"})
    assert len(runs) == 4 and all(r["st"] == "error" for r in runs)
    assert all(set(r) == {"id", "t", "n", "st", "d", "x"} and all(r[k] for k in ("t", "n", "st", "d", "x")) for r in runs)
    assert runs[0]["n"] == "Sync Strava" and runs[0]["x"] == "strava:ca_s answered 500"
    assert [c["title"] for c in cards.prepared] == ["Reconnect Strava"]  # once, at the third failure
    # A success clears the error and the count; a quiet scheduled success adds no run row.
    recorder.fail.clear()
    advance(clock, scheduler, 15)
    assert "error" not in store.read({"entity": "wearable_source", "id": "strava:ca_s"})[0]
    assert store.settings_get()["wearables.failures"] == {"strava:ca_s": 0}
    assert len(store.read({"entity": "automation_run"})) == 5  # this one changed a day, so it is logged ok
    assert store.read({"entity": "automation_run"})[0]["st"] == "ok"


def test_garmin_expired_token_three_times_gives_the_reconnect_card_and_sync_now_respects_30_min(setup, tmp_path):
    store, clock, scheduler, _, recorder, cards = setup
    keys = FakeKeys("tok-1")
    fake = FakeGarmin(fail=RuntimeError("401 token expired"))
    garmin = GarminConnector(store, lambda: fake, keys, run=_inline)
    service = Service(store, garmin=garmin, scheduler=scheduler, cards=cards, recorder=recorder, clock=clock)
    source(store, "garmin", "garmin_direct", 30)
    for _ in range(3):
        result = asyncio.run(service.sync({"id": "garmin"}))
        assert result["synced"] == 0 and result["errors"][0]["error"] == "401 token expired"
    assert [c["title"] for c in cards.prepared] == ["Reconnect Garmin"]
    assert cards.prepared[0]["kind"] == "wearable_reconnect"
    fake.fail = None
    assert asyncio.run(service.sync({"id": "garmin"}))["synced"] == 1
    clock.value += timedelta(minutes=10)
    assert asyncio.run(service.sync({"id": "garmin"})) == {"synced": 0, "errors": [], "skipped": ["garmin"]}
    clock.value += timedelta(minutes=20)
    assert asyncio.run(service.sync({"id": "garmin"}))["synced"] == 1


def test_unknown_source_on_the_route_is_ignored(setup):
    _, _, _, service, recorder, _ = setup
    asyncio.run(service.route({"id": "gone"}))
    assert recorder.runs == []


def test_brain_start_syncs_every_active_source_once_a_minute_later(setup):
    store, clock, scheduler, service, recorder, _ = setup
    source(store, "whoop:ca_w", "whoop", 60)
    source(store, "strava:ca_s", "strava", 60)
    service.set({"id": "strava:ca_s", "on": False})
    recorder.runs.clear()
    service.schedule_all()
    advance(clock, scheduler, 1)
    assert [sid for sid, _ in recorder.runs] == ["whoop:ca_w"]
    advance(clock, scheduler, 1)
    assert len(recorder.runs) == 1  # once, not every minute


class FakeComposio:
    def __init__(self, status="ACTIVE"):
        self.status = status
        self.disconnected = []

    async def link(self, toolkit, alias=""):
        return {"redirect_url": f"https://connect.composio.dev/{toolkit}", "request_id": "req_1"}

    async def link_status(self, request_id):
        return {"status": self.status, "connected_account_id": "ca_new"}

    async def disconnect(self, account_id):
        self.disconnected.append(account_id)
        return {}


async def test_connect_adds_the_source_after_active_and_plans_it(tmp_path):
    store = Store(tmp_path / "c.db")
    clock = Clock(START)
    scheduler = Scheduler(tmp_path, clock)
    composio = FakeComposio()
    service = Wearables(store, composio=composio, scheduler=scheduler, poll_every=0, clock=clock.now)
    answer = await service.connect({"kind": "whoop"})
    assert answer == {"redirect_url": "https://connect.composio.dev/whoop", "request_id": "req_1"}
    await asyncio.gather(*service._polls)
    row = store.read({"entity": "wearable_source", "id": "whoop:ca_new"})[0]
    assert row["kind"] == "whoop" and row["label"] == "WHOOP" and row["interval_min"] == 60 and row["on"] is True
    assert "whoop:ca_new" in service.tasks
    await service.disconnect({"id": "whoop:ca_new"})
    assert composio.disconnected == ["ca_new"] and "whoop:ca_new" not in service.tasks
    with pytest.raises(CommandError) as bad:
        await service.connect({"kind": "garmin"})
    assert bad.value.code == "bad_args"
    store.close()


async def test_garmin_login_adds_the_source_and_disconnect_deletes_the_tokens(tmp_path):
    store = Store(tmp_path / "g.db")
    keys = FakeKeys()
    garmin = GarminConnector(store, lambda: FakeGarmin(needs_mfa=False), keys, run=_inline)
    service = Wearables(store, garmin=garmin)
    assert await service.garmin_login({"email": "me@example.org", "password": "pw-synthetic"}) == {"ok": True}
    assert store.read({"entity": "wearable_source", "id": "garmin"})[0]["kind"] == "garmin_direct"
    assert service.list()[0]["id"] == "garmin" and "tok-1" not in str(service.list())
    await service.disconnect({"id": "garmin"})
    assert keys.value is None and store.read({"entity": "wearable_source"}) == []
    store.close()


def test_the_command_names_are_the_contract(tmp_path):
    store = Store(tmp_path / "n.db")
    commands, _ = wearables_commands(store, senses=None)
    assert sorted(commands) == ["wearables.connect", "wearables.disconnect", "wearables.garmin.login", "wearables.list",
                                "wearables.set", "wearables.sync"]
    store.close()


def test_an_interval_written_past_the_command_still_gets_its_floor_and_the_brain_starts(setup):
    """Review 16.12.: store.apply writes interval_min unchecked; 1 crashed schedule_all, 6 synced Strava every 6 min."""
    store, clock, scheduler, service, recorder, _ = setup
    source(store, "strava:ca_s", "strava", 1)
    source(store, "garmin", "garmin_direct", 6)
    plan(service)
    advance(clock, scheduler, 14)
    assert recorder.runs == []
    advance(clock, scheduler, 1)
    assert [sid for sid, _ in recorder.runs] == ["strava:ca_s"]
    advance(clock, scheduler, 15)
    assert sorted(sid for sid, at in recorder.runs if at == clock.now()) == ["garmin", "strava:ca_s"]


def test_a_source_disconnected_while_it_syncs_ends_the_round_quietly(setup):
    store, clock, scheduler, service, recorder, _ = setup
    source(store, "strava:ca_s", "strava", 15)
    source(store, "whoop:ca_w", "whoop", 15)
    original = service._connector

    def connector(src):
        one, account = original(src)
        if src["id"] != "strava:ca_s":
            return one, account

        class Gone:
            async def sync(self, account, since=None):
                store.apply({"entity": "wearable_source", "op": "delete", "id": "strava:ca_s"})
                return await one.sync(account, since)
        return Gone(), account

    service._connector = connector
    plan(service)
    advance(clock, scheduler, 15)  # run_due re-raises route errors; it must not see one
    assert sorted(sid for sid, _ in recorder.runs) == ["strava:ca_s", "whoop:ca_w"]
    assert store.read({"entity": "wearable_source", "id": "whoop:ca_w"})[0]["last_sync"]
