"""M23 (CONTRACTS §22): updates in `notification` with area and follow-up, their producers, and the new card kinds."""

import asyncio
import shutil
import sqlite3
from datetime import date, datetime, timedelta, timezone

import pytest

from tandem_brain.cards import Cards
from tandem_brain.errors import CommandError
from tandem_brain.fitness import Fitness
from tandem_brain.store import MIGRATIONS, Store
from tandem_brain.updates import Updates, rank_updates
from tandem_brain.wearables import FAILURES_TO_CARD, Wearables

TZ = timezone(timedelta(hours=1))
WEDNESDAY = datetime(2026, 12, 16, 9, 0, tzinfo=TZ)
SOURCE = {"id": "garmin:me", "kind": "garmin", "label": "Garmin Connect"}


@pytest.fixture
def env(tmp_path):
    store = Store(tmp_path / "u.db")
    cards = Cards(tmp_path / "home", store)
    clock = {"now": WEDNESDAY}
    return Updates(store, cards, clock=lambda: clock["now"]), store, cards, clock


def workout(id, when, done=False, **extra):
    return {"id": id, "done": done, "day": when.weekday(), "date": when.isoformat(), "sport": "run", "title": id, "dur": 40, **extra}


def updates_of(store, kind=None):
    return [r for r in store.read({"entity": "notification"}) if r.get("area") and (kind is None or r["kind"] == kind)]


# ---------- T23.1 migration ----------

def test_migration_keeps_old_notifications_and_lists_every_column(tmp_path):
    folder = tmp_path / "v6"
    folder.mkdir()
    for f in sorted(MIGRATIONS.glob("00[1-6]_*.sql")):
        shutil.copy(f, folder)
    old = Store(tmp_path / "n.db", folder)
    assert old.version == 6
    old.apply({"entity": "notification", "op": "insert", "data": {
        "id": "n1", "kind": "renewal", "title": "Renewal", "body": "Domain", "time": "08:00", "go": "finance", "read": False}})
    old.close()
    s = Store(tmp_path / "n.db")
    assert s.version >= 7
    row = s.read({"entity": "notification", "id": "n1"})[0]
    assert row["title"] == "Renewal" and not {"area", "action", "created_at"} & set(row)  # NULL, so not read back
    table = {r[1] for r in s.db.execute('PRAGMA table_info("notification")')}
    assert {"area", "action", "created_at"} <= table
    assert {name for name, _, _ in s.columns["notification"]} == table
    with pytest.raises((CommandError, sqlite3.IntegrityError)):
        s.apply({"entity": "notification", "op": "insert", "data": {
            "id": "n2", "kind": "x", "title": "x", "body": "", "time": "08:00", "go": "x", "area": "weather"}})


# ---------- T23.2 commands and ranking ----------

def test_list_filters_by_area_and_leaves_old_bell_entries_out(env):
    u, store, _, _ = env
    store.apply({"entity": "notification", "op": "insert", "data": {
        "id": "bell", "kind": "priority", "title": "Mail", "body": "", "time": "08:00", "go": "inbox", "read": False}})
    u.post("a", "recovery", "health", "Readiness 80 %")
    u.post("b", "month_summary", "finance", "2026-11 summary")
    assert {r["id"] for r in u.list({})} == {"upd_a", "upd_b"}
    assert [r["id"] for r in u.list({"area": "finance"})] == ["upd_b"]
    u.read({"id": "upd_a"})
    assert [r["id"] for r in u.list({"unread_only": True})] == ["upd_b"]
    assert u.read_all({"area": "finance"}) == {"read": 1}
    assert u.list({"unread_only": True}) == []
    with pytest.raises(CommandError):
        u.list({"area": "weather"})
    with pytest.raises(CommandError):
        u.read({"id": "bell"})  # a bell entry without area is no update


def test_act_prepares_exactly_one_card_and_never_changes_the_update(env):
    u, store, _, _ = env
    uid = u.post("x", "renewal", "finance", "Domain renews", action={"label": "Remind", "kind": "card", "card_kind": "shift",
                 "payload": {"title": "Reminder", "tool": "updates.reminder", "fields": {"events": []}}})
    before = store.read({"entity": "notification", "id": uid})[0]
    first, second = u.act({"id": uid}), u.act({"id": uid})
    assert first == {"card": "upd-upd_x", "created": True} and second == {"card": "upd-upd_x", "created": False}
    assert [c["kind"] for c in store.read({"entity": "card"})] == ["shift"]
    assert store.read({"entity": "notification", "id": uid})[0] == before
    go = u.post("g", "sync_failed", "system", "Stopped", action={"label": "Reconnect", "kind": "go", "go": "apps"})
    assert u.act({"id": go}) == {"go": "apps"}
    with pytest.raises(CommandError):
        u.act({"id": u.post("plain", "goal_reached", "fitness", "Goal")})


def test_rank_orders_by_area_then_newest_and_skips_read_and_bell_rows():
    rows = [
        {"id": "f-old", "area": "fitness", "created_at": "2026-12-16T08:00:00+01:00"},
        {"id": "a", "area": "agents", "created_at": "2026-12-16T10:00:00+01:00"},
        {"id": "f-new", "area": "fitness", "created_at": "2026-12-16T09:00:00+01:00"},
        {"id": "s", "area": "system", "created_at": "2026-12-16T07:00:00+01:00"},
        {"id": "h1", "area": "health", "created_at": "2026-12-16T09:00:00+01:00"},
        {"id": "h2", "area": "health", "created_at": "2026-12-16T09:00:00+01:00"},
        {"id": "read", "area": "system", "created_at": "2026-12-16T11:00:00+01:00", "read": True},
        {"id": "bell", "area": None, "created_at": "2026-12-16T12:00:00+01:00"},
    ]
    assert [r["id"] for r in rank_updates(rows)] == ["s", "h1", "h2", "f-new", "f-old", "a"]


# ---------- T23.3 producers ----------

def test_low_readiness_offers_a_lighter_session_once_a_day(env):
    u, store, _, _ = env
    today = WEDNESDAY.date()
    store.apply({"entity": "health_daily", "op": "insert", "data": {"id": "d1", "date": today.isoformat(), "source": "garmin:me",
                 "readiness": 38, "synced_at": WEDNESDAY.isoformat()}})
    store.apply({"entity": "workout", "op": "insert", "data": workout("plan-wed", today, dur=60, sport="strength")})
    u.synced(SOURCE)
    u.synced(SOURCE)
    rec = updates_of(store, "recovery")
    assert len(rec) == 1 and rec[0]["action"]["card_kind"] == "plan_adjust"
    synced = updates_of(store, "day_synced")
    assert len(synced) == 1 and synced[0]["body"] == "2 syncs today" and synced[0]["read"]  # counted, silent
    card_id = u.act({"id": rec[0]["id"]})["card"]
    card = store.read({"entity": "card", "id": card_id})[0]
    assert card["fields"]["to"] == "Easy strength · 30 min"
    assert u.on_card(card) == {"status": "adjusted", "workout": "plan-wed"}
    assert store.read({"entity": "workout", "id": "plan-wed"})[0]["dur"] == 30


def test_readiness_above_the_setting_has_no_follow_up(env):
    u, store, _, _ = env
    store.settings_set({"fitness.recovery_threshold": 70})
    today = WEDNESDAY.date().isoformat()
    store.apply({"entity": "health_daily", "op": "insert", "data": {"id": "d1", "date": today, "source": "garmin:me",
                 "readiness": 72, "synced_at": WEDNESDAY.isoformat()}})
    store.apply({"entity": "workout", "op": "insert", "data": workout("w", WEDNESDAY.date())})
    u.synced(SOURCE)
    assert updates_of(store, "recovery")[0].get("action") is None


def test_three_failed_syncs_post_sync_failed(tmp_path):
    store = Store(tmp_path / "w.db")
    store.apply({"entity": "wearable_source", "op": "insert", "data": dict(SOURCE)})
    u = Updates(store, None, clock=lambda: WEDNESDAY)
    service = Wearables(store, clock=lambda: WEDNESDAY)
    service.updates = u

    def broken(_source):
        raise RuntimeError("401 unauthorized")

    service._connector = broken
    for n in range(FAILURES_TO_CARD):
        assert not updates_of(store, "sync_failed"), n
        asyncio.run(service._sync_one(store.read({"entity": "wearable_source"})[0], scheduled=True))
    failed = updates_of(store, "sync_failed")
    assert len(failed) == 1 and failed[0]["area"] == "system" and failed[0]["action"]["go"] == "apps"


def test_sunday_review_offers_next_week_and_the_card_plans_that_week(env, tmp_path):
    u, store, cards, clock = env
    monday = date(2026, 12, 14)
    store.apply({"entity": "workout", "op": "insert", "data": workout("plan:2026-12-14", monday, done=True, km=8.0)})
    store.apply({"entity": "workout", "op": "insert", "data": workout("plan:2026-12-17", monday + timedelta(days=3))})
    # a synced 5-minute walk is an activity, not part of the plan (M22 review)
    store.apply({"entity": "workout", "op": "insert", "data": workout("garmin:1", monday + timedelta(days=3), done=True, dur=5, source="garmin")})
    clock["now"] = datetime(2026, 12, 20, 19, 0, tzinfo=TZ)
    asyncio.run(u.route())
    assert not updates_of(store, "week_review")  # Sunday, but before 20:00
    clock["now"] = datetime(2026, 12, 20, 20, 5, tzinfo=TZ)
    asyncio.run(u.route())
    asyncio.run(u.route())
    review = updates_of(store, "week_review")
    assert len(review) == 1 and review[0]["body"] == "2 sessions · 45 min · 8.0 km"  # the walk counts as done, it is just not planned again
    card = store.read({"entity": "card", "id": u.act({"id": review[0]["id"]})["card"]})[0]
    assert card["kind"] == "workout_plan" and card["fields"]["week"] == "2026-12-21"
    fit = Fitness(tmp_path / "home", store, cards, today=lambda: date(2026, 12, 20))
    fit.on_card(card)
    planned = sorted(w["date"] for w in store.read({"entity": "workout"}) if w["id"].startswith("plan:") and w["date"] >= "2026-12-21")
    assert planned == ["2026-12-21", "2026-12-24"]


def test_month_summary_on_the_first_and_renewals_seven_days_ahead(env):
    u, store, _, clock = env
    store.apply({"entity": "finance_month", "op": "insert", "data": {"id": "2026-12", "m": "Dec", "income": 4200, "expense": 1800}})
    store.apply({"entity": "subscription", "op": "insert", "data": {"id": "dom", "n": "Domain", "price": 14.0, "cyc": "yr", "next": "2027-01-04"}})
    store.apply({"entity": "subscription", "op": "insert", "data": {"id": "far", "n": "Far", "price": 5.0, "cyc": "mo", "next": "2027-02-01"}})
    clock["now"] = datetime(2027, 1, 1, 8, 0, tzinfo=TZ)
    asyncio.run(u.route())
    month = updates_of(store, "month_summary")
    assert len(month) == 1 and month[0]["body"] == "Income 4200 € · expenses 1800 €" and month[0]["action"]["go"] == "finance"
    renewal = updates_of(store, "renewal")
    assert [r["title"] for r in renewal] == ["Domain renews 04 Jan"] and renewal[0]["area"] == "finance"
    card = store.read({"entity": "card", "id": u.act({"id": renewal[0]["id"]})["card"]})[0]
    assert u.on_card(card) == {"status": "added"}
    event = store.read({"entity": "event"})[0]
    assert (event["title"], event["day"]) == ("Cancel Domain?", date(2027, 1, 3).weekday())


def test_goal_reached_once_when_the_sessions_goal_is_met(env):
    u, store, _, _ = env
    store.subscribe(u.on_store_change)
    store.apply({"entity": "fitness_goals", "op": "insert", "data": {"id": "week", "sessions": 2, "km": 0, "vol": 0, "min": 0, "protein": 0}})
    store.apply({"entity": "workout", "op": "insert", "data": workout("a", date(2026, 12, 14), done=True)})
    assert not updates_of(store, "goal_reached")
    store.apply({"entity": "workout", "op": "insert", "data": workout("b", date(2026, 12, 15), done=True)})
    store.apply({"entity": "workout", "op": "insert", "data": workout("c", date(2026, 12, 16), done=True)})
    goal = updates_of(store, "goal_reached")
    assert len(goal) == 1 and goal[0]["area"] == "fitness"


def test_run_done_for_agents_but_not_for_main_or_cancelled_runs(env):
    u, store, _, _ = env
    u.on_run_event({"runId": "r0", "agent": "main", "kind": "result", "data": {"text": "hi"}})
    u.on_run_event({"runId": "r1", "agent": "scout", "kind": "result", "data": {"status": "cancelled"}})
    u.on_run_event({"runId": "r2", "agent": "scout", "kind": "result", "data": {"text": "3 sources summarised"}})
    u.on_run_event({"runId": "r3", "agent": "scout", "kind": "result", "data": {"status": "failed", "error": "timeout"}})
    done = {r["id"]: r for r in updates_of(store, "run_done")}
    assert set(done) == {"upd_run-r2", "upd_run-r3"}
    assert done["upd_run-r2"]["title"] == "scout finished" and done["upd_run-r3"]["title"] == "scout did not finish"


def test_subscription_card_adds_the_subscription_and_rejects_missing_fields(env):
    u, store, _, _ = env
    ok = {"id": "c1", "kind": "subscription_add", "fields": {"name": "Figma", "price": "15", "cycle": "mo", "next": "2027-01-10"}}
    assert u.on_card(ok) == {"status": "added"}
    assert store.read({"entity": "subscription"})[0]["n"] == "Figma"
    with pytest.raises(CommandError):
        u.on_card({"id": "c2", "kind": "subscription_add", "fields": {"name": "x"}})
    assert u.on_card({"id": "c3", "kind": "email"}) is None


def test_same_title_and_due_date_keep_both_reminder_files(env):
    updates, _, cards, _ = env
    ids = set()
    for subscription in ("domain1", "domain2"):
        uid = updates.post(f"renew-{subscription}-2026-12-19", "renewal", "finance", "Domain", action={
            "kind": "card", "card_kind": "shift", "payload": {"title": "Reminder", "fields": {"events": []}}})
        ids.add(updates.act({"id": uid})["card"])
    cards.sync()
    assert len(ids) == 2 and ids == {card["id"] for card in cards.list()}


def test_calendar_week_counts_from_the_ui_week_zero():
    """Event rows store `wk` as weeks since Mon 7 Dec 2026, like ui/pages/week.js `weekOf` (same values, edges
    included: the Sunday before, the Monday after, across the spring DST change)."""
    from tandem_brain.calc.calendar import calendar_week

    days = ("2026-12-06", "2026-12-07", "2026-12-13", "2026-12-14", "2027-03-29", "2027-04-05")
    assert [calendar_week(date.fromisoformat(d)) for d in days] == [-1, 0, 0, 1, 16, 17]


def test_approved_cards_act_only_within_what_the_brain_issued(env):
    """M22 review: a plan_adjust card counts only through its own update (an agent's look-alike changes nothing), a
    subscription needs real values, and a long update id gives the card id the UI computes (ui/updates-contract.js)."""
    import re

    u, store, cards, _ = env
    store.apply({"entity": "workout", "op": "insert", "data": workout("ride", WEDNESDAY.date() + timedelta(days=10), dur=120)})
    forged = cards.prepare({"kind": "plan_adjust", "app": "tandem", "title": "Run · 40 → 30", "fields": {"workout": "ride", "dur": 10}})
    assert u.on_card(store.read({"entity": "card", "id": forged})[0]) is None
    assert store.read({"entity": "workout", "id": "ride"})[0]["dur"] == 120
    for bad in ({"price": "-15"}, {"price": "inf"}, {"cycle": "weekly-ish"}, {"next": "next Tuesday"}, {"name": " "}):
        fields = {"name": "Netflix", "price": "12.99", "cycle": "mo", "next": "2027-01-08", **bad}
        with pytest.raises(CommandError):
            u.on_card({"id": "c-sub", "kind": "subscription_add", "fields": fields})
    assert u.on_card({"id": "c-sub", "kind": "subscription_add", "fields": {"name": "Netflix", "price": "12.99", "cycle": "mo", "next": "2027-01-08"}})
    uid = u.post("renew-" + "s" * 70 + "-2027-01-08", "renewal", "finance", "Long", action={"kind": "card", "card_kind": "shift", "payload": {"title": "t"}})
    ui_card_id = "upd-" + re.sub(r"[^A-Za-z0-9_-]+", "-", uid)[:60]
    assert len(uid) <= 60 and u.act({"id": uid})["card"] == ui_card_id


def test_the_agent_card_tool_cannot_pick_an_id_or_a_run(env):
    from tandem_brain.cards import create_tool

    _, store, cards, _ = env
    card_id = create_tool(cards)({"id": "upd-upd_recovery-2026-12-16", "run": "r-main", "kind": "plan_adjust", "app": "tandem", "title": "x"})
    row = store.read({"entity": "card", "id": card_id})[0]
    assert card_id != "upd-upd_recovery-2026-12-16" and not row.get("run")
