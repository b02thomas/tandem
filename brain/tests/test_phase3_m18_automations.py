"""T18.5 Automations v2 (CONTRACTS §23): create with category/folder/model, the folder as the run's scope, the exact
stored model or a visible failure, run now, toggle, suggestions accepted into a chosen folder, the scheduled route."""

import asyncio
import json
from datetime import datetime

import pytest

from tandem_brain.automations import Automations, next_due
from tandem_brain.errors import CommandError
from tandem_brain.harness import Harness
from tandem_brain.store import Store

MODEL = "anthropic:claude-sonnet-5-5"
SEEN: list[dict] = []


class Models:
    def chat_model(self, model_id):
        return f"model:{model_id}"


class ProbeAdapter:
    """Tries the three writes the ticket names through the scope the runner hands over, and records the model."""

    def __init__(self, *, agent, scope, **_kwargs):
        self.agent, self.scope = agent, scope

    async def events(self, task, thread_id, *, resume=None):
        project = self.scope.read_roots[0] if self.scope.read_roots else None
        outcome = {"model": self.agent.get("model"), "task": task, "writes": {}}
        for rel in ("research/x.md", "context/x.md", "sources/x.pdf"):
            try:
                self.scope.write(project / rel, "probe")
                outcome["writes"][rel] = "ok"
            except CommandError as error:
                outcome["writes"][rel] = error.code
        SEEN.append(outcome)
        yield {"kind": "result", "data": {"text": "wrote research/x.md"}}


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    SEEN.clear()
    home = tmp_path / "Tandem"
    (home / "Data").mkdir(parents=True)
    (home / "Harnesses" / "probe").mkdir(parents=True)
    (home / "Harnesses" / "probe" / "HARNESS.toml").write_text('name = "Probe"\nadapter = "probe"\n')
    (home / "Agents" / "main").mkdir(parents=True)
    (home / "Agents" / "main" / "AGENT.md").write_text("---\nname: Main\nharness: probe\nmodel: test:model\n---\nMain.\n")
    brain = tmp_path / "Brain"
    for slot in ("context", "research", "sources"):
        (brain / "Verein" / slot).mkdir(parents=True)
    (brain / "Verein" / "sources" / "x.pdf").write_text("original")
    located = {"secondBrain": {"root": str(brain), "projects": str(brain)}}
    (home / "Data" / "settings.json").write_text(json.dumps(located))  # where senses keeps it; the scope reads it here
    store = Store(":memory:")
    store.settings_set(located)
    store.apply({"entity": "project", "op": "insert", "data": {"id": "verein", "name": "Verein", "mono": "VE", "kw": ["Verein"]}})
    harness = Harness(home, models=Models(), adapter_factories={"probe": ProbeAdapter})
    available = [MODEL]

    async def models():
        return list(available)

    async def default_model():
        return MODEL if available else None

    auto = Automations(home, store, start_run=harness.start, models=models, default_model=default_model)
    yield {"home": home, "brain": brain, "store": store, "auto": auto, "available": available, "harness": harness}
    store.close()


def run(coro):
    return asyncio.run(coro)


def make(auto, **over):
    args = {"name": "Verein digest", "trigger": "schedule", "detail": "Mon 08:00", "action": "Summarize the week",
            "approval": "Always ask", "category": "projects", "project": "verein", "model": MODEL, **over}
    return run(auto.create(args))["id"]


async def open_harness(env):
    await env["harness"].open()


def test_create_stores_category_folder_model_and_derives_the_box(env):
    aid = make(env["auto"])
    row = env["store"].read({"entity": "automation", "id": aid})[0]
    assert (row["category"], row["project"], row["model"], row["on"]) == ("projects", "verein", MODEL, True)
    assert row["box"] == "read: Verein/ · write: Verein/research/"
    assert row["tl"] == "Mon 08:00" and row["tk"] == "schedule"


@pytest.mark.parametrize("over, code", [
    ({"name": ""}, "bad_args"),
    ({"category": "games"}, "bad_args"),
    ({"model": "openai:gpt-9"}, "model_unavailable"),
    ({"model": ""}, "bad_args"),
    ({"project": "nope"}, "unknown_project"),
])
def test_create_refuses_bad_input(env, over, code):
    with pytest.raises(CommandError) as caught:
        make(env["auto"], **over)
    assert caught.value.code == code
    assert env["store"].read({"entity": "automation"}) == []


def test_create_without_a_folder_has_no_file_rights_and_code_needs_no_model_check(env):
    aid = make(env["auto"], project=None, model="code", category="health")
    row = env["store"].read({"entity": "automation", "id": aid})[0]
    assert "project" not in row and row["model"] == "code" and row["box"] == "No folder"


def test_a_run_in_a_folder_writes_only_to_research(env):
    async def go():
        await open_harness(env)
        made = await env["auto"].create({"name": "Verein digest", "trigger": "schedule", "detail": "Mon 08:00",
                                         "action": "Summarize", "approval": "Always ask", "category": "projects",
                                         "project": "verein", "model": MODEL})
        started = await env["auto"].run_now({"id": made["id"]})
        await env["auto"].drain()
        return started

    started = run(go())
    assert SEEN and SEEN[0]["writes"] == {"research/x.md": "ok", "context/x.md": "scope_denied", "sources/x.pdf": "read_only"}
    assert (env["brain"] / "Verein" / "research" / "x.md").read_text() == "probe"
    assert not (env["brain"] / "Verein" / "context" / "x.md").exists()
    assert (env["brain"] / "Verein" / "sources" / "x.pdf").read_text() == "original"
    log = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert log["st"] == "ok" and log["n"] == "Verein digest" and log["x"] == "wrote research/x.md"


def test_the_stored_model_reaches_the_executor_exactly(env):
    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "category": "system", "project": "verein",
                                         "model": MODEL}))["id"]
        await env["auto"].run_now({"id": aid})
        await env["auto"].drain()

    run(go())
    assert SEEN[0]["model"] == MODEL


def test_a_model_that_went_away_fails_visibly_without_a_fallback(env):
    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "category": "system", "project": "verein",
                                         "model": MODEL}))["id"]
        env["available"].clear()
        started = await env["auto"].run_now({"id": aid})
        await env["auto"].drain()
        return started

    started = run(go())
    assert SEEN == []  # nothing ran with another model
    log = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert log["st"] == "failed" and MODEL in log["x"]
    notes = env["store"].read({"entity": "notification"})
    assert notes and notes[0]["kind"] == "automation_failed" and notes[0]["go"] == "automations"


def test_toggle_and_the_scheduled_route_skip_an_automation_that_is_off(env):
    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "category": "system", "project": "verein",
                                         "model": MODEL}))["id"]
        env["auto"].toggle({"id": aid, "on": False})
        await env["auto"].on_schedule({"id": aid, "gen": env["auto"].generation(aid)})
        await env["auto"].drain()
        return aid

    aid = run(go())
    assert env["store"].read({"entity": "automation", "id": aid})[0]["on"] is False
    assert SEEN == [] and env["store"].read({"entity": "automation_run"}) == []
    with pytest.raises(CommandError) as caught:
        env["auto"].toggle({"id": "missing", "on": True})
    assert caught.value.code == "not_found"


def test_a_stale_schedule_entry_does_not_run_twice(env):
    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "category": "system", "project": "verein",
                                         "model": MODEL}))["id"]
        old = env["auto"].generation(aid)
        env["auto"].toggle({"id": aid, "on": False})
        env["auto"].toggle({"id": aid, "on": True})
        await env["auto"].on_schedule({"id": aid, "gen": old})
        await env["auto"].drain()

    run(go())
    assert SEEN == []


def test_accept_takes_the_chosen_folder_and_dismiss_remembers_the_pattern(env):
    store = env["store"]
    store.apply({"entity": "automation_suggestion", "op": "insert", "data": {
        "id": "s1", "title": "File invoices", "why": "5 of 5", "ev": ["Aug"], "tl": "Invoice from Hetzner", "tk": "mail",
        "act": "File as Cloud hosting", "project": "other"}})
    store.apply({"entity": "automation_suggestion", "op": "insert", "data": {
        "id": "s2", "title": "Snippet", "why": "4 times", "ev": ["M"], "tl": "Draft", "tk": "mail", "act": "Insert"}})
    made = run(env["auto"].accept({"id": "s1", "project": "verein"}))
    row = store.read({"entity": "automation", "id": made["id"]})[0]
    assert (row["project"], row["category"], row["n"], row["tl"]) == ("verein", "mail", "File invoices", "Invoice from Hetzner")
    assert row["model"] == MODEL  # the default model at accept time, stored explicitly so later runs use exactly it
    assert store.read({"entity": "automation_suggestion", "id": "s1"}) == []
    env["auto"].dismiss({"id": "s2"})
    assert store.read({"entity": "automation_suggestion", "id": "s2"}) == []
    assert env["auto"].is_dismissed({"title": "Snippet", "tk": "mail", "act": "Insert"})
    assert not env["auto"].is_dismissed({"title": "Other", "tk": "mail", "act": "Insert"})


def test_list_filters_by_category_folder_and_text(env):
    make(env["auto"], name="Verein digest")
    make(env["auto"], name="Steps", category="health", project=None, model="code")
    auto = env["auto"]
    assert [r["n"] for r in auto.list({"category": "health"})] == ["Steps"]
    assert [r["n"] for r in auto.list({"project": "verein"})] == ["Verein digest"]
    assert [r["n"] for r in auto.list({"project": ""})] == ["Steps"]  # "no folder"
    assert [r["n"] for r in auto.list({"q": "DIGEST"})] == ["Verein digest"]


@pytest.mark.parametrize("text, now, expect", [
    ("07:30", "2026-12-16 07:00", "2026-12-16 07:30"),
    ("07:30 · Daily", "2026-12-16 08:00", "2026-12-17 07:30"),
    ("Every day 07:00", "2026-12-16 06:00", "2026-12-16 07:00"),
    ("Mon 08:00", "2026-12-16 09:00", "2026-12-21 08:00"),  # 16.12.2026 is a Wednesday
    ("Sun 18:00", "2026-12-20 17:00", "2026-12-20 18:00"),
    ("Every 30 min", "2026-12-16 09:00", "2026-12-16 09:30"),
    ("30m", "2026-12-16 09:00", "2026-12-16 09:30"),
    ("Every 2 h", "2026-12-16 09:00", "2026-12-16 11:00"),
])
def test_next_due_reads_the_trigger_text(text, now, expect):
    assert next_due(text, datetime.fromisoformat(now)) == datetime.fromisoformat(expect)


@pytest.mark.parametrize("text", ["New mail matches Verein keywords", "Readiness < 70%", "Every 2 min", "", "25:00"])
def test_next_due_has_no_time_for_event_triggers_or_nonsense(text):
    assert next_due(text, datetime(2026, 12, 16, 9, 0)) is None


def test_monthly_is_not_read_as_monday():
    assert next_due("Monthly 07:00", datetime(2026, 12, 16, 6, 0)) == datetime(2026, 12, 16, 7, 0)


def test_the_agent_tool_takes_category_and_folder_and_refuses_an_unknown_one():
    from tandem_brain.tools.registry import create_registry

    store = Store(":memory:")
    store.apply({"entity": "project", "op": "insert", "data": {"id": "verein", "name": "Verein", "mono": "VE", "kw": []}})
    tool = {fn.__name__: fn for fn in create_registry(store).functions}["create_automation"]
    base = {"name": "Digest", "trigger": "mail", "action": "Summarize", "approval": "Always ask", "sandbox_policy": "read-only"}
    row = tool(**base, project="verein", detail="New mail from the board", model=MODEL)
    assert (row["category"], row["project"], row["model"], row["tl"]) == ("mail", "verein", MODEL, "New mail from the board")
    assert row["box"] == "read: Verein/ · write: Verein/research/"
    assert tool(**base)["box"] == "read-only"
    for bad, code in (({"category": "games"}, "bad_args"), ({"project": "nope"}, "unknown_project")):
        with pytest.raises(CommandError) as caught:
            tool(**base, **bad)
        assert caught.value.code == code
    store.close()
