"""Tasks as an entity (migration 011, agent tools, tasks.prepare), the project list following the folders on disk, and
the suggestions worked out from the Store."""

import asyncio
import json
import shutil
from datetime import date, datetime, timedelta, timezone

import pytest

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.errors import CommandError
from tandem_brain.store import MIGRATIONS, Store
from tandem_brain.suggestions import Suggestions, deadline_in
from tandem_brain.tasks import Tasks, add_task
from tandem_brain.tools.registry import create_registry
from tandem_brain.workspace.onboarding import create_project_folder, sync_project_folders

NOW = datetime(2026, 12, 22, 9, 0, tzinfo=timezone(timedelta(hours=1)))  # a Tuesday
MAIL = {"unread": True, "src": "gmail", "from": "Uni Büro <buero@uni.example>", "time": "2026-12-21T08:00:00Z", "snip": "", "why": [], "score": 25}


@pytest.fixture
def store():
    s = Store(":memory:")
    s.settings_set({"ui.lang": "de"})
    yield s
    s.close()


@pytest.fixture
def disk(tmp_path, store):
    root = tmp_path / "Projekte"
    for name in ("Studium", "Reisen"):
        (root / name / "context").mkdir(parents=True)
    store.settings_set({"secondBrain": {"root": str(root), "projects": str(root)}})
    sync_project_folders(tmp_path, store)
    return tmp_path, root


class Sent(list):
    async def __call__(self, args):
        self.append(args)
        return {"runId": f"r{len(self)}"}


class Autos:
    def __init__(self):
        self.calls = []

    async def accept(self, args):
        self.calls.append(("accept", args["id"]))
        return {"id": "a1"}

    def dismiss(self, args):
        self.calls.append(("dismiss", args["id"]))


def make(store, now=NOW):
    sent, autos = Sent(), Autos()
    return Suggestions(store, tasks=Tasks(store, sent), send=sent, automations=autos, clock=lambda: now), sent, autos


def ids(sug):
    return [i["id"] for i in sug.list()["items"]]


def mail(store, mid, subj, body, **extra):
    store.apply({"entity": "thread", "op": "insert", "data": {**MAIL, "id": mid, "subj": subj, "body": body, **extra}})


# --- tasks -----------------------------------------------------------------------------------------------------------

def test_the_migration_copies_the_tasks_agents_kept_in_a_setting(tmp_path):
    old_files = tmp_path / "migrations"
    old_files.mkdir()
    for f in MIGRATIONS.glob("*.sql"):
        if int(f.name[:3]) < 11:
            shutil.copy(f, old_files)
    old = Store(tmp_path / "t.db", old_files)
    old.apply({"entity": "project", "op": "insert", "data": {"id": "finanzen", "name": "Finanzen", "mono": "FI", "kw": []}})
    old.settings_set({"workspace.tasks": [
        {"id": "a", "title": "Belege", "due": "2026-12-22", "project": "Finanzen", "notes": "bis Mittag", "status": "open", "createdAt": "2026-12-01T10:00:00+01:00"},
        {"id": "b", "title": "Alt", "due": "bald", "project": "", "notes": "", "status": "done", "createdAt": "2026-12-01T10:00:00+01:00"},
        {"id": "c", "title": ""}, "kaputt"]})
    old.close()
    new = Store(tmp_path / "t.db")
    a, b = new.read({"entity": "task"})
    assert a == {"id": "a", "title": "Belege", "status": "open", "project": "finanzen", "due": "2026-12-22", "notes": "bis Mittag", "created_at": "2026-12-01T10:00:00+01:00"}
    assert b["status"] == "done" and "due" not in b and "project" not in b
    assert new.search("Belege") == [{"entity": "task", "id": "a"}]
    new.close()


@pytest.mark.parametrize("value", ["kein Array", {"id": "x", "title": "y"}, []])
def test_the_migration_survives_an_unexpected_task_setting(tmp_path, value):
    old_files = tmp_path / "migrations"
    old_files.mkdir()
    for f in MIGRATIONS.glob("*.sql"):
        if int(f.name[:3]) < 11:
            shutil.copy(f, old_files)
    old = Store(tmp_path / "t.db", old_files)
    old.settings_set({"workspace.tasks": value})
    old.close()
    new = Store(tmp_path / "t.db")
    assert new.read({"entity": "task"}) == []
    new.close()


def test_agent_tools_and_the_page_share_one_list(disk, store):
    home, _root = disk
    tools = {fn.__name__: fn for fn in create_registry(store, home=home).functions}
    made = tools["tasks.create"](title="Zug buchen", due="2026-12-23", project="Reisen")
    assert store.read({"entity": "task", "id": made["id"]})[0]["project"] == "reisen"
    store.apply({"entity": "task", "op": "insert", "data": {"id": "mine", "title": "Von Hand", "status": "open", "created_at": "2026-12-22"}})
    assert tools["tasks.list"]()["count"] == 2
    assert [t["id"] for t in tools["tasks.list"](project="reisen")["tasks"]] == [made["id"]]
    assert tools["tasks.complete"](task_id="mine")["status"] == "done"
    assert store.read({"entity": "task", "id": "mine"})[0]["done_at"]
    assert "warning" in tools["tasks.create"](title="X", project="Gibt es nicht")
    with pytest.raises(CommandError, match="YYYY-MM-DD"):
        tools["tasks.create"](title="X", due="morgen")
    with pytest.raises(CommandError):
        tools["tasks.complete"](task_id="nope")


def test_prepare_starts_one_run_and_never_a_second_while_it_works(store):
    sent = Sent()
    tasks = Tasks(store, sent)
    task = add_task(store, "Einladungen schreiben", notes="per Du")
    assert asyncio.run(tasks.prepare({"id": task["id"]}))["runId"] == "r1"
    assert sent[0]["text"].startswith("Vorbereiten: Einladungen schreiben") and "per Du" in sent[0]["text"] and "Sende, bezahle" in sent[0]["text"]
    run = {"id": "r1", "name": "x", "agent": "main", "status": "running", "pct": 0, "note": "", "sandbox": ""}
    store.apply({"entity": "run", "op": "insert", "data": run})
    assert asyncio.run(tasks.prepare({"id": task["id"]}))["runId"] == "r1" and len(sent) == 1
    store.apply({"entity": "run", "op": "update", "id": "r1", "data": {"status": "failed"}})
    assert asyncio.run(tasks.prepare({"id": task["id"]}))["runId"] == "r2"


# --- the project list follows the folders ----------------------------------------------------------------------------

def rows(store):
    return {p["id"]: p for p in store.read({"entity": "project"})}


def test_new_gone_and_returning_folders(disk, store):
    home, root = disk
    assert set(rows(store)) == {"studium", "reisen"}
    (root / "Wohnung").mkdir()
    shutil.move(root / "Reisen", home / "weg")
    result = sync_project_folders(home, store)
    assert result == {"ok": True, "added": ["wohnung"], "missing": ["reisen"]}
    assert rows(store)["reisen"]["missing"] is True  # kept, only marked
    shutil.move(home / "weg", root / "Reisen")
    assert sync_project_folders(home, store)["missing"] == []


def test_an_unreadable_root_marks_nothing_and_a_second_sync_writes_nothing(disk, store):
    home, root = disk
    seen = []
    store.subscribe(seen.append)
    sync_project_folders(home, store)
    assert seen == []
    shutil.move(root, home / "ausgehaengt")
    assert sync_project_folders(home, store)["ok"] is False
    assert not any(p.get("missing") for p in rows(store).values()) and seen == []


def test_a_project_renamed_in_the_app_stays_tied_to_its_folder(disk, store):
    home, _root = disk
    store.apply({"entity": "project", "op": "update", "id": "reisen", "data": {"name": "Urlaub"}})
    assert sync_project_folders(home, store) == {"ok": True, "added": [], "missing": []}
    assert len(rows(store)) == 2


def test_create_makes_the_folder_and_refuses_unsafe_names(disk, store):
    home, root = disk
    made = create_project_folder(home, store, {"name": "Küche  neu", "keywords": ["Herd"]})
    assert (root / "Küche neu" / "context").is_dir() and rows(store)[made["id"]]["kw"] == ["Herd"]
    paths = {f["path"] for f in store.read({"entity": "project_file"}) if f["project"] == made["id"]}
    assert {"context/", "AGENTS.md"} <= paths
    for bad in ("", "../raus", "a/b", ".git", "context", "a:b"):
        with pytest.raises(CommandError):
            create_project_folder(home, store, {"name": bad})
    with pytest.raises(CommandError, match="already"):
        create_project_folder(home, store, {"name": "Studium"})
    assert not (home / "raus").exists()


# --- suggestions -----------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("text, expected", [
    ("Anmeldung bis zum 8. Januar möglich", date(2027, 1, 8)),
    ("Frist: 08.01.2027", date(2027, 1, 8)),
    ("bitte bis spätestens 23.12. zahlen", date(2026, 12, 23)),
    ("bis zum 8. Januar 2026", None),         # already over
    ("am 31.2. fällig", None),                # no such day
    ("Version 1.2.3 bis zum Ende", None),
    ("Rabatt von 20. auf 30. Prozent", None),
])
def test_deadlines_in_mail_text(text, expected):
    assert deadline_in(text, NOW.date()) == expected


def test_nothing_to_suggest_on_an_empty_store(store):
    assert make(store)[0].list()["items"] == []


def test_mail_with_a_deadline_becomes_a_task_once(disk, store):
    mail(store, "m1", "Prüfungsanmeldung", "Die Frist endet am 8. Januar.", route="Studium")
    mail(store, "m2", "Newsletter", "Deadline bis zum 8. Januar", why=["Bulk/newsletter indicator (-40)"])
    mail(store, "m3", "Alt", "Frist bis zum 8. Januar", time="2026-10-01T08:00:00Z")
    mail(store, "m4", "Hallo", "Gefristetes Fleisch")
    mail(store, "m5", "Shop", "Frist bis zum 8. Januar", **{"from": "no-reply@shop.example"})
    sug, _, _ = make(store)
    assert ids(sug) == ["mail:m1"]
    done = asyncio.run(sug.accept({"id": "mail:m1"}))
    task = store.read({"entity": "task", "id": done["id"]})[0]
    assert (task["due"], task["project"], task["thread"], task["src_label"]) == ("2027-01-08", "studium", "m1", "Uni Büro · Prüfungsanmeldung")
    assert ids(sug) == []
    with pytest.raises(CommandError):
        asyncio.run(sug.accept({"id": "mail:m1"}))
    store.apply({"entity": "task", "op": "delete", "id": task["id"]})
    assert ids(sug) == []  # answered stays answered


def test_waiting_comes_back_next_week_after_a_dismissal(store):
    task = add_task(store, "Jahresbericht", waiting="Zahlen vom Vorstand", waiting_since="2026-12-17")
    sug, sent, _ = make(store)
    first = ids(sug)
    assert first == [f"wait:{task['id']}:2026-52"]
    sug.dismiss({"id": first[0]})
    assert ids(sug) == []
    later, sent, _ = make(store, NOW + timedelta(days=7))
    assert ids(later) == [f"wait:{task['id']}:2026-53"]
    assert asyncio.run(later.accept({"id": ids(later)[0]}))["done"] == "run"
    assert "Zahlen vom Vorstand" in sent[0]["text"]


def test_tasks_finances_calendar_and_training(store):
    late = add_task(store, "Steuer", due="2026-12-20")
    today = add_task(store, "Rede", due="2026-12-22")
    add_task(store, "Später", due="2027-02-01")
    store.apply({"entity": "invoice", "op": "insert", "data": {"id": "i1", "vendor": "Kanzlei", "src": "gmail", "amt": 184.5, "date": "2026-12-01", "due": "Dec 30", "cat": "x", "tax": False, "status": "review"}})
    store.apply({"entity": "subscription", "op": "insert", "data": {"id": "s1", "n": "Claude", "price": 18, "cyc": "mo", "next": "2026-12-25"}})
    store.apply({"entity": "subscription", "op": "insert", "data": {"id": "s2", "n": "Fern", "price": 18, "cyc": "yr", "next": "2027-06-01"}})
    event = {"src": "gcal", "hopTo": [], "wk": calendar_week(NOW.date()), "dur": 1, "cat": "work"}
    for eid, day, start, att in (("past", 1, 8, 3), ("sync", 1, 10.5, 3), ("alone", 1, 12, 0), ("friday", 4, 9, 3)):
        store.apply({"entity": "event", "op": "insert", "data": {**event, "id": eid, "day": day, "start": start, "att": att, "title": eid}})
    store.apply({"entity": "fitness_goals", "op": "insert", "data": {"id": "week", "sessions": 4, "km": 1, "vol": 1, "min": 1, "protein": 1}})
    sug, _, _ = make(store)
    items = {i["id"]: i for i in sug.list()["items"]}
    assert set(items) == {f"late:{late['id']}:2026-12-20", f"help:{today['id']}:2026-12-22", "inv:i1", "sub:s1:2026-12-25", "prep:sync:2026-12-22", "train:2026-12-21"}
    assert "184,50 €" in items["inv:i1"]["why"] and "in 3 Tagen" in items["sub:s1:2026-12-25"]["why"] and "10:30" in items["prep:sync:2026-12-22"]["why"]
    assert all("do" not in i for i in items.values())
    moved = asyncio.run(sug.accept({"id": f"late:{late['id']}:2026-12-20"}))
    assert moved == {"done": "moved", "id": late["id"], "before": "2026-12-20"}
    assert store.read({"entity": "task", "id": late["id"]})[0]["due"] == "2026-12-22"
    store.apply({"entity": "workout", "op": "insert", "data": {"id": "w", "done": False, "day": 3, "sport": "run", "title": "Lauf", "dur": 40, "date": "2026-12-24"}})
    assert "train:2026-12-21" not in ids(sug)


def test_the_first_three_are_of_different_kinds_and_automations_use_their_own_commands(store):
    for n in range(4):
        add_task(store, f"T{n}", due=f"2026-12-1{n}")
    mail(store, "m1", "A", "Frist bis zum 8. Januar")
    store.apply({"entity": "automation_suggestion", "op": "insert", "data": {"id": "nl", "title": "Newsletter", "why": "w", "ev": [], "tl": "Fr", "tk": "schedule", "act": "x"}})
    sug, _, autos = make(store)
    assert [i.split(":")[0] for i in ids(sug)[:3]] == ["mail", "late", "auto"]
    asyncio.run(sug.accept({"id": "auto:nl"}))
    assert autos.calls == [("accept", "nl")]


def test_english_is_used_unless_german_is_set(store):
    store.settings_set({"ui.lang": "en"})
    add_task(store, "Tax", due="2026-12-20")
    assert make(store)[0].list()["items"][0]["cta"] == "Move to today"
    assert json.dumps(make(store)[0].list())  # goes over the bridge as JSON
