"""Wearable connectors (Phase 3 M20 · CONTRACTS §19): WHOOP and Strava through Composio, Garmin directly.

Read only: no connector here calls a write slug. Each `sync(account, since)` fetches what changed since the watermark,
upserts `health_daily` (one row per source and local date) and `workout` (one row per source and external id), and
returns how many rows changed plus the new watermark. A value the source did not report stays absent; it is never
stored as 0 (WHOOP scores recovery only after the sleep ends, so a morning sync often has none yet).
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone
from typing import Any, Protocol

from tandem_brain.errors import CommandError
from tandem_brain.store import Store

DAILY_FIELDS = ("sleep_min", "deep_min", "rem_min", "light_min", "awake_min", "bed_at", "wake_at", "hrv_ms", "rhr_bpm",
                "steps", "readiness", "strain")

# Activity type of each source → the Fitness page's sport keys (ui/pages/fitness.js SPORTS). Data, not branches:
# an unknown type is "custom".
SPORT_OF = {
    "run": "run", "trailrun": "run", "virtualrun": "run", "running": "run", "trail_running": "run",
    "treadmill_running": "run", "track_running": "run", "indoor_running": "run",
    "ride": "cycling", "virtualride": "cycling", "ebikeride": "cycling", "mountainbikeride": "cycling",
    "gravelride": "cycling", "cycling": "cycling", "road_biking": "cycling", "indoor_cycling": "cycling",
    "mountain_biking": "cycling", "virtual_ride": "cycling", "gravel_cycling": "cycling", "spin": "cycling",
    "swim": "swim", "swimming": "swim", "lap_swimming": "swim", "open_water_swimming": "swim",
    "weighttraining": "strength", "crossfit": "strength", "strength_training": "strength", "weightlifting": "strength",
    "functional_fitness": "strength", "powerlifting": "strength",
    "yoga": "mobility", "pilates": "mobility", "mobility": "mobility", "stretching": "mobility",
    "soccer": "team", "football": "team", "basketball": "team", "volleyball": "team", "handball": "team",
    "hockey": "team", "icehockey": "team", "rugby": "team", "tennis": "team", "badminton": "team",
}
_SPORT_KEY = {re.sub(r"[^a-z]", "", key): sport for key, sport in SPORT_OF.items()}
SPORT_TITLE = {"strength": "Strength", "run": "Run", "cycling": "Cycling", "swim": "Swim", "team": "Team sport",
               "mobility": "Mobility", "custom": "Workout"}

# WHOOP read slugs. UNVERIFIED: Composio's public toolkit index (docs.composio.dev/toolkits.md, 16.12.2026) lists no
# WHOOP toolkit, so these names follow WHOOP's API operations and are not pinned in senses/composio-slugs.json; senses
# refuses them until a real key confirms them (GET /composio/tools?toolkit=whoop).
WHOOP_SLUGS = {
    "sleep": "WHOOP_GET_SLEEP_COLLECTION",
    "recovery": "WHOOP_GET_RECOVERY_COLLECTION",
    "cycle": "WHOOP_GET_CYCLE_COLLECTION",
    "workout": "WHOOP_GET_WORKOUT_COLLECTION",
}
STRAVA_LIST = "STRAVA_LIST_ATHLETE_ACTIVITIES"
MAX_PAGES = 10
LOOKBACK = timedelta(days=2)  # late scores (WHOOP recovery, Garmin's finished night) arrive after the watermark
FIRST_DAYS = 7  # how far back a first sync reaches


@dataclass
class SyncResult:
    days: int = 0
    workouts: int = 0
    watermark: str | None = None

    @property
    def changed(self) -> int:
        return self.days + self.workouts


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.astimezone()


def _offset(value: Any) -> timezone | None:
    """WHOOP's `timezone_offset` ("+01:00", "-05:00") as a tzinfo."""
    if not isinstance(value, str) or len(value) != 6 or value[0] not in "+-" or value[3] != ":":
        return None
    try:
        delta = timedelta(hours=int(value[1:3]), minutes=int(value[4:6]))
    except ValueError:
        return None
    return timezone(delta if value[0] == "+" else -delta)


def _local(value: Any, offset: Any = None) -> datetime | None:
    moment = parse_time(value)
    if moment is None:
        return None
    tz = _offset(offset)
    return moment.astimezone(tz) if tz else moment


def _since(watermark: str | None, now: datetime | None = None) -> datetime:
    mark = parse_time(watermark)
    now = now or datetime.now().astimezone()
    return (mark - LOOKBACK) if mark else now - timedelta(days=FIRST_DAYS)


def _later(a: str | None, b: datetime | None) -> str | None:
    if b is None:
        return a
    current = parse_time(a)
    return b.isoformat(timespec="seconds") if current is None or b > current else a


def _num(value: Any) -> float | None:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


def _minutes(ms_or_s: Any, per_minute: float) -> int | None:
    number = _num(ms_or_s)
    return round(number / per_minute) if number is not None else None


def _items(result: Any, *keys: str) -> list[dict[str, Any]]:
    """The list in a Composio/API answer, wherever the toolkit put it (`records`, `data`, `response_data`, ...)."""
    if isinstance(result, list):
        return [x for x in result if isinstance(x, dict)]
    if not isinstance(result, dict):
        return []
    for key in (*keys, "records", "items", "data", "response_data"):
        inner = result.get(key)
        if isinstance(inner, list):
            return [x for x in inner if isinstance(x, dict)]
        if isinstance(inner, dict) and inner is not result:
            found = _items(inner, *keys)
            if found:
                return found
    return []


def _next_token(result: Any) -> str | None:
    if not isinstance(result, dict):
        return None
    for key in ("next_token", "nextToken"):
        if isinstance(result.get(key), str) and result[key]:
            return result[key]
    for key in ("data", "response_data"):
        if isinstance(result.get(key), dict):
            token = _next_token(result[key])
            if token:
                return token
    return None


# --- the two upserts every connector shares -----------------------------------------------------------------------

def upsert_daily(store: Store, source: str, day: str, values: dict[str, Any], raw: dict[str, Any] | None = None,
                 synced_at: str | None = None) -> bool:
    """Merges the reported values into `<source>:<day>`; returns whether the row changed. Values that are None are
    left out (never written as 0, never erasing a value an earlier sync stored). Nothing reported → no row."""
    data = {k: v for k, v in values.items() if k in DAILY_FIELDS and v is not None}
    if not data:
        return False
    rid = f"{source}:{day}"
    rows = store.read({"entity": "health_daily", "id": rid})
    if rows:
        old = rows[0]
        merged_raw = {**(old.get("raw") or {}), **(raw or {})} if (raw or old.get("raw")) else None
        if all(old.get(k) == v for k, v in data.items()) and (merged_raw or None) == (old.get("raw") or None):
            return False
        update = {**data, "synced_at": synced_at or now_iso()}
        if merged_raw is not None:
            update["raw"] = merged_raw
        store.apply({"entity": "health_daily", "op": "update", "id": rid, "data": update}, by="agent")
        return True
    row = {"id": rid, "date": day, "source": source, **data, "synced_at": synced_at or now_iso()}
    if raw:
        row["raw"] = raw
    store.apply({"entity": "health_daily", "op": "insert", "data": row}, by="agent")
    return True


def _same_activity(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """§19 dedupe: same sport, start within 5 minutes, duration within 10 %."""
    if a.get("sport") != b.get("sport"):
        return False
    sa, sb = parse_time(a.get("start_at")), parse_time(b.get("start_at"))
    if sa is None or sb is None or abs(sa - sb) > timedelta(minutes=5):
        return False
    da, db = a.get("dur") or 0, b.get("dur") or 0
    return abs(da - db) <= 0.1 * max(da, db, 1)


def upsert_workout(store: Store, source: str, external_id: str, data: dict[str, Any]) -> bool:
    """One workout per source and external id. A Strava workout that is also a Garmin workout is not stored; a Garmin
    workout replaces a Strava copy stored before it (Garmin direct wins)."""
    row = {**data, "source": source, "external_id": external_id, "done": True}
    # INTENTIONAL-SPECIAL-CASE: CONTRACTS §19 names exactly these two sources for the dedupe ("Garmin direkt gewinnt").
    others = [w for w in store.read({"entity": "workout"}) if w.get("source") in {"garmin", "strava"} and w.get("source") != source]
    if source == "strava" and any(w.get("source") == "garmin" and _same_activity(row, w) for w in others):
        return False
    if source == "garmin":
        for w in others:
            if w.get("source") == "strava" and _same_activity(row, w):
                store.apply({"entity": "workout", "op": "delete", "id": w["id"]}, by="agent")
    rid = f"{source}:{external_id}"
    existing = store.read({"entity": "workout", "id": rid})
    if existing:
        if all(existing[0].get(k) == v for k, v in row.items() if v is not None):
            return False
        store.apply({"entity": "workout", "op": "update", "id": rid, "data": {k: v for k, v in row.items() if v is not None}}, by="agent")
        return True
    store.apply({"entity": "workout", "op": "insert", "data": {"id": rid, **{k: v for k, v in row.items() if v is not None}}}, by="agent")
    return True


def workout_row(sport_key: str, title: str | None, start: datetime, duration_s: float, distance_m: float | None,
                avg_hr: float | None) -> dict[str, Any]:
    sport = _SPORT_KEY.get(re.sub(r"[^a-z]", "", (sport_key or "").lower()), "custom")
    return {
        "day": start.weekday(),
        "date": start.date().isoformat(),
        "start_at": start.isoformat(timespec="seconds"),
        "sport": sport,
        "title": (title or "").strip() or SPORT_TITLE[sport],
        "dur": max(1, round(duration_s / 60)),
        "km": round(distance_m / 1000, 2) if distance_m else None,
        "hr": round(avg_hr) if avg_hr else None,
    }


# --- WHOOP (Composio) -------------------------------------------------------------------------------------------------

class WhoopConnector:
    source = "whoop"

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def _collection(self, kind: str, account: str, start: datetime) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        token = None
        for _ in range(MAX_PAGES):
            args: dict[str, Any] = {"start": start.astimezone(UTC).isoformat().replace("+00:00", "Z"), "limit": 25}
            if token:
                args["nextToken"] = token
            result = await self.client.execute(WHOOP_SLUGS[kind], account, args)
            out.extend(_items(result))
            token = _next_token(result)
            if not token:
                break
        return out

    async def sync(self, account: str, since: str | None = None) -> SyncResult:
        start = _since(since)
        result = SyncResult(watermark=since)
        synced = now_iso()
        sleeps = await self._collection("sleep", account, start)
        recoveries = await self._collection("recovery", account, start)
        cycles = await self._collection("cycle", account, start)
        workouts = await self._collection("workout", account, start)

        days: dict[str, dict[str, Any]] = {}
        raws: dict[str, dict[str, Any]] = {}
        sleep_day: dict[Any, str] = {}
        for s in sleeps:
            if s.get("nap") or s.get("score_state") not in (None, "SCORED"):
                continue
            end = _local(s.get("end"), s.get("timezone_offset"))
            if end is None:
                continue
            day = end.date().isoformat()
            sleep_day[s.get("id")] = day
            stages = ((s.get("score") or {}).get("stage_summary") or {})
            awake = _minutes(stages.get("total_awake_time_milli"), 60_000)
            light = _minutes(stages.get("total_light_sleep_time_milli"), 60_000)
            deep = _minutes(stages.get("total_slow_wave_sleep_time_milli"), 60_000)
            rem = _minutes(stages.get("total_rem_sleep_time_milli"), 60_000)
            asleep = sum(x for x in (light, deep, rem) if x is not None) if any(x is not None for x in (light, deep, rem)) else None
            bed = _local(s.get("start"), s.get("timezone_offset"))
            days.setdefault(day, {}).update({
                "sleep_min": asleep, "deep_min": deep, "rem_min": rem, "light_min": light, "awake_min": awake,
                "bed_at": bed.isoformat(timespec="seconds") if bed else None, "wake_at": end.isoformat(timespec="seconds"),
            })
            raws.setdefault(day, {})["sleep_id"] = s.get("id")
            result.watermark = _later(result.watermark, parse_time(s.get("end")))
        for r in recoveries:
            score = r.get("score")
            if r.get("score_state") != "SCORED" or not isinstance(score, dict):
                continue  # not scored yet: no value, and no error
            day = sleep_day.get(r.get("sleep_id"))
            if day is None:
                created = parse_time(r.get("created_at"))
                day = created.astimezone().date().isoformat() if created else None
            if day is None:
                continue
            readiness = _num(score.get("recovery_score"))
            days.setdefault(day, {}).update({
                "readiness": round(readiness) if readiness is not None else None,
                "hrv_ms": _num(score.get("hrv_rmssd_milli")),
                "rhr_bpm": round(score["resting_heart_rate"]) if _num(score.get("resting_heart_rate")) is not None else None,
            })
            raws.setdefault(day, {})["cycle_id"] = r.get("cycle_id")
            result.watermark = _later(result.watermark, parse_time(r.get("updated_at") or r.get("created_at")))
        for c in cycles:
            strain = _num((c.get("score") or {}).get("strain")) if c.get("score_state") == "SCORED" else None
            begin = _local(c.get("start"), c.get("timezone_offset"))
            if strain is None or begin is None:
                continue
            # A cycle starts when you fall asleep, usually the evening before the day it scores.
            day = (begin + timedelta(hours=12)).date().isoformat()
            days.setdefault(day, {})["strain"] = round(strain, 1)
            result.watermark = _later(result.watermark, parse_time(c.get("updated_at") or c.get("start")))
        for day, values in sorted(days.items()):
            if upsert_daily(self.store, self.source, day, values, raws.get(day), synced):
                result.days += 1
        for w in workouts:
            begin, end = _local(w.get("start"), w.get("timezone_offset")), parse_time(w.get("end"))
            if begin is None or end is None or not w.get("id") or w.get("score_state") not in (None, "SCORED"):
                continue
            score = w.get("score") or {}
            row = workout_row(str(w.get("sport_name") or ""), None, begin, (end - begin).total_seconds(),
                              _num(score.get("distance_meter")), _num(score.get("average_heart_rate")))
            if upsert_workout(self.store, self.source, str(w["id"]), row):
                result.workouts += 1
            result.watermark = _later(result.watermark, end)
        return result


# --- Strava (Composio) ------------------------------------------------------------------------------------------------

class StravaConnector:
    source = "strava"

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def sync(self, account: str, since: str | None = None) -> SyncResult:
        after = int(_since(since).timestamp())
        result = SyncResult(watermark=since)
        for page in range(1, MAX_PAGES + 1):
            answer = await self.client.execute(STRAVA_LIST, account, {"after": after, "per_page": 100, "page": page})
            activities = _items(answer, "activities")
            for a in activities:
                start = parse_time(a.get("start_date"))
                if start is None or a.get("id") is None:
                    continue
                if isinstance(a.get("utc_offset"), int | float):
                    start = start.astimezone(timezone(timedelta(seconds=a["utc_offset"])))
                seconds = _num(a.get("moving_time")) or _num(a.get("elapsed_time")) or 0
                row = workout_row(str(a.get("sport_type") or a.get("type") or ""), a.get("name"), start, seconds,
                                  _num(a.get("distance")), _num(a.get("average_heartrate")))
                if upsert_workout(self.store, self.source, str(a["id"]), row):
                    result.workouts += 1
                result.watermark = _later(result.watermark, start)
            if len(activities) < 100:
                break
        return result


# --- Garmin (direct, unofficial) --------------------------------------------------------------------------------------

class GarminClient(Protocol):
    """What GarminConnector needs from a Garmin session. Blocking: the connector calls it in a worker thread."""

    def login(self, email: str, password: str) -> tuple[str | None, Any]: ...  # ("needs_mfa", state) | (None, None)
    def resume(self, state: Any, code: str) -> None: ...
    def open(self, tokens: str) -> None: ...
    def tokens(self) -> str: ...
    def day(self, cdate: str) -> dict[str, Any]: ...  # health_daily values for that local date
    def activities(self, start: str, end: str) -> list[dict[str, Any]]: ...


class GarminConnectClient:
    """GarminClient over `garminconnect` (MIT, unofficial). Only this class imports it."""

    def __init__(self, api: Any = None):
        self.api = api

    def _new(self, email: str | None = None, password: str | None = None) -> Any:
        from garminconnect import Garmin

        return Garmin(email, password, return_on_mfa=True)

    def login(self, email: str, password: str) -> tuple[str | None, Any]:
        self.api = self._new(email, password)
        return self.api.login()

    def resume(self, state: Any, code: str) -> None:
        if self.api is None:
            self.api = self._new()
        self.api.resume_login(state, code)

    def open(self, tokens: str) -> None:
        self.api = self.api or self._new()
        self.api.login(tokens)

    def tokens(self) -> str:
        return self.api.client.dumps()

    def day(self, cdate: str) -> dict[str, Any]:
        api = self.api
        sleep = api.get_sleep_data(cdate) or {}
        dto = sleep.get("dailySleepDTO") or {}
        hrv = (api.get_hrv_data(cdate) or {}).get("hrvSummary") or {}
        stats = api.get_stats(cdate) or {}
        ready = api.get_morning_training_readiness(cdate) or {}

        def stamp(gmt_ms: Any, local_ms: Any) -> str | None:
            if _num(gmt_ms) is None or _num(local_ms) is None:
                return None
            tz = timezone(timedelta(milliseconds=round((local_ms - gmt_ms) / 60_000) * 60_000))
            return datetime.fromtimestamp(gmt_ms / 1000, tz).isoformat(timespec="seconds")

        rhr = _num(stats.get("restingHeartRate")) or _num(sleep.get("restingHeartRate"))
        return {
            "sleep_min": _minutes(dto.get("sleepTimeSeconds"), 60),
            "deep_min": _minutes(dto.get("deepSleepSeconds"), 60),
            "rem_min": _minutes(dto.get("remSleepSeconds"), 60),
            "light_min": _minutes(dto.get("lightSleepSeconds"), 60),
            "awake_min": _minutes(dto.get("awakeSleepSeconds"), 60),
            "bed_at": stamp(dto.get("sleepStartTimestampGMT"), dto.get("sleepStartTimestampLocal")),
            "wake_at": stamp(dto.get("sleepEndTimestampGMT"), dto.get("sleepEndTimestampLocal")),
            "hrv_ms": _num(hrv.get("lastNightAvg")),
            "rhr_bpm": round(rhr) if rhr is not None else None,
            "steps": round(stats["totalSteps"]) if _num(stats.get("totalSteps")) is not None else None,
            "readiness": round(ready["score"]) if isinstance(ready, dict) and _num(ready.get("score")) is not None else None,
        }

    def activities(self, start: str, end: str) -> list[dict[str, Any]]:
        out = []
        for a in self.api.get_activities_by_date(start, end) or []:
            gmt, local = a.get("startTimeGMT"), a.get("startTimeLocal")
            begin = None
            if isinstance(gmt, str) and isinstance(local, str):
                try:
                    g = datetime.fromisoformat(gmt).replace(tzinfo=UTC)
                    offset = datetime.fromisoformat(local) - datetime.fromisoformat(gmt)
                    begin = g.astimezone(timezone(offset)).isoformat(timespec="seconds")
                except ValueError:
                    begin = None
            out.append({
                "id": a.get("activityId"), "name": a.get("activityName"), "start": begin,
                "type": (a.get("activityType") or {}).get("typeKey") or "", "duration_s": _num(a.get("duration")),
                "distance_m": _num(a.get("distance")), "avg_hr": _num(a.get("averageHR")),
            })
        return out


class GarminConnector:
    """Login (tokens only, through `keys`), and sync of the last days. `keys` has async get/set/delete for the one
    Keychain slot `garmin_tokens`; the password is used once for the login and never stored or logged."""

    source = "garmin"

    def __init__(self, store: Store, client_factory: Any, keys: Any, run: Any = None):
        self.store = store
        self.client_factory = client_factory
        self.keys = keys
        self.run = run or asyncio.to_thread
        self._pending: dict[str, tuple[Any, Any]] = {}
        self._key_lock = asyncio.Lock()
        self._generation = 0

    async def disconnect(self) -> None:
        async with self._key_lock:
            self._generation += 1
            self._pending.clear()
            await self.keys.delete()

    async def login(self, email: str, password: str, mfa: str | None = None) -> dict[str, Any]:
        generation = self._generation
        email = (email or "").strip().lower()
        if not email:
            raise CommandError("bad_args", "Enter the e-mail address of your Garmin account")
        try:
            if mfa:
                pending = self._pending.pop(email, None)
                if pending is None:
                    raise CommandError("bad_args", "Start the Garmin sign-in again; the code request expired")
                client, state = pending
                await self.run(client.resume, state, mfa.strip())
            else:
                if not password:
                    raise CommandError("bad_args", "Enter your Garmin password")
                client = self.client_factory()
                status, state = await self.run(client.login, email, password)
                if status == "needs_mfa":
                    if generation != self._generation:
                        raise CommandError("not_connected", "Garmin sign-in was cancelled")
                    self._pending[email] = (client, state)
                    return {"ok": False, "needs_mfa": True}
            tokens = await self.run(client.tokens)
        except CommandError:
            raise
        except Exception as error:  # the library's message may echo the account; keep only its kind
            raise CommandError("garmin_login_failed", f"Garmin sign-in failed ({type(error).__name__})") from None
        async with self._key_lock:
            if generation != self._generation:
                raise CommandError("not_connected", "Garmin sign-in was cancelled")
            await self.keys.set(tokens)
            self._generation += 1
            self._pending.clear()
        return {"ok": True}

    async def sync(self, account: str = "", since: str | None = None) -> SyncResult:
        async with self._key_lock:
            generation = self._generation
            tokens = await self.keys.get()
        if not tokens:
            raise CommandError("not_connected", "Garmin is not signed in")
        client = self.client_factory()
        await self.run(client.open, tokens)
        today = datetime.now().astimezone().date()
        mark = parse_time(since)
        first = (mark.date() - timedelta(days=1)) if mark else today - timedelta(days=FIRST_DAYS - 1)
        first = max(first, today - timedelta(days=FIRST_DAYS * 4))
        result = SyncResult(watermark=since)
        synced = now_iso()
        day = first
        while day <= today:
            values = await self.run(client.day, day.isoformat())
            if upsert_daily(self.store, self.source, day.isoformat(), values or {}, None, synced):
                result.days += 1
            day += timedelta(days=1)
        for a in await self.run(client.activities, first.isoformat(), today.isoformat()):
            begin = parse_time(a.get("start"))
            if begin is None or a.get("id") is None:
                continue
            row = workout_row(str(a.get("type") or ""), a.get("name"), begin, a.get("duration_s") or 0,
                              a.get("distance_m"), a.get("avg_hr"))
            if upsert_workout(self.store, self.source, str(a["id"]), row):
                result.workouts += 1
        result.watermark = datetime.combine(today, datetime.min.time()).astimezone().isoformat(timespec="seconds")
        refreshed = await self.run(client.tokens)
        if refreshed and refreshed != tokens:
            async with self._key_lock:
                if generation == self._generation:
                    await self.keys.set(refreshed)
        return result

