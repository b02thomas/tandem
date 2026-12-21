"""T5.3: committed prototype schemas, Store-backed handlers and connector boundary."""

import pytest
from jsonschema import Draft202012Validator

from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry, load_schemas


@pytest.fixture
def store():
    value = Store(":memory:")
    yield value
    value.close()


def handlers(store):
    return {fn.__name__: fn for fn in create_registry(store).functions}


def test_all_committed_tool_schemas_are_valid_and_match_callable_inputs(store):
    registry = create_registry(store)
    assert len(registry.schemas) == 57
    assert {"workspace.list_projects", "workspace.list_cards", "workspace.list_updates", "workspace.list_runs",
            "workspace.search_files", "doc.create_pdf", "doc.create_docx", "doc.create_xlsx", "doc.create_pptx", "doc.read",
            "project.onboard",
            "screen.windows", "screen.screenshot", "browser.read_page", "browser.click", "browser.fill",
            "app.open", "calendar.update", "calendar.delete", "tasks.create", "tasks.list", "tasks.complete"} <= set(registry.schemas)
    by_name = {fn.__name__: fn for fn in registry.functions}
    for name, schema in registry.schemas.items():
        Draft202012Validator.check_schema(schema["inputSchema"])
        properties = schema["inputSchema"]["properties"]
        sample = {key: sample_value(spec) for key, spec in properties.items() if key in schema["inputSchema"]["required"]}
        Draft202012Validator(schema["inputSchema"]).validate(sample)
        assert name == by_name[name].__name__
        assert set(properties) == set(inspect_properties(by_name[name]))


def sample_value(spec):
    kind = spec["type"]
    if kind == "string": return "sample"
    if kind == "integer": return 1
    if kind == "number": return 1.5
    if kind == "boolean": return True
    if kind == "array": return []
    if kind == "object": return {}
    raise AssertionError(kind)


def inspect_properties(fn):
    import inspect

    return inspect.signature(fn).parameters


WRITE_CASES = [
    ("add_food", {"name": "food", "kcal": 100, "protein": 5, "carbs": 12, "fat": 2}, "food"),
    ("add_guardrail", {"metric": "Sleep h", "operator": "<", "value": 6, "action": "remind"}, "guardrail"),
    ("add_invoice", {"vendor": "Vendor", "amount": 12.5, "date": "2026-12-12", "category": "Software", "tax_deductible": True, "file": "receipt.pdf"}, "invoice"),
    ("add_keyword", {"project": "Steve", "keyword": "deadline", "weight": "20"}, "triage_rule"),
    ("add_subscription", {"name": "Service", "price": 10.0, "cycle": "mo", "next_renewal": "2027-01-01"}, "subscription"),
    ("add_supplement", {"name": "Zink", "dose": "25 mg", "time": "Morning"}, "supplement"),
    ("add_triage_rule", {"keyword": "urgent", "where": "subject", "weight": "40", "route": "Verein"}, "triage_rule"),
    ("create_automation", {"name": "Friday check", "trigger": "schedule", "action": "reminder", "approval": "Always ask", "sandbox_policy": "read-only"}, "automation"),
    ("create_event", {"title": "Review", "day": 2, "start": "16:00", "duration_min": 60, "category": "work"}, "event"),
    ("create_file", {"project": "Steve", "path": "_research/note.md", "type": "md", "content": "Hello"}, "project_file"),
    ("create_folder", {"project": "Steve", "path": "_research/new/", "kind": "Markdown"}, "project_file"),
    ("create_project", {"name": "Demo", "path": "/tmp/demo", "keywords": ["demo"]}, "project"),
    ("draft_message", {"channel": "gmail", "to": "test@example.com", "subject": "Hello", "body": "Draft"}, "message"),
    ("import_bank_csv", {"file": "vendor,amount,date\nCafe,5.50,2026-12-10\n", "mapping": {}}, "invoice"),
    ("import_health", {"file": '{"steps": 1000}', "format": "JSON", "mapping": {}}, "health"),
    ("log_meal", {"meal": "Lunch", "items": [{"food": "rice", "grams": 120}]}, "meal_item"),
    ("log_sleep", {"bedtime": "23:00", "wake_time": "07:00", "quality_1_5": 4}, "health"),
    ("log_vitals", {"steps": 1200}, "health"),
    ("log_weight", {"kg": 78.1, "date": "2026-12-12"}, "health"),
    ("log_workout", {"day": 2, "sport": "run", "title": "Easy run", "duration_min": 30, "distance_km": 5.2}, "workout"),
    ("save_week_template", {"name": "Mixed week"}, "workout_template"),
    ("set_weekly_goals", {"sessions": 4, "distance_km": 20, "volume_kg": 10000, "active_min": 250, "protein_g": 140}, "fitness_goals"),
    ("spawn_agent", {"name": "Researcher", "role": "Research", "model": "codex", "avatar": "R", "scopes": ["Projects"], "sandbox_policy": "read-only"}, "agent"),
]


@pytest.mark.parametrize(("name", "args", "entity"), WRITE_CASES)
def test_data_tools_write_through_store(store, name, args, entity):
    seen = []
    store.subscribe(seen.append)
    result = handlers(store)[name](**args)
    assert seen and all(event["by"] == "agent" for event in seen)
    assert store.read({"entity": entity})
    if name == "create_project":
        assert store.read({"entity": "project_file"})[0]["path"] == "/tmp/demo"
    assert result


def test_calendar_read_is_read_only_and_inbox_draft_saves_without_sending(store):
    events = []
    store.subscribe(events.append)
    thread = {"id": "t-1", "unread": True, "src": "gmail", "from": "A", "time": "09:00", "subj": "Question", "snip": "Hello", "body": "Hello", "why": [], "score": 1}
    store.apply({"entity": "thread", "op": "insert", "data": thread})
    events.clear()
    tools = handlers(store)
    assert tools["calendar.read"]() == []
    assert events == []
    result = tools["inbox.draft"]("t-1", "Answer", "Re: Question")
    assert result["draft"] == "Answer" and result["subj"] == "Re: Question"
    assert events == [{"entity": "thread", "id": "t-1", "by": "agent"}]


@pytest.mark.parametrize("name,args", [("connect_app", {"app_id": "gmail"}), ("add_account", {"app_id": "gmail", "label": "Work"})])
def test_connector_tools_report_disconnected_until_m8(store, name, args):
    assert handlers(store)[name](**args) == {"status": "not_connected", "tool": name}


def test_export_accounting_returns_a_downloadable_file_payload(store):
    tool = handlers(store)["export_accounting"]
    result = tool("Q4 2026", "DATEV CSV")
    assert result["filename"].endswith(".csv")
    assert result["mime_type"] == "text/csv"
    assert result["content"].startswith("vendor,amount,date,due,category,tax_deductible,status\r\n")


def test_log_workout_deduplicates_skips_rest_days_and_preserves_done(store):
    tools = handlers(store)
    log_workout = tools["log_workout"]
    # Calling twice for the same date, sport, and matching title must update in place, not duplicate.
    first = log_workout(day=1, date="2026-12-22", sport="strength", title="Full-Body Strength A", duration_min=60)
    second = log_workout(day=1, date="2026-12-22", sport="strength", title="Full-body strength", duration_min=45)
    assert second.get("deduplicated") is True
    assert second["id"] == first["id"]
    assert len(store.read({"entity": "workout"})) == 1
    assert store.read({"entity": "workout"})[0]["dur"] == 45

    # Completed workouts must not be overwritten by planned duplicates.
    store.apply({"entity": "workout", "op": "update", "id": first["id"], "data": {"done": True}}, by="you")
    third = log_workout(day=1, date="2026-12-22", sport="strength", title="Full-Body Strength A", duration_min=30, done=False)
    assert third.get("deduplicated") is True
    assert store.read({"entity": "workout"})[0]["done"] is True
    assert store.read({"entity": "workout"})[0]["dur"] == 45

    # 0-minute rest days must not be inserted as workouts.
    skipped = log_workout(day=1, date="2026-12-22", sport="mobility", title="Rest day — no time for sports", duration_min=0)
    assert skipped == {"skipped": True, "reason": "rest_day_not_logged"}
    assert len(store.read({"entity": "workout"})) == 1


def test_set_weekly_goals_uses_week_id(store):
    tools = handlers(store)
    tools["set_weekly_goals"](sessions=4, distance_km=20, volume_kg=10000, active_min=250, protein_g=140)
    assert store.read({"entity": "fitness_goals", "id": "week"})[0]["sessions"] == 4


def test_health_tools_share_the_manual_day_and_numeric_weights(store):
    tools = handlers(store)
    for kg in (80, 81):
        tools["log_weight"](kg=kg, date="2026-12-16")
    tools["log_sleep"](bedtime="23:00", wake_time="07:00", quality_1_5=4)
    tools["log_vitals"](steps=1200, resting_hr=55)
    assert store.read({"entity": "health", "id": "today"})[0]["weight"] == [80, 81]
    day, = store.read({"entity": "health_daily"})
    assert (day["source"], day["sleep_min"], day["steps"], day["rhr_bpm"]) == ("manual", 480, 1200, 55)
