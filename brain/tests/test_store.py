"""T5.1 Store: migrations, apply → read, one `changed` per apply, invalid changes write nothing, demo seed."""

import shutil
import sqlite3

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.store import MIGRATIONS, Store, migrate
from tandem_brain.store.commands import store_commands
from tandem_brain.store.seed import FAKE_DATA, demo_data, seed

THREAD = {
    "id": "t-new", "unread": True, "src": "gmail", "from": "Markus Weber", "time": "09:14", "subj": "Mitgliedsbeitrag",
    "snip": "Kurze Frage …", "body": "Hallo Alex", "why": ["keyword: Beitrag", "folder match"], "score": 82, "route": None,
}


@pytest.fixture
def store():
    s = Store(":memory:")
    yield s
    s.close()


def events_of(store):
    seen = []
    store.subscribe(seen.append)
    return seen


def count(store, entity):
    return store.db.execute(f'SELECT count(*) FROM "{entity}"').fetchone()[0]


# --- migrations -----------------------------------------------------------------------------------------------------

def test_migrations_run_on_an_empty_database(store):
    assert store.version == 1
    tables = {r[0] for r in store.db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {"thread", "card", "agent", "run", "outcome", "memory_index", "setting", "store_column", "search"} <= tables
    assert len(store.columns) == 29  # the 27 entities the UI reads, plus outcome and memory_index


def test_migrations_run_on_a_database_at_the_previous_version(tmp_path):
    folder = tmp_path / "migrations"
    folder.mkdir()
    shutil.copy(MIGRATIONS / "001_init.sql", folder)
    db_path = tmp_path / "t.db"
    old = Store(db_path, folder)
    old.apply({"entity": "thread", "op": "insert", "data": THREAD})
    assert old.version == 1
    old.close()
    (folder / "002_note.sql").write_text(
        "-- a later migration\nALTER TABLE thread ADD COLUMN \"note\" TEXT;\n"
        "INSERT INTO store_column (\"entity\", \"name\", \"kind\", \"required\", \"pos\") VALUES ('thread', 'note', 'text', 0, 99);\n"
    )
    new = Store(db_path, folder)
    assert new.version == 2
    assert new.read({"entity": "thread", "id": "t-new"})[0]["subj"] == "Mitgliedsbeitrag"  # the old row survived
    new.apply({"entity": "thread", "op": "update", "id": "t-new", "data": {"note": "follow up"}})
    assert new.read({"entity": "thread", "id": "t-new"})[0]["note"] == "follow up"
    new.close()


def test_a_failing_migration_leaves_the_previous_version(tmp_path):
    folder = tmp_path / "migrations"
    folder.mkdir()
    shutil.copy(MIGRATIONS / "001_init.sql", folder)
    (folder / "002_broken.sql").write_text('ALTER TABLE thread ADD COLUMN "x" TEXT;\nTHIS IS NOT SQL;\n')
    db = sqlite3.connect(tmp_path / "t.db", isolation_level=None)
    with pytest.raises(sqlite3.OperationalError):
        migrate(db, folder)
    assert db.execute("PRAGMA user_version").fetchone()[0] == 1
    assert "x" not in [r[1] for r in db.execute("PRAGMA table_info(thread)")]


# --- apply → read ---------------------------------------------------------------------------------------------------

def test_apply_read_round_trip_keeps_types(store):
    ev = store.apply({"entity": "thread", "op": "insert", "data": THREAD})
    assert ev == {"entity": "thread", "id": "t-new", "by": "you"}
    row = store.read({"entity": "thread", "id": "t-new"})[0]
    assert row == {k: v for k, v in THREAD.items() if v is not None}  # NULL columns are left out, as in the fake
    assert row["unread"] is True and row["why"] == ["keyword: Beitrag", "folder match"] and row["score"] == 82
    store.apply({"entity": "thread", "op": "update", "id": "t-new", "data": {"unread": False, "draft": "Hallo Markus"}})
    row = store.read({"entity": "thread", "id": "t-new"})[0]
    assert row["unread"] is False and row["draft"] == "Hallo Markus"
    store.apply({"entity": "thread", "op": "delete", "id": "t-new"})
    assert store.read({"entity": "thread", "id": "t-new"}) == []


def test_insert_without_id_gets_one_and_newest_first_entities_read_newest_first(store):
    a = store.apply({"entity": "run", "op": "insert", "data": {"name": "A", "agent": "main", "status": "running", "pct": 0, "note": "", "sandbox": "read-only"}})
    b = store.apply({"entity": "run", "op": "insert", "data": {"name": "B", "agent": "main", "status": "running", "pct": 0, "note": "", "sandbox": "read-only"}})
    assert a["id"] and a["id"] != b["id"]
    assert [r["name"] for r in store.read({"entity": "run"})] == ["B", "A"]


def test_search_finds_text_and_forgets_deleted_rows(store):
    store.apply({"entity": "thread", "op": "insert", "data": THREAD})
    assert store.search("Mitgliedsbeitrag") == [{"entity": "thread", "id": "t-new"}]
    store.apply({"entity": "thread", "op": "update", "id": "t-new", "data": {"subj": "Satzung"}})
    assert store.search("Mitgliedsbeitrag") == [] and store.search("Satzung") == [{"entity": "thread", "id": "t-new"}]
    store.apply({"entity": "thread", "op": "delete", "id": "t-new"})
    assert store.search("Satzung") == []


def test_settings_merge_and_emit_once(store):
    seen = events_of(store)
    store.settings_set({"theme": "dark", "accent": "#3b82f6"})
    store.settings_set({"theme": "light"})
    assert store.settings_get() == {"theme": "light", "accent": "#3b82f6"}
    assert seen == [{"entity": "setting", "id": "theme,accent", "by": "you"}, {"entity": "setting", "id": "theme", "by": "you"}]


# --- exactly one event per apply ------------------------------------------------------------------------------------

def test_exactly_one_changed_event_per_apply(store):
    seen = events_of(store)
    store.apply({"entity": "thread", "op": "insert", "data": THREAD})
    assert len(seen) == 1
    store.apply({"entity": "thread", "op": "update", "id": "t-new", "data": {"unread": False}}, by="agent")
    assert len(seen) == 2 and seen[1] == {"entity": "thread", "id": "t-new", "by": "agent"}
    store.apply({"entity": "thread", "op": "delete", "id": "t-new"})
    assert [e["entity"] for e in seen] == ["thread"] * 3


# --- an invalid change writes nothing -------------------------------------------------------------------------------

BAD = [
    ({"entity": "nope", "op": "insert", "data": {}}, "not_found"),
    ({"entity": "thread; DROP TABLE card", "op": "insert", "data": {}}, "not_found"),
    ({"entity": "thread", "op": "upsert", "data": THREAD}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {**THREAD, "evil\" TEXT); DROP TABLE card; --": 1}}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {**THREAD, "score": "high"}}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {**THREAD, "unread": 1}}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {**THREAD, "why": "not a list"}}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {k: v for k, v in THREAD.items() if k != "subj"}}, "bad_change"),
    ({"entity": "thread", "op": "update", "id": "t1", "data": {"subj": None}}, "bad_change"),
    ({"entity": "thread", "op": "update", "id": "missing", "data": {"subj": "x"}}, "not_found"),
    ({"entity": "thread", "op": "delete"}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": ["not", "an", "object"]}, "bad_change"),
    ({"entity": "thread", "op": "insert", "data": {**THREAD, "id": "t1"}}, "bad_change"),  # duplicate id
]


@pytest.mark.parametrize(("change", "code"), BAD)
def test_an_invalid_change_is_rejected_and_nothing_is_written(store, change, code):
    store.apply({"entity": "thread", "op": "insert", "data": {**THREAD, "id": "t1"}})
    before = {e: count(store, e) for e in store.columns}
    seen = events_of(store)
    with pytest.raises(CommandError) as e:
        store.apply(change)
    assert e.value.code == code
    assert {e: count(store, e) for e in store.columns} == before
    assert store.read({"entity": "thread", "id": "t1"})[0]["subj"] == THREAD["subj"]
    assert seen == []


# --- commands and the demo seed -------------------------------------------------------------------------------------

def test_bridge_commands(store):
    cmds = store_commands(store)
    assert set(cmds) == {"store.read", "store.apply", "settings.get", "settings.set"}
    assert cmds["store.apply"]({"entity": "thread", "op": "insert", "data": THREAD})["by"] == "you"
    assert cmds["store.read"]({"entity": "thread"})[0]["id"] == "t-new"
    cmds["settings.set"]({"values": {"theme": "dark"}})
    assert cmds["settings.get"]({}) == {"theme": "dark"}


needs_node = pytest.mark.skipif(not (shutil.which("node") and FAKE_DATA.is_file()), reason="needs node and the source tree")


@needs_node
def test_demo_seed_reads_back_exactly_the_fakes_rows(store):
    data, settings = demo_data()
    n = seed(store, data, settings)
    assert n == sum(len(rows) for rows in data.values())
    for entity, rows in data.items():
        assert store.read({"entity": entity}) == [{k: v for k, v in r.items() if v is not None} for r in rows], entity
    assert store.settings_get() == settings


@needs_node
def test_demo_seed_refuses_a_store_that_holds_data(store):
    store.apply({"entity": "thread", "op": "insert", "data": THREAD})
    with pytest.raises(SystemExit):
        seed(store, *demo_data())


def test_over_the_bridge_hello_lists_the_store_and_a_change_reaches_the_socket(tmp_path):
    from starlette.testclient import TestClient

    from tandem_brain.config import Config
    from tandem_brain.events import Hub
    from tandem_brain.server.app import create_app

    token = "cd" * 32
    store, hub = Store(tmp_path / "tandem.db"), Hub()
    store.subscribe(lambda e: hub.publish("changed", e))
    app = create_app(Config(token=token, home=tmp_path, brain_port=0, senses_port=0), commands=store_commands(store), events=hub.stream)
    with TestClient(app) as c, c.websocket_connect("/bridge") as ws:
        ws.send_json({"token": token})
        ws.send_json({"id": 1, "cmd": "hello", "args": {}})
        assert {"store.read", "store.apply", "settings.get", "settings.set"} <= set(ws.receive_json()["result"]["commands"])
        ws.send_json({"id": 2, "cmd": "store.apply", "args": {"entity": "thread", "op": "insert", "data": THREAD}})
        frames = [ws.receive_json(), ws.receive_json()]  # the answer and the event, in either order
        assert {"id": 2, "ok": True, "result": {"entity": "thread", "id": "t-new", "by": "you"}} in frames
        assert {"event": "changed", "data": {"entity": "thread", "id": "t-new", "by": "you"}} in frames
        ws.send_json({"id": 3, "cmd": "store.apply", "args": {"entity": "thread", "op": "insert", "data": {"subj": 1}}})
        reply = ws.receive_json()
        assert reply["ok"] is False and reply["error"]["code"] == "bad_change"
    store.close()
