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
from typing import Annotated, Any

from pydantic import Field

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.automations import CATEGORIES, NO_FOLDER, default_category, folder_name
from tandem_brain.errors import CommandError
from tandem_brain.folders import ReadOnly, below
from tandem_brain.screen import FreefallScreenEngine
from tandem_brain.store import Store

_SCREEN_ENGINE = FreefallScreenEngine()
_LAST_STAGE_URL = ""

SCHEMAS = Path(__file__).parent / "schemas"
CONNECTOR_TOOLS = frozenset({"connect_app", "add_account"})
# What a registry tool reaches (A2, harness/fs_tools.reach): every other tool only reads or writes the local Store.
REACH = {"screen.find": "terminal", "screen.check": "terminal", "screen.act": "terminal", "screen.task": "terminal",
         "screen.windows": "terminal", "screen.screenshot": "terminal",
         "app.open": "terminal",
         "stage.open": "network", "browser.read_page": "network", "browser.click": "network", "browser.fill": "network",
         "connect_app": "network", "add_account": "network"}
# Tools that stay on this Mac (the store, the workspace files). A schema in neither list has no reach and is never
# given to a confined agent (CONTRACTS §18); test_phase3_m19_scope fails until it is declared here.
REACH.update(dict.fromkeys((
    "add_food", "add_guardrail", "add_invoice", "add_keyword", "add_subscription", "add_supplement", "add_triage_rule",
    "calendar.read", "calendar.update", "calendar.delete",
    "create_automation", "create_event", "create_file", "create_folder", "create_project", "draft_message",
    "export_accounting", "import_bank_csv", "import_health", "inbox.draft", "log_meal", "log_sleep", "log_vitals",
    "log_weight", "log_workout", "mail.assign_project", "mail.triage_batch", "save_week_template", "set_weekly_goals", "spawn_agent",
    "tasks.create", "tasks.list", "tasks.complete",
    "doc.create_pdf", "doc.create_docx", "doc.create_xlsx", "doc.create_pptx", "doc.read",
    "project.onboard",
    "workspace.list_projects", "workspace.list_cards", "workspace.list_updates", "workspace.list_runs", "workspace.search_files"), "local"))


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


def create_registry(
    store: Store,
    *,
    home: Path | None = None,
    cards: Any = None,
    publish_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> ToolRegistry:
    """Build the bound callables consumed by the in-process agent and /mcp."""
    _SCREEN_ENGINE.cards = cards
    schemas = load_schemas()
    functions = []
    for name, schema in schemas.items():
        sig = _signature(schema["inputSchema"])
        handler = _handler(name, store, schema, home=home, publish_event=publish_event)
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
        if spec.get("description"):
            annotation = Annotated[annotation, Field(description=spec["description"])]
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


def _handler(
    name: str,
    store: Store,
    schema: dict[str, Any],
    *,
    home: Path | None = None,
    publish_event: Callable[[str, dict[str, Any]], None] | None = None,
):
    signature = _signature(schema["inputSchema"])

    def call(*args: Any, **kwargs: Any) -> Any:
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        return _invoke(name, store, bound.arguments, home=home, publish_event=publish_event)

    return call


def _projects_root(store: Store, home: Path | None) -> tuple[Path | None, dict[str, str] | None]:
    """Resolve the active Second Brain projects root from Store settings or workspace settings.json."""
    sb = store.settings_get().get("secondBrain")
    if isinstance(sb, str) and sb.strip():
        sb = {"root": sb.strip(), "projects": sb.strip()}
    if not isinstance(sb, dict) or not str(sb.get("root") or "").strip():
        if home is not None:
            try:
                from tandem_brain.workspace import load as load_workspace
                sb = load_workspace(home).second_brain
            except Exception:
                sb = None
    if not isinstance(sb, dict) or not str(sb.get("root") or "").strip():
        return None, None
    raw_proj = str(sb.get("projects") or sb.get("root") or "").strip()
    if not raw_proj:
        return None, None
    root = Path(raw_proj).expanduser().resolve()
    return (root if root.is_dir() else None), sb


def _invoke(
    name: str,
    store: Store,
    args: dict[str, Any],
    *,
    home: Path | None = None,
    publish_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> Any:
    args = {key: value for key, value in args.items() if value is not None}  # left out, so the defaults below apply
    if name in CONNECTOR_TOOLS:
        return {"status": "not_connected", "tool": name}
    if name == "calendar.read":
        rows = store.read({"entity": "event"})
        start, end = args.get("start_day"), args.get("end_day")
        return [row for row in rows if (start is None or str(row.get("day", "")) >= start) and (end is None or str(row.get("day", "")) <= end)]
    if name == "calendar.update":
        eid = str(args["event_id"]).strip()
        rows = store.read({"entity": "event", "id": eid})
        if not rows:
            raise CommandError("not_found", f"No calendar event {eid}")
        patch: dict[str, Any] = {}
        if args.get("title") is not None: patch["title"] = str(args["title"]).strip()
        if args.get("day") is not None: patch["day"] = _int(args["day"])
        if args.get("start") is not None: patch["start"] = _hours(str(args["start"]))
        if args.get("duration_min") is not None: patch["dur"] = float(args["duration_min"])
        if args.get("category") is not None: patch["cat"] = str(args["category"]).strip()
        if not patch:
            raise CommandError("bad_args", "Provide at least one field to update")
        store.apply({"entity": "event", "op": "update", "id": eid, "data": patch}, by="agent")
        return store.read({"entity": "event", "id": eid})[0]
    if name == "calendar.delete":
        eid = str(args["event_id"]).strip()
        rows = store.read({"entity": "event", "id": eid})
        if not rows:
            raise CommandError("not_found", f"No calendar event {eid}")
        store.apply({"entity": "event", "op": "delete", "id": eid}, by="agent")
        return {"ok": True, "deleted": eid}
    if name == "tasks.create":
        title = str(args["title"]).strip()
        if not title:
            raise CommandError("bad_args", "Task title is required")
        tasks = list(store.settings_get().get("workspace.tasks") or [])
        item = {
            "id": _id(),
            "title": title,
            "due": str(args.get("due") or "").strip(),
            "project": str(args.get("project") or "").strip(),
            "notes": str(args.get("notes") or "").strip(),
            "status": "open",
            "createdAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        tasks.append(item)
        store.settings_set({"workspace.tasks": tasks}, by="agent")
        return item
    if name == "tasks.list":
        status = str(args.get("status") or "open").strip().lower()
        proj = str(args.get("project") or "").strip()
        tasks = list(store.settings_get().get("workspace.tasks") or [])
        filtered = [
            t for t in tasks
            if isinstance(t, dict)
            and (status in {"", "all"} or str(t.get("status") or "open").lower() == status)
            and (not proj or str(t.get("project") or "") == proj)
        ]
        return {"count": len(filtered), "tasks": filtered}
    if name == "tasks.complete":
        tid = str(args["task_id"]).strip()
        tasks = list(store.settings_get().get("workspace.tasks") or [])
        updated = None
        for t in tasks:
            if isinstance(t, dict) and t.get("id") == tid:
                t["status"] = "done"
                t["completedAt"] = datetime.now().astimezone().isoformat(timespec="seconds")
                updated = t
                break
        if updated is None:
            raise CommandError("not_found", f"No task {tid}")
        store.settings_set({"workspace.tasks": tasks}, by="agent")
        return updated
    if name == "app.open":
        import subprocess
        target = str(args["target"]).strip()
        app_name = str(args.get("app") or "").strip()
        if not target or "\0" in target or target.startswith("-"):
            raise CommandError("bad_args", "target is required and must not start with '-'")
        if app_name.startswith("-"):
            raise CommandError("bad_args", "app name must not start with '-'")
        if re.match(r"^(file|javascript|data|ssh|ftp|telnet):", target, re.IGNORECASE):
            raise CommandError("blocked", "Dangerous URL scheme blocked")
        if re.match(r"^https?://", target, re.IGNORECASE):
            cmd = ["open", *(["-a", app_name] if app_name else []), "--", target]
        else:
            if any(ch in target for ch in ("/", "\\", ":", ";", "|", "&", "`", "$")):
                raise CommandError("blocked", "Provide a plain app name or http/https URL")
            cmd = ["open", "-g", "-a", target]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        if proc.returncode != 0:
            raise CommandError("open_failed", proc.stderr.strip() or f"Could not open {target}")
        return {"ok": True, "opened": target, "app": app_name or target}
    if name == "inbox.draft":
        rows = store.read({"entity": "thread", "id": args["thread_id"]})
        if not rows:
            raise CommandError("not_found", f"No thread {args['thread_id']}")
        patch = {"draft": args["body"]}
        if args.get("subject") is not None:
            patch["subj"] = args["subject"]
        store.apply({"entity": "thread", "op": "update", "id": args["thread_id"], "data": patch}, by="agent")
        return store.read({"entity": "thread", "id": args["thread_id"]})[0]
    if name == "mail.triage_batch":
        offset = max(0, int(args.get("offset") or 0))
        limit = max(1, min(100, int(args.get("limit") or 25)))
        flt = str(args.get("filter") or "all").strip().lower()
        q = str(args.get("query") or "").strip().lower()
        all_rows = store.read({"entity": "thread"})
        filtered = []
        for row in all_rows:
            if flt == "unrouted" and row.get("route"):
                continue
            if flt == "priority" and int(row.get("score") or 0) < 40:
                continue
            if flt in {"gmail", "outlook"} and row.get("src") != flt:
                continue
            if q:
                hay = f"{row.get('from', '')} {row.get('subj', '')} {row.get('snip', '')}".lower()
                if q not in hay:
                    continue
            filtered.append(row)
        filtered.sort(key=lambda r: (int(r.get("score") or 0), str(r.get("time") or "")), reverse=True)
        batch = filtered[offset:offset + limit]
        projects = {p["id"]: p.get("name", p["id"]) for p in store.read({"entity": "project"})}
        clusters: dict[str, dict[str, Any]] = {}
        compact = []
        for r in batch:
            sender = str(r.get("from") or "")
            m = re.search(r"@([A-Za-z0-9.-]+)", sender)
            domain = m.group(1).lower() if m else (sender.split()[0].lower() if sender else "unknown")
            route = r.get("route")
            compact.append({
                "id": r["id"], "src": r.get("src"), "from": sender, "domain": domain,
                "subj": r.get("subj"), "time": r.get("time"), "score": r.get("score", 0),
                "route": route, "snip": str(r.get("snip") or "")[:180],
            })
            ckey = f"route:{route}" if route else f"domain:{domain}"
            bucket = clusters.setdefault(ckey, {
                "key": ckey, "domain": domain, "route": route,
                "existing_project": projects.get(route) if route else None,
                "count": 0, "sample_subjects": [], "thread_ids": [],
            })
            bucket["count"] += 1
            if len(bucket["sample_subjects"]) < 3 and r.get("subj"):
                bucket["sample_subjects"].append(str(r["subj"])[:80])
            bucket["thread_ids"].append(r["id"])
        return {
            "total": len(filtered),
            "offset": offset,
            "limit": limit,
            "has_more": (offset + limit) < len(filtered),
            "next_offset": (offset + limit) if (offset + limit) < len(filtered) else None,
            "projects": projects,
            "clusters": sorted(clusters.values(), key=lambda c: c["count"], reverse=True),
            "threads": compact,
        }
    if name == "mail.assign_project":
        project_id = str(args["project_id"]).strip()
        tids = [str(t).strip() for t in (args.get("thread_ids") or []) if str(t).strip()]
        if not project_id or not tids:
            raise CommandError("bad_args", "mail.assign_project requires project_id and at least one thread_id")
        updated = []
        for tid in tids:
            if store.read({"entity": "thread", "id": tid}):
                store.apply({"entity": "thread", "op": "update", "id": tid, "data": {"route": project_id}}, by="agent")
                updated.append(tid)
        rule = None
        kw = str(args.get("keyword") or "").strip()
        if kw:
            rule = _insert(store, "triage_rule", {"id": _id(), "kw": kw, "where": "subject or body", "w": 45, "route": project_id})
        return {"ok": True, "project_id": project_id, "assigned": len(updated), "thread_ids": updated, "rule": rule}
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
        return _insert(store, "message", {"id": _id(), "agent": "main", "day": date.today().isoformat(), "who": "main", "text": f"Draft to {args['to']} via {args['channel']}\n{args.get('subject', '')}\n{args['body']}"})
    if name == "add_triage_rule":
        return _insert(store, "triage_rule", {"id": _id(), "kw": args["keyword"], "where": args["where"], "w": _int(args["weight"]), "route": args["route"]})
    if name == "create_event":
        hop_to = args.get("hop_to")
        return _insert(store, "event", {"id": _id(), "att": _int(args.get("attendees") or 0), "src": "manual", "hopTo": [hop_to] if hop_to and hop_to != "None" else [], "wk": calendar_week(date.today()), "day": _int(args["day"]), "start": _hours(args["start"]), "dur": float(args["duration_min"]), "title": args["title"], "cat": args["category"], "hopIn": {"value": args["hop_in"]} if args.get("hop_in") else None})
    if name == "log_workout":
        day_idx = _int(args["day"])
        if not 0 <= day_idx <= 6:
            raise CommandError("bad_tool", "log_workout day must be 0 (Monday) to 6 (Sunday)")
        sport = str(args["sport"]).strip().lower()
        title = str(args["title"]).strip()
        dur = _int(args["duration_min"])
        norm_title = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9äöüß]+", " ", title.lower())).strip()
        if dur <= 0 and re.match(r"^(rest(\s+day)?|ruhetag|no\s+(time|workout|training))", norm_title):
            return {"skipped": True, "reason": "rest_day_not_logged"}
        raw_date = args.get("date")
        if isinstance(raw_date, str) and raw_date.strip():
            try:
                when = date.fromisoformat(raw_date.strip())
            except ValueError:
                raise CommandError("bad_tool", "log_workout date must be YYYY-MM-DD") from None
            when_iso = when.isoformat()
            day_idx = when.weekday()
        else:
            today = date.today()
            monday = today - timedelta(days=today.weekday())
            when_iso = (monday + timedelta(days=day_idx)).isoformat()
        row = {"done": bool(args.get("done", False)), "day": day_idx, "date": when_iso, "sport": sport, "title": title, "dur": dur}
        if args.get("exercises") is not None:
            norm_ex = []
            for item in args["exercises"]:
                if isinstance(item, (list, tuple)) and len(item) >= 4:
                    norm_ex.append(list(item[:6]))
                elif isinstance(item, dict) and item.get("name"):
                    sets = item.get("sets", 0)
                    reps = item.get("reps", 0)
                    kg = item.get("kg", item.get("weight_kg", item.get("weight", 0)))
                    entry = [str(item["name"]), sets, reps, kg]
                    if item.get("rpe") is not None:
                        entry.append(item["rpe"])
                        if item.get("prev") is not None or item.get("prev_kg") is not None:
                            entry.append(item.get("prev", item.get("prev_kg")))
                    norm_ex.append(entry)
                else:
                    raise CommandError("bad_tool", "Each exercise must be [name, sets, reps, kg] or an object with name")
            row["ex"] = norm_ex
        if args.get("distance_km") is not None: row["km"] = float(args["distance_km"])
        if args.get("rpe") is not None: row["rpe"] = _int(args["rpe"])
        # Deduplicate against existing workouts on the same date/sport so agents never create duplicate entries.
        for existing in store.read({"entity": "workout"}):
            ex_date = existing.get("date")
            same_day = (ex_date == when_iso) if ex_date else (existing.get("day") == day_idx)
            if not same_day or str(existing.get("sport") or "").strip().lower() != sport:
                continue
            ex_norm = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9äöüß]+", " ", str(existing.get("title") or "").lower())).strip()
            title_matches = (
                ex_norm == norm_title
                or (norm_title and ex_norm and (ex_norm.startswith(norm_title) or norm_title.startswith(ex_norm)))
            )
            is_plan_slot = str(existing.get("id") or "") == f"plan:{when_iso}"
            if not (title_matches or (is_plan_slot and not existing.get("done"))):
                continue
            if existing.get("done") and not row["done"]:
                return {**existing, "deduplicated": True}
            updated = store.apply({"entity": "workout", "op": "update", "id": existing["id"], "data": row}, by="agent")
            return {**(updated if isinstance(updated, dict) else {**existing, **row}), "deduplicated": True}
        row["id"] = _id()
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
        return _upsert(store, "fitness_goals", "week", values)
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
    if name == "doc.create_pdf":
        from tandem_brain.tools import documents as docs_mod
        res = docs_mod.create_pdf(
            store, home,
            project=str(args["project"]),
            title=str(args["title"]),
            subtitle=str(args.get("subtitle") or ""),
            sections=args.get("sections"),
            path=args.get("path"),
        )
        if publish_event is not None:
            publish_event("doc.created", res)
        return res
    if name == "doc.create_docx":
        from tandem_brain.tools import documents as docs_mod
        res = docs_mod.create_docx(
            store, home,
            project=str(args["project"]),
            title=str(args["title"]),
            subtitle=str(args.get("subtitle") or ""),
            sections=args.get("sections"),
            path=args.get("path"),
        )
        if publish_event is not None:
            publish_event("doc.created", res)
        return res
    if name == "doc.create_xlsx":
        from tandem_brain.tools import documents as docs_mod
        res = docs_mod.create_xlsx(
            store, home,
            project=str(args["project"]),
            title=str(args["title"]),
            sheets=args.get("sheets") or [],
            path=args.get("path"),
        )
        if publish_event is not None:
            publish_event("doc.created", res)
        return res
    if name == "doc.create_pptx":
        from tandem_brain.tools import documents as docs_mod
        res = docs_mod.create_pptx(
            store, home,
            project=str(args["project"]),
            title=str(args["title"]),
            slides=args.get("slides") or [],
            theme=str(args.get("theme") or "dark"),
            path=args.get("path"),
        )
        if publish_event is not None:
            publish_event("doc.created", res)
        return res
    if name == "doc.read":
        from tandem_brain.tools import documents as docs_mod
        return docs_mod.read_document(store, home, path=str(args["path"]), project=args.get("project"))
    if name == "workspace.search_files":
        from tandem_brain.tools import documents as docs_mod
        return docs_mod.search_files(store, home, query=str(args["query"]), project=args.get("project"), limit=int(args.get("limit") or 20))
    if name == "workspace.list_projects":
        q = str(args.get("query") or "").strip().casefold()
        projects_root, _sb = _projects_root(store, home)
        files = store.read({"entity": "project_file"})
        file_counts: dict[str, int] = {}
        for row in files:
            pid = str(row.get("project") or "")
            if pid and row.get("k") != "root":
                file_counts[pid] = file_counts.get(pid, 0) + 1
        out = []
        for proj in sorted(store.read({"entity": "project"}), key=lambda r: str(r.get("name") or r.get("id") or "").casefold()):
            pid = str(proj.get("id") or "")
            pname = str(proj.get("name") or pid)
            if q and q not in pid.casefold() and q not in pname.casefold():
                continue
            disk_path = ""
            if projects_root is not None:
                candidate = (projects_root / pname).resolve()
                if below(candidate, projects_root) is not None and candidate.is_dir():
                    disk_path = str(candidate)
            out.append({
                "id": pid,
                "name": pname,
                "mono": proj.get("mono") or pname[:2].upper(),
                "agent": proj.get("agent"),
                "keywords": proj.get("kw") or [],
                "path": disk_path,
                "file_count": file_counts.get(pid, 0),
            })
        return {"projects_root": str(projects_root) if projects_root else "", "count": len(out), "projects": out}
    if name == "workspace.list_cards":
        status = str(args.get("status") or "open").strip().lower()
        limit = max(1, min(100, int(args.get("limit") or 25)))
        rows = store.read({"entity": "card"})
        if status and status != "all":
            rows = [r for r in rows if str(r.get("status") or "").lower() == status]
        items = [{
            "id": r.get("id"),
            "status": r.get("status"),
            "kind": r.get("kind"),
            "src": r.get("src"),
            "title": r.get("title"),
            "goal": r.get("goal"),
            "why": r.get("why"),
            "to": r.get("to"),
            "tool": r.get("tool"),
            "project": r.get("project"),
        } for r in rows[:limit]]
        return {"status": status, "total": len(rows), "cards": items}
    if name == "workspace.list_updates":
        area = str(args.get("area") or "").strip().lower()
        limit = max(1, min(100, int(args.get("limit") or 20)))
        rows = store.read({"entity": "notification"})
        if area:
            rows = [r for r in rows if str(r.get("area") or "").lower() == area]
        rows = list(reversed(rows))[:limit]
        return {"count": len(rows), "updates": [{
            "id": r.get("id"),
            "area": r.get("area") or "system",
            "kind": r.get("kind"),
            "title": r.get("title"),
            "body": r.get("body"),
            "time": r.get("time"),
            "read": bool(r.get("read")),
        } for r in rows]}
    if name == "workspace.list_runs":
        agent_filter = str(args.get("agent") or "").strip()
        limit = max(1, min(100, int(args.get("limit") or 20)))
        rows = store.read({"entity": "run"})
        if agent_filter:
            rows = [r for r in rows if r.get("agent") == agent_filter]
        rows = list(reversed(rows))[:limit]
        return {"count": len(rows), "runs": [{
            "id": r.get("id"),
            "name": r.get("name"),
            "agent": r.get("agent"),
            "status": r.get("status"),
            "pct": r.get("pct"),
            "note": r.get("note"),
            "sandbox": r.get("sandbox"),
        } for r in rows]}
    if name == "project.onboard":
        from tandem_brain.cards import Cards
        from tandem_brain.workspace.project_onboarding import plan_project, prepare_card

        if home is None:
            raise CommandError("bad_state", "project.onboard requires a workspace home directory")
        plan = plan_project(
            home,
            str(args["name"]),
            project_type=str(args.get("project_type") or "code"),
            goal=str(args.get("goal") or ""),
            dirs=list(args["dirs"]) if args.get("dirs") else None,
            include_claude_import=bool(args.get("include_claude_import", True)),
        )
        card_id = prepare_card(Cards(home, store), plan)
        return {
            "status": "approval_required",
            "card_id": card_id,
            "slug": plan["slug"],
            "path": plan["path"],
            "files": list(plan["files"].keys()),
            "dirs": plan["dirs"],
        }
    if name == "create_project":
        pname = str(args["name"]).strip()
        if not pname or "/" in pname or "\\" in pname or pname in {".", ".."}:
            raise CommandError("bad_args", "Invalid project name")
        project_id = _slug(pname)
        projects_root, _sb = _projects_root(store, home)
        disk_path = str(args.get("path") or pname)
        if projects_root is not None:
            target = (projects_root / pname).resolve()
            if below(target, projects_root) is None:
                raise CommandError("scope_denied", "Project folder must stay inside the Second Brain projects directory")
            target.mkdir(parents=True, exist_ok=True)
            for sub in ("context", "research", "sources"):
                (target / sub).mkdir(exist_ok=True)
            agents_md = target / "AGENTS.md"
            if not agents_md.exists():
                agents_md.write_text(
                    f"# {pname}\n\n"
                    "Keep source evidence in `sources/` unchanged. Put working notes in `context/`, "
                    "research in `research/`, and follow project-specific instructions.\n",
                    encoding="utf-8",
                )
            disk_path = str(target)
        existing = store.read({"entity": "project", "id": project_id})
        if existing:
            project = existing[0]
        else:
            project = _insert(store, "project", {"id": project_id, "name": pname, "mono": pname[:2].upper(), "kw": args.get("keywords", [])})
            _insert(store, "project_file", {"id": _id(), "project": project_id, "path": disk_path, "k": "root"})
            if projects_root is not None:
                _insert(store, "project_file", {"id": _id(), "project": project_id, "path": "AGENTS.md", "k": "md", "t": (Path(disk_path) / "AGENTS.md").read_text(encoding="utf-8")})
        return {**project, "disk_path": disk_path}
    if name == "create_folder":
        project_id = str(args["project"]).strip()
        rel_path = str(args["path"]).strip().lstrip("/")
        if not rel_path or ".." in Path(rel_path).parts:
            raise CommandError("bad_args", "Folder path must be relative and cannot contain '..'")
        projects_root, sb = _projects_root(store, home)
        if projects_root is not None:
            proj = next((p for p in store.read({"entity": "project"}) if p.get("id") == project_id), None)
            if proj and proj.get("name"):
                proj_dir = (projects_root / str(proj["name"])).resolve()
                target = (proj_dir / rel_path).resolve()
                if below(target, proj_dir) is None:
                    raise CommandError("scope_denied", "Folder must stay inside the project directory")
                if ReadOnly(sb).locks(target):
                    raise CommandError("read_only", "sources/ is read-only")
                target.mkdir(parents=True, exist_ok=True)
        return _insert(store, "project_file", {"id": _id(), "project": project_id, "path": rel_path, "k": args["kind"]})
    if name == "create_file":
        project_id = str(args["project"]).strip()
        rel_path = str(args["path"]).strip().lstrip("/")
        if not rel_path or ".." in Path(rel_path).parts:
            raise CommandError("bad_args", "File path must be relative and cannot contain '..'")
        content = args.get("content") or ""
        projects_root, sb = _projects_root(store, home)
        if projects_root is not None:
            proj = next((p for p in store.read({"entity": "project"}) if p.get("id") == project_id), None)
            if proj and proj.get("name"):
                proj_dir = (projects_root / str(proj["name"])).resolve()
                target = (proj_dir / rel_path).resolve()
                if below(target, proj_dir) is None:
                    raise CommandError("scope_denied", "File must stay inside the project directory")
                if ReadOnly(sb).locks(target):
                    raise CommandError("read_only", "sources/ is read-only")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(str(content), encoding="utf-8")
        return _insert(store, "project_file", {"id": _id(), "project": project_id, "path": rel_path, "k": args["type"], "t": content})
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
    if name == "screen.windows":
        return _SCREEN_ENGINE.windows()
    if name == "screen.screenshot":
        return _SCREEN_ENGINE.screenshot(
            target=args.get("target") or "front",
            max_px=int(args.get("max_px") or 1024),
        )
    if name == "screen.find":
        res = _SCREEN_ENGINE.find(args.get("query") or "", target=args.get("target") or "front", limit=int(args.get("limit") or 8))
        if publish_event is not None and isinstance(res, dict):
            matches = res.get("matches") or res.get("controls") or []
            top = matches[0] if isinstance(matches, list) and matches and isinstance(matches[0], dict) else None
            if top:
                label = str(top.get("label") or top.get("title") or args.get("query") or "Ziel")
                bounds = top.get("bounds") or top.get("rect")
                publish_event("guide.draw", {
                    "style": "c3",
                    "bounds": bounds,
                    "label": label,
                    "controlId": top.get("id"),
                    "step": f"Tandem zeigt auf „{label}“ · kein Klick",
                })
        return res
    if name == "screen.check":
        return _SCREEN_ENGINE.check(
            goal=args.get("goal", ""),
            step=args.get("step", ""),
            target_label=args.get("target_label", ""),
            text=args.get("text", ""),
            mode=args.get("mode", "dry_run"),
        )
    if name == "screen.act":
        res = _SCREEN_ENGINE.act(
            action=args.get("action", "click"),
            target=args.get("target", "front"),
            target_label=args.get("target_label", ""),
            text=args.get("text", ""),
            control_id=args.get("control_id"),
            x=args.get("x"),
            y=args.get("y"),
            to_x=args.get("to_x"),
            to_y=args.get("to_y"),
            key=args.get("key", ""),
            direction=args.get("direction", "down"),
            seconds=args.get("seconds"),
            mode=args.get("mode", "dry_run"),
            approved=bool(args.get("approved", False)),
        )
        if publish_event is not None and isinstance(res, dict) and res.get("ok") and not res.get("dry_run"):
            label = str(args.get("target_label") or args.get("action") or "Ziel")
            publish_event("guide.confirm", {
                "style": "c3",
                "label": label,
                "step": f"Ziel „{label}“ geprüft → Aktion ausgeführt",
            })
        return res
    if name == "screen.task":
        return _SCREEN_ENGINE.run_task(
            goal=args.get("goal", ""),
            target=args.get("target", "front"),
            mode=args.get("mode", "dry_run"),
            steps=args.get("steps"),
            approved=bool(args.get("approved", False)),
        )
    if name == "stage.open":
        global _LAST_STAGE_URL
        mode = str(args.get("mode") or "briefing").strip().lower()
        raw_url = str(args.get("url") or "").strip()
        if mode == "browser" and raw_url and not raw_url.startswith(("http://", "https://")):
            if "." in raw_url:
                raw_url = "https://" + raw_url
            else:
                raw_url = f"https://www.google.com/search?q={raw_url}"
        if mode == "browser" and raw_url:
            _LAST_STAGE_URL = raw_url
        payload = {
            "ok": True,
            "mode": mode,
            "title": str(args.get("title") or mode.capitalize()),
            "url": raw_url,
            "video_path": str(args.get("video_path") or ""),
            "summary": str(args.get("summary") or ""),
            "voice_script": str(args.get("voice_script") or ""),
        }
        if publish_event is not None:
            publish_event("stage.open", payload)
        return payload
    if name == "browser.read_page":
        from tandem_brain.tools.web import _validate_public_url
        import httpx

        target_url = str(args.get("url") or _LAST_STAGE_URL or "").strip()
        if not target_url:
            return {"ok": False, "error": "No active Stage Browser URL. Pass a public http/https url or call stage.open(mode='browser', url=...) first."}
        if not target_url.startswith(("http://", "https://")):
            target_url = "https://" + target_url
        _validate_public_url(target_url)
        max_chars = max(500, min(20000, int(args.get("max_chars") or 6000)))
        try:
            r = httpx.get(target_url, headers={"User-Agent": "Tandem-StageBrowser/1.0"}, follow_redirects=True, timeout=12.0)
            html_body = r.text
        except Exception as exc:
            return {"ok": False, "url": target_url, "error": str(exc)}
        title_m = re.search(r"<title[^>]*>(.*?)</title>", html_body, re.I | re.S)
        page_title = re.sub(r"\s+", " ", title_m.group(1)).strip() if title_m else target_url
        links = []
        for lm in re.finditer(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', html_body, re.I | re.S):
            lbl = re.sub(r"<[^>]+>", "", lm.group(2))
            lbl = re.sub(r"\s+", " ", lbl).strip()
            if lbl and len(links) < 25:
                links.append({"text": lbl[:80], "href": lm.group(1)[:240]})
        cleaned = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", html_body)
        cleaned = re.sub(r"(?s)<[^>]+>", " ", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()[:max_chars]
        return {"ok": True, "url": str(r.url), "title": page_title, "text": cleaned, "links": links, "untrusted_web_data": True}
    if name == "browser.click":
        text_lbl = str(args.get("text") or "").strip()
        selector = str(args.get("selector") or "").strip()
        if not text_lbl and not selector:
            raise CommandError("bad_args", "browser.click requires text or selector")
        verdict = _SCREEN_ENGINE.gate.assess(action="click", target="stage-browser", target_label=text_lbl or selector, mode="drive", approved=bool(args.get("approved")))
        if not verdict.allowed:
            card = None
            if verdict.requires_approval and _SCREEN_ENGINE.cards is not None and hasattr(_SCREEN_ENGINE.cards, "prepare"):
                card = _SCREEN_ENGINE.cards.prepare({
                    "kind": "action", "app": "tandem", "cta": "Approve browser click",
                    "tool": "browser.click", "title": f"Browser click: {text_lbl or selector}",
                    "goal": f"Click '{text_lbl or selector}' in Stage Browser", "why": verdict.reason,
                    "fields": {"text": text_lbl, "selector": selector},
                })
            return {"ok": False, "blocked": True, **verdict.to_dict(), **({"card": card} if card else {})}
        payload = {"ok": True, "action": "click", "text": text_lbl, "selector": selector}
        if publish_event is not None:
            publish_event("browser.dom", payload)
        return payload
    if name == "browser.fill":
        field = str(args.get("field") or "").strip()
        value = str(args.get("value") or "")
        if not field:
            raise CommandError("bad_args", "browser.fill requires field")
        if re.search(r"passw|secret|pin|cvv|card\s*num", field, re.I):
            return {"ok": False, "blocked": True, "error": "Password and payment fields are never filled automatically."}
        payload = {"ok": True, "action": "fill", "field": field, "value": value}
        if publish_event is not None:
            publish_event("browser.dom", payload)
        return payload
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
