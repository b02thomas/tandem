"""The Store (CONTRACTS §5): the only writer of `Data/tandem.db` (SQLite, WAL, FTS5).

Tables come from `migrations/NNN_*.sql`, applied in order and counted in `PRAGMA user_version`. Every entity table
has its columns listed in `store_column` with a kind (text, int, real, bool, json) and whether it is required; the
Store validates each change against that and decodes rows back to the shapes the UI reads (bools as bools, JSON
columns as lists and objects, NULL columns left out).

`apply(change)` is the only write path: one change, one transaction, one `changed` event to every subscriber after
it is committed. An invalid change raises CommandError and writes nothing.
"""

import json
import secrets
import sqlite3
from collections.abc import Callable
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError

MIGRATIONS = Path(__file__).parent / "migrations"
# Listed newest first, as the UI shows them (the fake adapter orders the same way); every other entity in the order
# its rows were added.
NEWEST_FIRST = frozenset({"run", "notification", "invoice", "automation", "automation_run", "workout_template"})
OPS = ("insert", "update", "delete")

Event = dict[str, Any]
Listener = Callable[[Event], None]


def migrate(db: sqlite3.Connection, folder: Path = MIGRATIONS) -> int:
    """Applies every `NNN_*.sql` in `folder` above the database's version, each in its own transaction; returns the
    version reached. A file that fails leaves the database at the version before it."""
    version = db.execute("PRAGMA user_version").fetchone()[0]
    for f in sorted(folder.glob("[0-9][0-9][0-9]_*.sql")):
        n = int(f.name[:3])
        if n <= version:
            continue
        try:
            db.execute("BEGIN")
            for statement in _statements(f.read_text()):
                db.execute(statement)
            db.execute(f"PRAGMA user_version = {n}")
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        version = n
    return version


def _statements(script: str) -> list[str]:
    """Splits a migration into statements at the `;` that ends one (sqlite3.complete_statement knows quotes)."""
    out, buf = [], ""
    for line in script.splitlines(keepends=True):
        buf += line
        if sqlite3.complete_statement(buf):
            if buf.strip():
                out.append(buf)
            buf = ""
    if buf.strip() and not buf.strip().startswith("--"):
        out.append(buf)
    return out


class Store:
    def __init__(self, path: Path | str, migrations: Path = MIGRATIONS):
        self.db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
        if str(path) != ":memory:":
            self.db.execute("PRAGMA journal_mode = WAL")
        self.version = migrate(self.db, migrations)
        self.columns: dict[str, list[tuple[str, str, bool]]] = {}
        for entity, name, kind, required in self.db.execute('SELECT "entity", "name", "kind", "required" FROM store_column ORDER BY "entity", "pos"'):
            self.columns.setdefault(entity, []).append((name, kind, bool(required)))
        self._listeners: list[Listener] = []

    def close(self) -> None:
        self.db.close()

    def subscribe(self, fn: Listener) -> Callable[[], None]:
        self._listeners.append(fn)
        return lambda: self._listeners.remove(fn)

    # --- reading -----------------------------------------------------------------------------------------------------

    def read(self, query: dict[str, Any]) -> list[dict[str, Any]]:
        """`{entity}` → all rows; `{entity, id}` → that row (or none)."""
        entity = query.get("entity")
        cols = self._entity(entity)
        order = "rowid DESC" if entity in NEWEST_FIRST else "rowid"
        names = ", ".join(_q(n) for n, _, _ in cols)
        if "id" in query:
            rows = self.db.execute(f"SELECT {names} FROM {_q(entity)} WHERE id = ?", (query["id"],)).fetchall()
        else:
            rows = self.db.execute(f"SELECT {names} FROM {_q(entity)} ORDER BY {order}").fetchall()
        return [_decode(cols, r) for r in rows]

    def search(self, text: str, limit: int = 20) -> list[dict[str, str]]:
        """Full-text search over every row's text columns: `[{entity, id}]`, best match first."""
        phrase = '"' + text.replace('"', '""') + '"'
        rows = self.db.execute("SELECT entity, id FROM search WHERE search MATCH ? ORDER BY rank LIMIT ?", (phrase, limit))
        return [{"entity": e, "id": i} for e, i in rows]

    # --- writing -----------------------------------------------------------------------------------------------------

    def apply(self, change: dict[str, Any], by: str = "you") -> Event:
        """`{entity, op: insert|update|delete, id?, data?}` → `{entity, id, by}`, which also goes to every subscriber."""
        entity, op, data = change.get("entity"), change.get("op"), change.get("data") or {}
        cols = self._entity(entity)
        if op not in OPS:
            raise CommandError("bad_change", f"Unknown op {op!r}; use one of {', '.join(OPS)}")
        if not isinstance(data, dict):
            raise CommandError("bad_change", "data is an object of column values")
        kinds = {n: (k, req) for n, k, req in cols}
        rid = change.get("id") or (data.get("id") if op == "insert" else None)
        if op != "insert" and not isinstance(rid, str):
            raise CommandError("bad_change", f"{op} needs the row's id")
        values = _encode(entity, kinds, data, insert=op == "insert")
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if op == "insert":
                rid = rid if isinstance(rid, str) and rid else secrets.token_hex(4)
                values["id"] = rid
                names = list(values)
                self.db.execute(f"INSERT INTO {_q(entity)} ({', '.join(map(_q, names))}) VALUES ({', '.join('?' * len(names))})", [values[n] for n in names])
            else:
                if self.db.execute(f"SELECT 1 FROM {_q(entity)} WHERE id = ?", (rid,)).fetchone() is None:
                    raise CommandError("not_found", f"No {entity} {rid}")
                if op == "update" and values:
                    values.pop("id", None)
                    sets = ", ".join(f"{_q(n)} = ?" for n in values)
                    self.db.execute(f"UPDATE {_q(entity)} SET {sets} WHERE id = ?", [*values.values(), rid])
                elif op == "delete":
                    self.db.execute(f"DELETE FROM {_q(entity)} WHERE id = ?", (rid,))
            self._index(entity, rid, deleted=op == "delete")
            self.db.execute("COMMIT")
        except sqlite3.IntegrityError as e:
            self.db.execute("ROLLBACK")
            raise CommandError("bad_change", f"{entity}: {e}") from None
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        event = {"entity": entity, "id": rid, "by": by}
        self._emit(event)
        return event

    def settings_get(self) -> dict[str, Any]:
        return {k: json.loads(v) for k, v in self.db.execute('SELECT "key", "value" FROM setting')}

    def settings_set(self, values: dict[str, Any], by: str = "you") -> Event:
        if not isinstance(values, dict) or not values:
            raise CommandError("bad_change", "values is a non-empty object of settings")
        try:
            encoded = [(str(k), json.dumps(v)) for k, v in values.items()]
        except (TypeError, ValueError) as e:
            raise CommandError("bad_change", f"a setting is not JSON: {e}") from None
        self.db.execute("BEGIN IMMEDIATE")
        try:
            self.db.executemany('INSERT INTO setting ("key", "value") VALUES (?, ?) ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"', encoded)
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise
        event = {"entity": "setting", "id": ",".join(k for k, _ in encoded), "by": by}
        self._emit(event)
        return event

    def is_empty(self) -> bool:
        return all(self.db.execute(f"SELECT 1 FROM {_q(e)} LIMIT 1").fetchone() is None for e in self.columns) and not self.settings_get()

    # --- inside ------------------------------------------------------------------------------------------------------

    def _entity(self, entity: Any) -> list[tuple[str, str, bool]]:
        if not isinstance(entity, str) or entity not in self.columns:
            raise CommandError("not_found", f"No entity {entity!r}")
        return self.columns[entity]

    def _index(self, entity: str, rid: str, deleted: bool) -> None:
        self.db.execute("DELETE FROM search WHERE entity = ? AND id = ?", (entity, rid))
        if deleted:
            return
        texts = [n for n, k, _ in self.columns[entity] if k == "text" and n != "id"]
        if not texts:
            return
        row = self.db.execute(f"SELECT {', '.join(map(_q, texts))} FROM {_q(entity)} WHERE id = ?", (rid,)).fetchone()
        text = " ".join(v for v in row if v)
        if text:
            self.db.execute("INSERT INTO search (entity, id, text) VALUES (?, ?, ?)", (entity, rid, text))

    def _emit(self, event: Event) -> None:
        for fn in list(self._listeners):
            fn(dict(event))


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _encode(entity: str, kinds: dict[str, tuple[str, bool]], data: dict[str, Any], insert: bool) -> dict[str, Any]:
    """Checks each value against its column and returns what SQLite stores; raises on the first problem."""
    unknown = [k for k in data if k not in kinds]
    if unknown:
        raise CommandError("bad_change", f"{entity} has no column {', '.join(map(repr, unknown))}")
    if insert:
        missing = [n for n, (_, req) in kinds.items() if req and n != "id" and data.get(n) is None]
        if missing:
            raise CommandError("bad_change", f"{entity} needs {', '.join(missing)}")
    out = {}
    for name, value in data.items():
        kind, required = kinds[name]
        if value is None:
            if required:
                raise CommandError("bad_change", f"{entity}.{name} is required")
            out[name] = None
            continue
        ok = {
            "text": isinstance(value, str),
            "int": isinstance(value, int) and not isinstance(value, bool),
            "real": isinstance(value, int | float) and not isinstance(value, bool),
            "bool": isinstance(value, bool),
            "json": isinstance(value, list | dict),
        }[kind]
        if not ok:
            raise CommandError("bad_change", f"{entity}.{name} must be {kind}, not {type(value).__name__}")
        out[name] = json.dumps(value) if kind == "json" else int(value) if kind == "bool" else float(value) if kind == "real" else value
    return out


def _decode(cols: list[tuple[str, str, bool]], row: tuple) -> dict[str, Any]:
    out = {}
    for (name, kind, _), v in zip(cols, row, strict=True):
        if v is None:
            continue
        out[name] = json.loads(v) if kind == "json" else bool(v) if kind == "bool" else (int(v) if kind == "real" and float(v).is_integer() else v)
    return out
