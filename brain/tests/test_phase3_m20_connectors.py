"""T20.2–T20.4: WHOOP and Strava through a fake Composio client, Garmin through a fake client (no network, no real
account; every value below is synthetic)."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tandem_brain.connectors.wearables import (
    STRAVA_LIST,
    WHOOP_SLUGS,
    GarminConnectClient,
    GarminConnector,
    StravaConnector,
    WhoopConnector,
    upsert_workout,
    workout_row,
)
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

TODAY = datetime.now().astimezone().replace(microsecond=0)


def at(days_ago: int, hh: int, mm: int = 0) -> datetime:
    return (TODAY - timedelta(days=days_ago)).replace(hour=hh, minute=mm, second=0)


def z(moment: datetime) -> str:
    return moment.astimezone().isoformat()


@pytest.fixture
def store(tmp_path):
    s = Store(tmp_path / "w.db")
    yield s
    s.close()


class FakeComposioClient:
    """Answers `execute` from per-account pages; records every call (slug, account, arguments)."""

    def __init__(self, pages: dict[tuple[str, str], list[Any]]):
        self.pages = pages
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    async def execute(self, slug: str, account: str, arguments: dict[str, Any] | None = None, *, grant: str | None = None) -> Any:
        assert grant is None, "wearables only read"
        self.calls.append((slug, account, dict(arguments or {})))
        pages = self.pages.get((slug, account), [])
        index = int((arguments or {}).get("nextToken") or (arguments or {}).get("page", 1) - 1 or 0)
        return pages[index] if index < len(pages) else {"records": []}


def whoop_pages(account: str, night: int, recovery: bool = True) -> dict[tuple[str, str], list[Any]]:
    bed, wake = at(night + 1, 23, 10), at(night, 7, 5)
    sleep = {"id": f"s-{account}-{night}", "start": z(bed), "end": z(wake), "timezone_offset": wake.strftime("%z")[:3] + ":" + wake.strftime("%z")[3:],
             "nap": False, "score_state": "SCORED", "score": {"stage_summary": {
                 "total_in_bed_time_milli": 28_500_000, "total_awake_time_milli": 1_080_000,
                 "total_light_sleep_time_milli": 14_400_000, "total_slow_wave_sleep_time_milli": 6_060_000,
                 "total_rem_sleep_time_milli": 7_200_000}}}
    nap = {**sleep, "id": "nap", "nap": True}
    rec = ({"cycle_id": 7, "sleep_id": sleep["id"], "created_at": z(wake), "updated_at": z(wake), "score_state": "SCORED",
            "score": {"recovery_score": 71.0, "resting_heart_rate": 52.0, "hrv_rmssd_milli": 63.4}}
           if recovery else {"cycle_id": 7, "sleep_id": sleep["id"], "created_at": z(wake), "score_state": "PENDING_SCORE"})
    cycle = {"id": 7, "start": z(bed), "timezone_offset": sleep["timezone_offset"], "score_state": "SCORED", "score": {"strain": 12.34}}
    workout = {"id": f"wk-{account}-{night}", "start": z(at(night, 17)), "end": z(at(night, 17, 45)), "timezone_offset": sleep["timezone_offset"],
               "sport_name": "running", "score_state": "SCORED", "score": {"distance_meter": 8200.0, "average_heart_rate": 148}}
    return {
        (WHOOP_SLUGS["sleep"], account): [{"records": [sleep, nap]}],
        (WHOOP_SLUGS["recovery"], account): [{"records": [rec]}],
        (WHOOP_SLUGS["cycle"], account): [{"records": [cycle]}],
        (WHOOP_SLUGS["workout"], account): [{"records": [workout]}],
    }


async def test_whoop_two_accounts_idempotent_with_a_moving_watermark(store):
    client = FakeComposioClient({**whoop_pages("ca_a", 1), **whoop_pages("ca_b", 3)})
    whoop = WhoopConnector(store, client)
    first_a = await whoop.sync("ca_a")
    first_b = await whoop.sync("ca_b")
    assert (first_a.days, first_a.workouts) == (1, 1)  # the cycle that began at bedtime scores the same day
    assert first_b.workouts == 1
    rows = {r["date"]: r for r in store.read({"entity": "health_daily"})}
    night_a = at(1, 7).date().isoformat()
    assert rows[night_a]["source"] == "whoop" and rows[night_a]["id"] == f"whoop:{night_a}"
    assert rows[night_a]["readiness"] == 71 and rows[night_a]["hrv_ms"] == 63.4 and rows[night_a]["rhr_bpm"] == 52
    assert rows[night_a]["deep_min"] == 101 and rows[night_a]["rem_min"] == 120 and rows[night_a]["light_min"] == 240
    assert rows[night_a]["sleep_min"] == 461 and rows[night_a]["awake_min"] == 18
    assert rows[night_a]["strain"] == 12.3 and rows[night_a]["raw"]["sleep_id"] == "s-ca_a-1"
    assert at(3, 7).date().isoformat() in rows  # the second account's night
    workouts = {w["id"]: w for w in store.read({"entity": "workout"})}
    assert workouts["whoop:wk-ca_a-1"]["source"] == "whoop" and workouts["whoop:wk-ca_a-1"]["external_id"] == "wk-ca_a-1"
    assert workouts["whoop:wk-ca_a-1"]["sport"] == "run" and workouts["whoop:wk-ca_a-1"]["km"] == 8.2
    assert workouts["whoop:wk-ca_a-1"]["dur"] == 45 and workouts["whoop:wk-ca_a-1"]["hr"] == 148
    # Idempotent: the same answers change nothing.
    again = await whoop.sync("ca_a", since=first_a.watermark)
    assert again.changed == 0
    # The watermark moves forward and the next sync asks from it (minus the lookback for late scores).
    assert first_a.watermark and datetime.fromisoformat(first_a.watermark) >= at(1, 7, 5)
    starts = [args["start"] for slug, account, args in client.calls if account == "ca_a" and slug == WHOOP_SLUGS["sleep"]]
    assert datetime.fromisoformat(starts[-1].replace("Z", "+00:00")) > datetime.fromisoformat(starts[0].replace("Z", "+00:00"))
    assert all(slug in WHOOP_SLUGS.values() for slug, _, _ in client.calls)


async def test_whoop_missing_morning_recovery_is_no_error_and_no_zero(store):
    pages = whoop_pages("ca_a", 0, recovery=False)
    pages[(WHOOP_SLUGS["sleep"], "ca_a")] = [{"records": []}]  # the night is not scored yet either
    pages[(WHOOP_SLUGS["cycle"], "ca_a")] = [{"records": [{"id": 8, "start": z(at(0, 0)), "score_state": "PENDING_SCORE"}]}]
    pages[(WHOOP_SLUGS["workout"], "ca_a")] = [{"records": []}]
    result = await WhoopConnector(store, FakeComposioClient(pages)).sync("ca_a")
    assert result.changed == 0
    assert store.read({"entity": "health_daily"}) == []  # no row of zeros
    # With the night scored but recovery still pending, the row has sleep and no readiness (absent, not 0).
    pages = whoop_pages("ca_a", 0, recovery=False)
    await WhoopConnector(store, FakeComposioClient(pages)).sync("ca_a")
    row = store.read({"entity": "health_daily"})[0]
    assert "readiness" not in row and "hrv_ms" not in row and row["sleep_min"] == 461
    assert all(v != 0 for v in row.values())


def strava_activity(id: int, start: datetime, minutes: int = 45, kind: str = "Run", km: float = 8.0) -> dict[str, Any]:
    return {"id": id, "name": "Morning Run", "sport_type": kind, "start_date": start.astimezone(UTC).isoformat().replace("+00:00", "Z"),
            "utc_offset": start.utcoffset().total_seconds(), "moving_time": minutes * 60, "elapsed_time": minutes * 60 + 30,
            "distance": km * 1000, "average_heartrate": 151.2}


async def test_strava_alone_creates_a_workout_and_resync_is_idempotent(store):
    start = at(1, 7, 12)
    client = FakeComposioClient({(STRAVA_LIST, "ca_s"): [[strava_activity(111, start)]]})
    strava = StravaConnector(store, client)
    first = await strava.sync("ca_s")
    assert first.workouts == 1
    w = store.read({"entity": "workout", "id": "strava:111"})[0]
    assert w["sport"] == "run" and w["title"] == "Morning Run" and w["dur"] == 45 and w["km"] == 8.0 and w["hr"] == 151
    assert w["date"] == start.date().isoformat() and w["day"] == start.weekday() and w["done"] is True
    assert (await strava.sync("ca_s", since=first.watermark)).changed == 0
    assert client.calls[0][0] == STRAVA_LIST and set(client.calls[0][2]) == {"after", "per_page", "page"}


class FakeKeys:
    def __init__(self, value: str | None = None):
        self.value = value
        self.sets: list[str] = []

    async def get(self):
        return self.value

    async def set(self, value):
        self.sets.append(value)
        self.value = value

    async def delete(self):
        self.value = None


class FakeGarmin:
    """A fake Garmin session: one MFA-protected account, one day of numbers, one activity."""

    def __init__(self, activities=None, fail: Exception | None = None, needs_mfa: bool = True):
        self.activities_list = activities or []
        self.fail = fail
        self.needs_mfa = needs_mfa
        self.logged_in = False
        self.calls: list[str] = []

    def login(self, email, password):
        self.calls.append("login")
        if password != "pw-synthetic":
            raise RuntimeError(f"401 for {email} with {password}")  # a library message that echoes secrets
        if self.needs_mfa:
            return "needs_mfa", {"cookies": "state"}
        self.logged_in = True
        return None, None

    def resume(self, state, code):
        self.calls.append("resume")
        if code != "123456" or state != {"cookies": "state"}:
            raise RuntimeError("bad code")
        self.logged_in = True

    def open(self, tokens):
        self.calls.append("open")
        if self.fail:
            raise self.fail
        self.logged_in = tokens == "tok-1"

    def tokens(self):
        return "tok-1"

    def day(self, cdate):
        if cdate == (TODAY - timedelta(days=1)).date().isoformat():
            return {"steps": 3000, "readiness": None, "hrv_ms": None}  # a day without a scored night
        if cdate != TODAY.date().isoformat():
            return {}
        return {"sleep_min": 452, "deep_min": 90, "rem_min": 110, "light_min": 252, "awake_min": 20, "hrv_ms": 58.0,
                "rhr_bpm": 50, "steps": 10450, "readiness": 77, "bed_at": z(at(1, 23)), "wake_at": z(at(0, 7))}

    def activities(self, start, end):
        return self.activities_list


async def test_garmin_login_with_mfa_stores_only_tokens(store):
    keys, fake = FakeKeys(), FakeGarmin()
    garmin = GarminConnector(store, lambda: fake, keys, run=_inline)
    assert await garmin.login("Me@Example.org", "pw-synthetic") == {"ok": False, "needs_mfa": True}
    assert keys.sets == []
    assert await garmin.login("me@example.org", "", mfa="123456") == {"ok": True}
    assert keys.sets == ["tok-1"]  # only the token string, never the password
    with pytest.raises(CommandError) as wrong:
        await garmin.login("me@example.org", "wrong-pw-synthetic")
    assert "wrong-pw-synthetic" not in str(wrong.value) and "example.org" not in str(wrong.value)
    with pytest.raises(CommandError, match="again"):
        await garmin.login("me@example.org", "", mfa="123456")  # the pending state was used up


async def test_garmin_sync_is_idempotent(store):
    start = at(0, 6, 30)
    activity = {"id": 9001, "name": "Easy run", "start": start.isoformat(), "type": "running", "duration_s": 2700, "distance_m": 8000.0, "avg_hr": 140.0}
    keys = FakeKeys("tok-1")
    garmin = GarminConnector(store, lambda: FakeGarmin([activity]), keys, run=_inline)
    first = await garmin.sync()
    assert (first.days, first.workouts) == (2, 1)
    row = store.read({"entity": "health_daily", "id": f"garmin:{TODAY.date().isoformat()}"})[0]
    assert row["readiness"] == 77 and row["steps"] == 10450 and "strain" not in row
    yesterday = store.read({"entity": "health_daily", "id": f"garmin:{(TODAY - timedelta(days=1)).date().isoformat()}"})[0]
    assert yesterday["steps"] == 3000 and "readiness" not in yesterday and "hrv_ms" not in yesterday  # absent, not 0
    assert (await garmin.sync(since=first.watermark)).changed == 0
    with pytest.raises(CommandError, match="not signed in"):
        await GarminConnector(store, FakeGarmin, FakeKeys(None), run=_inline).sync()


async def test_strava_and_garmin_copy_of_one_activity_is_one_workout(store):
    start = at(1, 7, 12)
    garmin_copy = {"id": 77, "name": "Run", "start": (start + timedelta(minutes=2)).isoformat(), "type": "running",
                   "duration_s": 46 * 60, "distance_m": 8000.0, "avg_hr": 150.0}
    # Strava first, then Garmin: the Garmin workout replaces the Strava copy.
    await StravaConnector(store, FakeComposioClient({(STRAVA_LIST, "ca_s"): [[strava_activity(111, start)]]})).sync("ca_s")
    await GarminConnector(store, lambda: FakeGarmin([garmin_copy]), FakeKeys("tok-1"), run=_inline).sync()
    assert [w["id"] for w in store.read({"entity": "workout"})] == ["garmin:77"]
    # Garmin first, then Strava: the Strava copy is not created; a different activity is.
    other = at(2, 18)
    await StravaConnector(store, FakeComposioClient({(STRAVA_LIST, "ca_s"): [[strava_activity(111, start), strava_activity(222, other, kind="Ride", km=30)]]})).sync("ca_s")
    assert sorted(w["id"] for w in store.read({"entity": "workout"})) == ["garmin:77", "strava:222"]


def test_dedupe_needs_sport_start_and_duration_to_match(store):
    start = at(1, 7)
    base = workout_row("running", "Run", start, 3600, 10000, None)
    upsert_workout(store, "garmin", "g1", base)
    near = workout_row("Run", "Run", start + timedelta(minutes=5), 3600 * 1.1, 10000, None)
    late = workout_row("Run", "Run", start + timedelta(minutes=6), 3600, 10000, None)
    longer = workout_row("Run", "Run", start, 3600 * 1.2, 10000, None)
    ride = workout_row("Ride", "Ride", start, 3600, 10000, None)
    assert upsert_workout(store, "strava", "s1", near) is False
    assert upsert_workout(store, "strava", "s2", late) is True
    assert upsert_workout(store, "strava", "s3", longer) is True
    assert upsert_workout(store, "strava", "s4", ride) is True


def test_sport_mapping_is_data_and_unknown_is_custom():
    start = at(1, 7)
    assert workout_row("TrailRun", None, start, 60, None, None)["sport"] == "run"
    assert workout_row("strength_training", None, start, 60, None, None)["sport"] == "strength"
    unknown = workout_row("Kitesurf", None, start, 60, None, None)
    assert unknown["sport"] == "custom" and unknown["title"] == "Workout"


def test_garmin_client_maps_the_documented_garminconnect_shapes():
    """The real adapter over a stand-in for garminconnect.Garmin (shapes as documented by the library; UNVERIFIED
    against a live account)."""

    class Api:
        def get_sleep_data(self, d):
            return {"dailySleepDTO": {"sleepTimeSeconds": 27120, "deepSleepSeconds": 5400, "remSleepSeconds": 6600,
                                      "lightSleepSeconds": 15120, "awakeSleepSeconds": 1200,
                                      "sleepStartTimestampGMT": 1797375600000, "sleepStartTimestampLocal": 1797379200000,
                                      "sleepEndTimestampGMT": 1797404400000, "sleepEndTimestampLocal": 1797408000000},
                    "restingHeartRate": 49}

        def get_hrv_data(self, d):
            return {"hrvSummary": {"lastNightAvg": 61}}

        def get_stats(self, d):
            return {"totalSteps": 9876, "restingHeartRate": 50}

        def get_morning_training_readiness(self, d):
            return None

        def get_activities_by_date(self, a, b):
            return [{"activityId": 5, "activityName": "Lunch Swim", "startTimeGMT": "2026-12-15 11:00:00",
                     "startTimeLocal": "2026-12-15 12:00:00", "activityType": {"typeKey": "lap_swimming"},
                     "duration": 1800.0, "distance": 1500.0, "averageHR": 130.0}]

    client = GarminConnectClient(Api())
    day = client.day("2026-12-16")
    assert day["sleep_min"] == 452 and day["deep_min"] == 90 and day["steps"] == 9876 and day["rhr_bpm"] == 50
    assert day["hrv_ms"] == 61 and day["readiness"] is None
    assert day["bed_at"].endswith("+01:00") and day["wake_at"].endswith("+01:00")
    [act] = client.activities("2026-12-15", "2026-12-16")
    assert act["start"] == "2026-12-15T12:00:00+01:00" and act["type"] == "lap_swimming" and act["id"] == 5


async def _inline(fn, *args):
    return fn(*args)


def test_strava_slug_is_pinned_and_whoop_slugs_are_not_yet():
    """Strava's list slug is on senses' allowlist with the version Composio's docs give; WHOOP's are deliberately not
    (no WHOOP toolkit in Composio's index, 16.12.2026), so senses refuses them instead of guessing."""
    import json
    from pathlib import Path

    pinned = json.loads((Path(__file__).resolve().parents[2] / "senses" / "composio-slugs.json").read_text())
    assert pinned[STRAVA_LIST] == {"version": "20260422_01", "mode": "read"}
    assert not set(WHOOP_SLUGS.values()) & set(pinned)


async def test_garmin_refresh_cannot_reconnect_after_disconnect(store):
    from tandem_brain.wearables import Wearables

    keys, client = FakeKeys(), FakeGarmin(needs_mfa=False)
    async def inline(fn, *args):
        if fn == client.activities:
            await service.disconnect({"id": "garmin"})
        return fn(*args)

    connector = GarminConnector(store, lambda: client, keys, run=inline)
    service = Wearables(store, garmin=connector)
    await service.garmin_login({"email": "me@example.org", "password": "pw-synthetic"})
    client.tokens = lambda: "refreshed"
    await connector.sync()
    assert await keys.get() is None
