"""One tool registry shared by in-process agents and MCP (CONTRACTS §4)."""

from __future__ import annotations

import csv
import inspect
import io
import json
import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.automations import CATEGORIES, NO_FOLDER, default_category, folder_name
from tandem_brain.errors import CommandError
from tandem_brain.screen import FreefallScreenEngine
from tandem_brain.store import Store

_SCREEN_ENGINE = FreefallScreenEngine()

SCHEMAS = Path(__file__).parent / "schemas"
CONNECTOR_TOOLS = frozenset({"connect_app", "add_account"})
# What a registry tool reaches (A2, harness/fs_tools.reach): every other tool only reads or writes the local Store.
REACH = {"screen.find": "terminal", "screen.check": "terminal", "screen.act": "terminal", "screen.task": "terminal",
         "stage.open": "network", "connect_app": "network", "add_account": "network"}
# Tools that stay on this Mac (the store, the workspace files). A schema in neither list has no reach and is never
# given to a confined agent (CONTRACTS §18); test_phase3_m19_scope fails until it is declared here.
REACH.update(dict.fromkeys((
    "add_food", "add_guardrail", "add_invoice", "add_keyword", "add_subscription", "add_supplement", "add_triage_rule",
    "calendar.read", "create_automation", "create_event", "create_file", "create_folder", "create_project", "draft_message",
    "export_accounting", "import_bank_csv", "import_health", "inbox.draft", "log_meal", "log_sleep", "log_vitals",
    "log_weight", "log_workout", "save_week_template", "set_weekly_goals", "spawn_agent"), "local"))


@dataclass(frozen=True)
class ToolRegistry:
    """The same function objects and schema records are consumed by every tool transport."""

    functions: tuple[Any, ...]
    schemas: dict[str, dict[str, Any]]

    def listing(self, allowed: set[str] | frozenset[str] | None = None) -> list[dict[str, Any]]:
        names = self.schemas.keys() if allowed is None else self.schemas.keys() & allowed
        return [self.schemas[name] for name in sorted(names)]

    def functions_for(self, allowed: set[str] | frozenset[str] | None = None) -> tuple[Any, ...]:
        if allowed is None:
            return self.functions
        return tuple(fn for fn in self.functions if fn.__name__ in allowed)


def load_schemas(folder: Path = SCHEMAS) -> dict[str, dict[str, Any]]:
    schemas: dict[str, dict[str, Any]] = {}
    for path in sorted(folder.glob("*.json")):
        schema = json.loads(path.read_text())
        name = schema.get("name")
        if path.stem != name or name in schemas:
            raise ValueError(f"Schema name must be unique and match filename: {path.name}")
        schemas[name] = schema
    return schemas


def create_registry(store: Store) -> ToolRegistry:
    """Build the bound callables consumed by the in-process agent and /mcp."""
    schemas = load_schemas()
    functions = []
    for name, schema in schemas.items():
        sig = _signature(schema["inputSchema"])
        handler = _handler(name, store, schema)
        handler.__name__ = name
        handler.__qualname__ = name
        handler.__doc__ = schema["description"]
        handler.__signature__ = sig
        handler.tandem_reach = REACH.get(name)
        handler.__annotations__ = {
            **{param.name: param.annotation for param in sig.parameters.values()},
            "return": Any,
        }
        functions.append(handler)
    return ToolRegistry(tuple(functions), schemas)


def _signature(schema: dict[str, Any]) -> inspect.Signature:
    required = set(schema["required"])
    params = []
    ordered = [*schema["required"], *(name for name in schema["properties"] if name not in required)]
    for name in ordered:
        spec = schema["properties"][name]
        annotation = _annotation(spec)
        params.append(inspect.Parameter(name, inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=annotation, default=inspect.Parameter.empty if name in required else None))
    return inspect.Signature(params, return_annotation=Any)


def _annotation(spec: dict[str, Any]) -> Any:
    kind = spec["type"]
    if kind == "array":
        item = spec.get("items", {})
        return list[str] if item.get("type") == "string" else list[dict[str, Any]]
    if kind == "object":
        values = spec.get("additionalProperties", {})
        return dict[str, str] if values.get("type") == "string" else dict[str, Any]
    return {"string": str, "integer": int, "number": float, "boolean": bool}[kind]


def _handler(name: str, store: Store, schema: dict[str, Any]):
    signature = _signature(schema["inputSchema"])

    def call(*args: Any, **kwargs: Any) -> Any:
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        return _invoke(name, store, bound.arguments)

    return call


def _invoke(name: str, store: Store, args: dict[str, Any]) -> Any:
    if name in CONNECTOR_TOOLS:
        return {"status": "not_connected", "tool": name}
    if name == "calendar.read":
        rows = store.read({"entity": "event"})
        start, end = args.get("start_day"), args.get("end_day")
        return [row for row in rows if (start is None or str(row.get("day", "")) >= start) and (end is None or str(row.get("day", "")) <= end)]
    if name == "inbox.draft":
        rows = store.read({"entity": "thread", "id": args["thread_id"]})
        if not rows:
            raise CommandError("not_found", f"No thread {args['thread_id']}")
        patch = {"draft": args["body"]}
        if args.get("subject") is not None:
            patch["subj"] = args["subject"]
        store.apply({"entity": "thread", "op": "update", "id": args["thread_id"], "data": patch}, by="agent")
        return store.read({"entity": "thread", "id": args["thread_id"]})[0]
    if name == "export_accounting":
        stream = io.StringIO(newline="")
        writer = csv.writer(stream)
        writer.writerow(["vendor", "amount", "date", "due", "category", "tax_deductible", "status"])
        for row in store.read({"entity": "invoice"}):
            writer.writerow([row["vendor"], row["amt"], row["date"], row["due"], row["cat"], str(row["tax"]).lower(), row["status"]])
        return {"filename": f"accounting-{_slug(args['period'])}.csv", "mime_type": "text/csv", "content": stream.getvalue()}
    if name == "spawn_agent":
        return _insert(store, "agent", {"id": _slug(args["name"]), "name": args["name"], "role": args["role"], "model": args["model"], "av": "AG", "scopes": args.get("scopes", []), "sandbox": args["sandbox_policy"], "color": args.get("avatar")})
    if name == "draft_message":
        return _insert(store, "message", {"id": _id(), "agent": "main", "day": date.today().isoformat(), "who": "assistant", "text": f"Draft to {args['to']} via {args['channel']}\n{args.get('subject', '')}\n{args['body']}"})
    if name == "add_triage_rule":
        return _insert(store, "triage_rule", {"id": _id(), "kw": args["keyword"], "where": args["where"], "w": _int(args["weight"]), "route": args["route"]})
    if name == "create_event":
        hop_to = args.get("hop_to")
        return _insert(store, "event", {"id": _id(), "att": _int(args.get("attendees") or 0), "src": "manual", "hopTo": [hop_to] if hop_to and hop_to != "None" else [], "wk": calendar_week(date.today()), "day": _int(args["day"]), "start": _hours(args["start"]), "dur": float(args["duration_min"]), "title": args["title"], "cat": args["category"], "hopIn": {"value": args["hop_in"]} if args.get("hop_in") else None})
    if name == "log_workout":
        row = {"id": _id(), "done": bool(args.get("done", False)), "day": _int(args["day"]), "sport": args["sport"], "title": args["title"], "dur": _int(args["duration_min"])}
        if args.get("exercises") is not None: row["ex"] = args["exercises"]
        if args.get("distance_km") is not None: row["km"] = float(args["distance_km"])
        if args.get("rpe") is not None: row["rpe"] = _int(args["rpe"])
        return _insert(store, "workout", row)
    if name == "log_meal":
        items = args.get("items") or ([{"food": args.get("food"), "grams": args.get("grams", 100)}] if args.get("food") else [])
        if not items:
            raise CommandError("bad_tool", "log_meal needs at least one food item")
        return [_insert(store, "meal_item", {"id": _id(), "meal": args["meal"], "food": item["food"], "g": _int(item["grams"])}) for item in items]
    if name == "add_food":
        return _insert(store, "food", {"id": _slug(args["name"]), "name": args["name"], "kcal": _int(args["kcal"]), "p": float(args["protein"]), "c": float(args["carbs"]), "f": float(args["fat"])})
    if name == "save_week_template":
        return _insert(store, "workout_template", {"id": _id(), "name": args["name"], "d": args.get("week") or date.today().strftime("%G-W%V"), "used": "New"})
    if name == "set_weekly_goals":
        values = {"sessions": args["sessions"], "km": args["distance_km"], "vol": args["volume_kg"], "min": args["active_min"], "protein": args["protein_g"]}
        return _upsert(store, "fitness_goals", "weekly", values)
    if name == "log_weight":
        row = _health_row(store)
        return _upsert(store, "health", "today", {"weight": [*row["weight"][-6:], float(args["kg"])]})
    if name == "add_supplement":
        dose = f" {args['dose']}" if args.get("dose") else ""
        return _insert(store, "supplement", {"id": _id(), "name": (args["name"] + dose).strip(), "on": False})
    if name in {"log_sleep", "log_vitals"}:
        today = date.today()
        if name == "log_sleep":
            try:
                bed = datetime.combine(today, time.fromisoformat(args["bedtime"]))
                wake = datetime.combine(today, time.fromisoformat(args["wake_time"]))
            except ValueError:
                raise CommandError("bad_tool", "Enter bedtime and wake time as HH:MM") from None
            if bed > wake:
                bed -= timedelta(days=1)
            values = {"bed_at": bed.astimezone().isoformat(), "wake_at": wake.astimezone().isoformat(),
                      "sleep_min": int((wake - bed).total_seconds() // 60), "raw": {"quality_1_5": args["quality_1_5"]}}
        else:
            values = {key: args[key] for key in ("hrv_ms", "steps") if args.get(key) is not None}
            if args.get("resting_hr") is not None:
                values["rhr_bpm"] = _int(args["resting_hr"])
            if not values:
                raise CommandError("bad_tool", "log_vitals needs at least one measurement")
        _health_row(store)
        if "steps" in values:
            values["steps"] = _int(values["steps"])
            _upsert(store, "health", "today", {"steps": values["steps"]})
        return _upsert(store, "health_daily", f"manual:{today}", {
            "date": today.isoformat(), "source": "manual", "synced_at": datetime.now().astimezone().isoformat(), **values})
    if name == "import_health":
        return _import_health(store, args["file"], args["format"], args.get("mapping", {}))
    if name == "add_guardrail":
        return _insert(store, "guardrail", {"id": _id(), "n": f"{args['metric']} {args['operator']} {args['value']}", "c": f"{args['metric']} {args['operator']} {args['value']}", "a": args["action"], "on": True})
    if name == "add_invoice":
        return _insert(store, "invoice", {"id": _id(), "vendor": args["vendor"], "src": args.get("file") or "manual", "amt": float(args["amount"]), "date": args["date"], "due": args.get("due") or "", "cat": args["category"], "tax": bool(args["tax_deductible"]), "status": "open"})
    if name == "add_subscription":
        return _insert(store, "subscription", {"id": _id(), "n": args["name"], "price": float(args["price"]), "cyc": args["cycle"], "next": args["next_renewal"]})
    if name == "import_bank_csv":
        return _import_bank_csv(store, args["file"], args.get("mapping", {}))
    if name == "create_project":
        project_id = _slug(args["name"])
        project = _insert(store, "project", {"id": project_id, "name": args["name"], "mono": args["name"][:2].upper(), "kw": args.get("keywords", [])})
        _insert(store, "project_file", {"id": _id(), "project": project_id, "path": args["path"], "k": "root"})
        return project
    if name == "create_folder":
        return _insert(store, "project_file", {"id": _id(), "project": args["project"], "path": args["path"], "k": args["kind"]})
    if name == "create_file":
        return _insert(store, "project_file", {"id": _id(), "project": args["project"], "path": args["path"], "k": args["type"], "t": args.get("content")})
    if name == "add_keyword":
        return _insert(store, "triage_rule", {"id": _id(), "kw": args["keyword"], "where": "subject or body", "w": _int(args["weight"]), "route": args["project"]})
    if name == "create_automation":
        # §23. In the brain this tool is replaced by Automations.agent_tool (model offered, folder exists, armed). This
        # store-only fallback keeps the same folder rule; its rows have no model and so are never scheduled.
        category = args.get("category") or default_category(args["trigger"])
        if category not in CATEGORIES:
            raise CommandError("bad_args", f"category must be one of {', '.join(CATEGORIES)}")
        box = NO_FOLDER
        project = args.get("project") or None
        if project:
            found = store.read({"entity": "project", "id": project})
            name_ok = folder_name(found[0].get("name")) if found else None
            if not name_ok:
                raise CommandError("unknown_project", f"No project folder for {project}")
            box = f"read: {name_ok}/ · write: {name_ok}/research/"
        return _insert(store, "automation", {"id": _id(), "n": args["name"], "tk": args["trigger"], "tl": args.get("detail") or "", "act": args["action"], "ap": args["approval"], "box": box, "last": "Never", "on": True,
                                             "category": category, "project": project})
    if name == "screen.find":
        return _SCREEN_ENGINE.find(args.get("query", ""), target=args.get("target", "front"), limit=int(args.get("limit", 8)))
    if name == "screen.check":
        return _SCREEN_ENGINE.check(
            goal=args.get("goal", ""),
            step=args.get("step", ""),
            target_label=args.get("target_label", ""),
            text=args.get("text", ""),
            mode=args.get("mode", "dry_run"),
        )
    if name == "screen.act":
        return _SCREEN_ENGINE.act(
            action=args.get("action", "click"),
            target=args.get("target", "front"),
            target_label=args.get("target_label", ""),
            text=args.get("text", ""),
            control_id=args.get("control_id"),
            key=args.get("key", ""),
            direction=args.get("direction", "down"),
            mode=args.get("mode", "dry_run"),
            approved=bool(args.get("approved", False)),
        )
    if name == "screen.task":
        return _SCREEN_ENGINE.run_task(
            goal=args.get("goal", ""),
            target=args.get("target", "front"),
            mode=args.get("mode", "dry_run"),
            steps=args.get("steps"),
            approved=bool(args.get("approved", False)),
        )
    if name == "stage.open":
        mode = str(args.get("mode") or "briefing").strip().lower()
        return {
            "ok": True,
            "mode": mode,
            "title": str(args.get("title") or mode.capitalize()),
            "url": str(args.get("url") or ""),
            "video_path": str(args.get("video_path") or ""),
            "summary": str(args.get("summary") or ""),
            "voice_script": str(args.get("voice_script") or ""),
        }
    raise CommandError("unknown_tool", f"No tool {name}")


def _insert(store: Store, entity: str, data: dict[str, Any]) -> dict[str, Any]:
    event = store.apply({"entity": entity, "op": "insert", "data": data}, by="agent")
    return store.read({"entity": entity, "id": event["id"]})[0]


def _upsert(store: Store, entity: str, row_id: str, values: dict[str, Any]) -> dict[str, Any]:
    if store.read({"entity": entity, "id": row_id}):
        store.apply({"entity": entity, "op": "update", "id": row_id, "data": values}, by="agent")
    else:
        _insert(store, entity, {"id": row_id, **values})
    return store.read({"entity": entity, "id": row_id})[0]


def _health_row(store: Store) -> dict[str, Any]:
    row = store.read({"entity": "health", "id": "today"})
    if row:
        return row[0]
    return _insert(store, "health", _empty_health())


def _existing_health(store: Store) -> dict[str, Any]:
    row = store.read({"entity": "health", "id": "today"})
    return row[0] if row else _empty_health()


def _empty_health() -> dict[str, Any]:
    return {"id": "today", "watch": False, "sleep7": [], "sleepDays": [], "stages": [], "bed7": [], "weight": [], "water": 0, "waterGoal": 12, "steps": 0, "mood": 0}


def _import_health(store: Store, content: str, format_name: str, mapping: dict[str, Any]) -> dict[str, Any]:
    """Import JSON health rows or CSV columns supplied as content; never opens an agent-provided path."""
    try:
        if format_name.lower() == "csv":
            reader = csv.DictReader(io.StringIO(content))
            entries = list(reader)
            if not entries:
                raise ValueError("CSV contains no records")
            rows = {target: [entry[source] for entry in entries if source in entry] for target, source in mapping.items()}
            if not rows:
                raise ValueError("mapping needs supported health columns")
            values = _existing_health(store)
            patch = {}
            for key, items in rows.items():
                if key == "steps": patch[key] = _int(items[-1])
                elif key in {"weight", "sleepDays", "sleep7", "stages", "bed7"}:
                    patch[key] = [*values.get(key, []), *items]
            if not patch:
                raise ValueError("mapping has no supported health fields")
        else:
            decoded = json.loads(content)
            if not isinstance(decoded, dict):
                raise ValueError("health JSON must be an object")
            values = _existing_health(store)
            allowed = {"sleep7", "sleepDays", "stages", "bed7", "weight", "water", "waterGoal", "steps", "mood", "watch"}
            patch = {key: value for key, value in decoded.items() if key in allowed}
            if not patch:
                raise ValueError("health JSON contains no supported fields")
            for key in {"sleep7", "sleepDays", "stages", "bed7", "weight"} & patch.keys():
                patch[key] = [*values.get(key, []), *patch[key]]
    except (ValueError, TypeError, json.JSONDecodeError) as error:
        raise CommandError("bad_import", f"Cannot import health content: {error}") from None
    if store.read({"entity": "health", "id": "today"}):
        store.apply({"entity": "health", "op": "update", "id": "today", "data": patch}, by="agent")
    else:
        store.apply({"entity": "health", "op": "insert", "data": {**_empty_health(), **patch}}, by="agent")
    return store.read({"entity": "health", "id": "today"})[0]


def _import_bank_csv(store: Store, content: str, mapping: dict[str, Any]) -> list[dict[str, Any]]:
    """Import invoice rows from provided CSV content and an explicit destination-to-column mapping."""
    fields = {"vendor", "amount", "date", "due", "category", "tax_deductible"}
    try:
        reader = csv.DictReader(io.StringIO(content))
        entries = list(reader)
        if not entries:
            raise ValueError("CSV contains no records")
        columns = {key: mapping.get(key, key) for key in fields}
        rows = []
        for entry in entries:
            vendor = entry[columns["vendor"]]
            row_date = entry[columns["date"]]
            row = {"id": _id(), "vendor": vendor, "src": "bank-csv", "amt": float(entry[columns["amount"]]), "date": row_date, "due": entry.get(columns["due"], ""), "cat": entry.get(columns["category"], "Imported"), "tax": entry.get(columns["tax_deductible"], "false").lower() in {"1", "true", "yes"}, "status": "imported"}
            rows.append(row)
        return [_insert(store, "invoice", row) for row in rows]
    except (KeyError, ValueError, TypeError, csv.Error) as error:
        raise CommandError("bad_import", f"Cannot import bank CSV content: {error}") from None


def _id() -> str:
    return "t_" + uuid.uuid4().hex[:12]


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-") or _id()


def _hours(value: str) -> float:
    hour, minute = value.split(":", 1)
    return int(hour) + int(minute) / 60


def _int(value: Any) -> int:
    return int(float(value))
