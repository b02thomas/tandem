"""T18.5 Automations v2 (CONTRACTS §23): create with category/folder/model, the folder as the run's scope, the exact
stored model or a visible failure, run now, toggle, suggestions accepted into a chosen folder, the scheduled route."""

import asyncio
import json
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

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
    ({"detail": "Weekdays 07:00"}, "bad_schedule"),  # a timed trigger the clock could never fire is refused
    ({"trigger": "heartbeat", "detail": "sometimes"}, "bad_schedule"),
])
def test_create_refuses_bad_input(env, over, code):
    with pytest.raises(CommandError) as caught:
        make(env["auto"], **over)
    assert caught.value.code == code
    assert env["store"].read({"entity": "automation"}) == []


def test_create_without_a_folder_shows_no_folder_and_code_needs_a_code_action(env):
    with pytest.raises(CommandError) as caught:  # nothing registers code actions yet: `code` would always fail
        make(env["auto"], project=None, model="code", category="health")
    assert caught.value.code == "model_unavailable"
    auto = env["auto"]
    auto.code_actions = {"sync": lambda row: "synced"}
    aid = make(auto, project=None, model="code", category="health")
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
    make(env["auto"], name="Steps", category="health", project=None)
    auto = env["auto"]
    assert [r["n"] for r in auto.list({"category": "health"})] == ["Steps"]
    assert [r["n"] for r in auto.list({"project": "verein"})] == ["Verein digest"]
    assert [r["n"] for r in auto.list({"project": ""})] == ["Steps"]  # "no folder"
    assert [r["n"] for r in auto.list({"q": "DIGEST"})] == ["Verein digest"]


@pytest.mark.parametrize("text, now, expect", [
    ("07:30", "2026-12-16 07:00", "2026-12-16 07:30"),
    ("Daily 07:30", "2026-12-16 08:00", "2026-12-17 07:30"),
    ("7:30 pm", "2026-12-16 08:00", "2026-12-16 19:30"),
    ("12:15 am", "2026-12-16 08:00", "2026-12-17 00:15"),
    ("every Monday at 8:00", "2026-12-16 09:00", "2026-12-21 08:00"),
    ("Fridays 17:00", "2026-12-16 09:00", "2026-12-18 17:00"),
    ("Every day 07:00", "2026-12-16 06:00", "2026-12-16 07:00"),
    ("Mon 08:00", "2026-12-16 09:00", "2026-12-21 08:00"),  # 16.12.2026 is a Wednesday
    ("Sun 18:00", "2026-12-20 17:00", "2026-12-20 18:00"),
    ("Every 30 min", "2026-12-16 09:00", "2026-12-16 09:30"),
    ("30m", "2026-12-16 09:00", "2026-12-16 09:30"),
    ("Every 2 h", "2026-12-16 09:00", "2026-12-16 11:00"),
])
def test_next_due_reads_the_trigger_text(text, now, expect):
    assert next_due(text, datetime.fromisoformat(now)) == datetime.fromisoformat(expect)


@pytest.mark.parametrize("text", ["New mail matches Verein keywords", "Readiness < 70%", "Every 2 min", "", "25:00",
                                  "Monthly 07:00", "Weekly 07:00", "Weekdays 07:00", "Mon-Fri 08:00",
                                  "1st of month 09:00", "07:30 · Daily", "Tue sync ends after 11:15", "13:00 pm"])
def test_next_due_has_no_time_for_event_triggers_or_nonsense(text):
    assert next_due(text, datetime(2026, 12, 16, 9, 0)) is None


def test_next_due_keeps_the_wall_clock_across_a_daylight_saving_change(monkeypatch):
    monkeypatch.setenv("TZ", "Europe/Berlin")
    time.tzset()
    # The brain's clock is datetime.now().astimezone(): a FIXED offset (+01:00 on Saturday 27.3.2027). Clocks go
    # forward on Sunday, so a daily 07:00 run must land at 07:00 +02:00, not 08:00.
    before = datetime(2027, 3, 27, 9, 0).astimezone()
    assert before.utcoffset() == timedelta(hours=1)
    due = next_due("Daily 07:00", before)
    assert (due.date().isoformat(), due.hour, due.utcoffset()) == ("2027-03-28", 7, timedelta(hours=2))
    weekly = next_due("Mon 07:00", before)
    assert (weekly.date().isoformat(), weekly.hour, weekly.utcoffset()) == ("2027-03-29", 7, timedelta(hours=2))
    zoned = next_due("Daily 07:00", datetime(2027, 3, 27, 9, 0, tzinfo=ZoneInfo("Europe/Berlin")))
    assert (zoned.hour, zoned.utcoffset()) == (7, timedelta(hours=2))
    monkeypatch.delenv("TZ")
    time.tzset()


def test_the_agent_tool_takes_category_and_folder_and_refuses_an_unknown_one():
    from tandem_brain.tools.registry import create_registry

    store = Store(":memory:")
    store.apply({"entity": "project", "op": "insert", "data": {"id": "verein", "name": "Verein", "mono": "VE", "kw": []}})
    tool = {fn.__name__: fn for fn in create_registry(store).functions}["create_automation"]
    base = {"name": "Digest", "trigger": "mail", "action": "Summarize", "approval": "Always ask", "sandbox_policy": "read-only"}
    row = tool(**base, project="verein", detail="New mail from the board", model=MODEL)
    assert (row["category"], row["project"], row["tl"]) == ("mail", "verein", "New mail from the board")
    assert "model" not in row  # the store-only fallback stores no model, so it is never scheduled
    assert row["box"] == "read: Verein/ · write: Verein/research/"
    assert tool(**base)["box"] == "No folder"  # the box follows the folder, never the free sandbox text
    store.apply({"entity": "project", "op": "insert", "data": {"id": "evil", "name": "../Outside", "mono": "EV", "kw": []}})
    for bad, code in (({"category": "games"}, "bad_args"), ({"project": "nope"}, "unknown_project"),
                      ({"project": "evil"}, "unknown_project")):
        with pytest.raises(CommandError) as caught:
            tool(**base, **bad)
        assert caught.value.code == code
    store.close()


# --- regressions from the cold review of M18 (one test per finding) ------------------------------------------------

class ScopeRecorder:
    """Records what the run may touch."""

    def __init__(self, *, agent, scope, **_kwargs):
        self.agent, self.scope = agent, scope

    async def events(self, task, thread_id, *, resume=None):
        SEEN.append({"read": list(self.scope.read_roots), "write": list(self.scope.write_roots), "model": self.agent.get("model")})
        yield {"kind": "result", "data": {"text": "looked"}}


class AskFirst:
    """Asks for an approval on the first pass, finishes after the answer."""

    def __init__(self, *, agent, scope, **_kwargs):
        self.agent, self.scope = agent, scope

    async def events(self, task, thread_id, *, resume=None):
        if resume is None:
            yield {"kind": "ask", "data": {"askId": "a1", "tool": "write_file", "args": {}}}
            return
        yield {"kind": "result", "data": {"text": "written after approval"}}


class Throws:
    def __init__(self, **_kwargs):
        pass

    async def events(self, task, thread_id, *, resume=None):
        raise RuntimeError("adapter broke")
        yield  # pragma: no cover


def with_adapter(env, factory, **kwargs):
    harness = Harness(env["home"], models=Models(), adapter_factories={"probe": factory}, **kwargs)
    auto = Automations(env["home"], env["store"], start_run=harness.start, models=env["auto"].models,
                       default_model=env["auto"].default_model)
    return harness, auto


def test_a_command_error_during_the_run_fails_visibly_instead_of_hanging(env):
    async def refuse(*_args, **_kwargs):
        raise CommandError("invalid_agent", "Agent main is missing or invalid")

    auto = Automations(env["home"], env["store"], start_run=refuse, models=env["auto"].models)

    async def go():
        aid = (await auto.create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                  "approval": "Always ask", "project": "verein", "model": MODEL}))["id"]
        started = await auto.run_now({"id": aid})
        await auto.drain()
        return aid, started

    aid, started = run(go())
    log = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert (log["st"], log["x"]) == ("failed", "Agent main is missing or invalid")
    assert env["store"].read({"entity": "automation", "id": aid})[0]["last"] != "Never"
    assert [n["kind"] for n in env["store"].read({"entity": "notification"})] == ["automation_failed"]


def test_a_project_folder_removed_before_the_run_fails_visibly(env):
    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "project": "verein", "model": MODEL}))["id"]
        (env["brain"] / "Verein").rename(env["brain"] / "Verein-old")
        started = await env["auto"].run_now({"id": aid})
        await env["auto"].drain()
        return started

    started = run(go())
    log = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert log["st"] == "failed" and "No project folder" in log["x"]
    assert env["store"].read({"entity": "notification"})


def test_a_run_without_a_folder_gets_no_file_access_at_all(env):
    # The shipped main agent reads the whole Second Brain and writes Prepared/Memory; an automation without a folder
    # must not inherit that.
    (env["home"] / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Main\nharness: probe\nmodel: test:model\nscope:\n  read: [.]\n  write: [Prepared, Memory]\n---\nMain.\n")
    harness, auto = with_adapter(env, ScopeRecorder)

    async def go():
        await harness.open()
        aid = (await auto.create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                  "approval": "Always ask", "model": MODEL}))["id"]
        await auto.run_now({"id": aid})
        await auto.drain()

    run(go())
    assert SEEN == [{"read": [], "write": [], "model": MODEL}]


def test_a_waiting_run_keeps_its_model_and_scope_across_a_restart_and_its_log_row_finishes(env):
    harness, auto = with_adapter(env, AskFirst)

    async def first():
        await harness.open()
        aid = (await auto.create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                  "approval": "Always ask", "project": "verein", "model": MODEL}))["id"]
        started = await auto.run_now({"id": aid})
        await auto.drain()
        return started

    started = run(first())
    log = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert log["st"] == "waiting" and log["run"].startswith("run_")

    # The automation is renamed while it waits; then a restart: a new harness and a new Automations know nothing but
    # the disk and the store, and the link must hold by id, not by name.
    env["store"].apply({"entity": "automation", "op": "update", "id": log["automation"], "data": {"n": "Renamed"}})
    _, after = with_adapter(env, AskFirst)
    restarted = Harness(env["home"], models=Models(), adapter_factories={"probe": AskFirst}, on_event=after.on_run_event)

    async def second():
        await restarted.open()
        resumed = await restarted.restore(log["run"])
        seen = (resumed.agent.get("model"), resumed.agent.get("scope"))
        await resumed.answer("a1", "yes")
        async for _event in resumed.events():
            pass
        return seen

    model, scope = run(second())
    assert model == MODEL
    assert scope["write"] == [str(env["brain"] / "Verein" / "research")]
    done = env["store"].read({"entity": "automation_run", "id": started["id"]})[0]
    assert (done["st"], done["x"]) == ("ok", "written after approval")


def test_a_project_name_that_leaves_the_projects_root_is_refused(env):
    (env["home"].parent / "Outside").mkdir()
    env["store"].apply({"entity": "project", "op": "insert", "data": {"id": "evil", "name": "../Outside", "mono": "EV", "kw": []}})
    with pytest.raises(CommandError) as caught:
        make(env["auto"], project="evil")
    assert caught.value.code == "unknown_project"


def test_an_event_trigger_is_never_scheduled_even_with_a_time_in_its_text(env):
    planned = []
    env["auto"].schedule = lambda due, payload: planned.append(payload["id"])
    make(env["auto"], trigger="calendar", detail="Tue 11:15")
    make(env["auto"], trigger="mail", detail="07:00")
    timed = make(env["auto"], trigger="schedule", detail="Tue 11:15")
    assert planned == [timed]


def test_an_edited_automation_drops_its_old_schedule_entry(env):
    planned = []
    env["auto"].schedule = lambda due, payload: planned.append(payload)

    async def go():
        await open_harness(env)
        aid = (await env["auto"].create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                         "approval": "Always ask", "project": "verein", "model": MODEL}))["id"]
        env["store"].apply({"entity": "automation", "op": "update", "id": aid, "data": {"tl": "18:00"}})
        await env["auto"].on_schedule(planned[0])
        await env["auto"].drain()

    run(go())
    assert SEEN == [] and env["store"].read({"entity": "automation_run"}) == []
    assert len(planned) == 2 and "18:00" in planned[-1]["sig"]  # the new time is planned, not just the old one dropped


def test_one_run_per_automation_at_a_time(env):
    gate = asyncio.Event()

    class Slow:
        def __init__(self, **_kwargs):
            pass

        async def events(self, task, thread_id, *, resume=None):
            await gate.wait()
            yield {"kind": "result", "data": {"text": "done"}}

    harness, auto = with_adapter(env, Slow)
    planned = []
    auto.schedule = lambda due, payload: planned.append(payload)

    async def go():
        await harness.open()
        aid = (await auto.create({"name": "A", "trigger": "schedule", "detail": "07:00", "action": "x",
                                  "approval": "Always ask", "project": "verein", "model": MODEL}))["id"]
        await auto.run_now({"id": aid})
        await asyncio.sleep(0)
        with pytest.raises(CommandError) as caught:
            await auto.run_now({"id": aid})
        await auto.on_schedule(planned[0])
        gate.set()
        await auto.drain()
        return caught.value.code

    assert run(go()) == "busy"
    states = sorted(r["st"] for r in env["store"].read({"entity": "automation_run"}))
    assert states == ["ok", "skipped"]


def test_the_agent_tool_uses_the_same_checks_as_the_dialog(env):
    from tandem_brain.tools.registry import create_registry

    template = {fn.__name__: fn for fn in create_registry(env["store"]).functions}["create_automation"]
    tool = env["auto"].agent_tool(template)
    planned = []
    env["auto"].schedule = lambda due, payload: planned.append(payload["id"])
    assert tool.__name__ == "create_automation" and tool.__doc__ == template.__doc__
    base = {"name": "Digest", "trigger": "schedule", "detail": "07:00", "action": "Summarize", "approval": "Always ask",
            "sandbox_policy": "write: /"}
    made = run(tool(**base, project="verein"))
    row = env["store"].read({"entity": "automation", "id": made["id"]})[0]
    assert (row["model"], row["box"]) == (MODEL, "read: Verein/ · write: Verein/research/")
    assert planned == [made["id"]]
    with pytest.raises(CommandError) as caught:
        run(tool(**base, model="openai:gpt-9"))
    assert caught.value.code == "model_unavailable"


def test_a_scheduled_automation_runs_at_night_at_its_own_time(tmp_path):
    from tandem_brain.scheduler import Scheduler

    class Clock:
        def __init__(self, now):
            self.value = now

        def now(self):
            return self.value

        def call_later(self, delay, callback):
            return type("Handle", (), {"cancel": lambda self: None})()

    clock = Clock(datetime(2026, 12, 12, 23, 0).astimezone())
    called = []
    scheduler = Scheduler(tmp_path, clock, routes={"automation": called.append, "work": lambda: called.append("work")})
    scheduler.at(clock.now(), "automation", {"id": "a1"})
    scheduler.at(clock.now(), "work")
    asyncio.run(scheduler.run_due())
    assert called == [{"id": "a1"}]  # the user's 23:00 automation ran; other generic work still waits for morning


def test_a_run_that_throws_reaches_the_event_hook_as_a_failed_result(env):
    seen = []
    harness = Harness(env["home"], models=Models(), adapter_factories={"probe": Throws}, on_event=seen.append)

    async def go():
        await harness.open()
        started = await harness.start("main", "do it")
        async for _event in started.events():
            pass

    run(go())
    assert [e["data"] for e in seen if e.get("kind") == "result"] == [{"status": "failed", "error": "adapter broke"}]


def test_cancelling_a_running_run_reports_one_result_not_two(env):
    seen = []
    gate = asyncio.Event()

    class Hangs:
        def __init__(self, **_kwargs):
            pass

        async def events(self, task, thread_id, *, resume=None):
            await gate.wait()
            yield {"kind": "result", "data": {"text": "never"}}

    harness = Harness(env["home"], models=Models(), adapter_factories={"probe": Hangs}, on_event=seen.append)

    async def go():
        await harness.open()
        started = await harness.start("main", "do it")
        await asyncio.sleep(0)
        await started.cancel()

    run(go())
    assert [e["data"] for e in seen if e.get("kind") == "result"] == [{"status": "cancelled"}]


def test_an_agent_made_automation_is_recorded_as_the_agents_change(env):
    from tandem_brain.tools.registry import create_registry

    template = {fn.__name__: fn for fn in create_registry(env["store"]).functions}["create_automation"]
    events = []
    env["store"].subscribe(events.append)
    made = run(env["auto"].agent_tool(template)(name="Digest", trigger="schedule", detail="07:00", action="x",
                                                 approval="Always ask", sandbox_policy="read-only"))
    assert [e["by"] for e in events if e["entity"] == "automation" and e["id"] == made["id"]] == ["agent"]


def test_editing_schedule_via_store_apply_replans_immediately(env):
    berlin = ZoneInfo("Europe/Berlin")
    wed = datetime(2026, 12, 16, 12, 0, tzinfo=berlin)  # Wednesday
    planned: list[tuple[datetime, dict]] = []
    auto = env["auto"]
    auto.now = lambda: wed
    auto.schedule = lambda due, payload: planned.append((due, payload))
    env["store"].subscribe(auto.on_store_change)

    aid = make(auto, detail="Mon 08:00")
    assert len(planned) == 1
    assert planned[0][0] == datetime(2026, 12, 21, 8, 0, tzinfo=berlin)

    # Updating a non-schedule field (like `last`) must not re-plan.
    env["store"].apply({"entity": "automation", "op": "update", "id": aid, "data": {"last": "Wed 16 Dec 12:00"}}, by="system")
    assert len(planned) == 1

    # Editing the schedule to daily 07:00 immediately plans Thursday 07:00 and invalidates Monday's entry.
    env["store"].apply({"entity": "automation", "op": "update", "id": aid, "data": {"tl": "07:00"}}, by="you")
    assert len(planned) == 2
    assert planned[1][0] == datetime(2026, 12, 17, 7, 0, tzinfo=berlin)
    assert planned[1][1]["gen"] > planned[0][1]["gen"]

    # Firing the stale Monday entry does nothing.
    run(auto.on_schedule(planned[0][1]))
    assert len(planned) == 2
    assert env["store"].read({"entity": "automation_run"}) == []


def test_an_automation_run_stays_in_its_sandbox_even_as_main(env):
    """M22 review: an agent's create_automation ran its "Do:" text as main with mail, screen and network. A run that
    carries its own scope (§23) is confined like any spawned agent; main's ordinary chat keeps its tools."""
    def mail_send(**_kwargs):
        return {}

    def log_workout(**_kwargs):
        return {}

    mail_send.tandem_reach, log_workout.tandem_reach = "network", "local"
    seen = []

    class Tools(ProbeAdapter):
        def __init__(self, *, tools, **kwargs):
            super().__init__(**kwargs)
            seen.append(sorted(t.__name__ for t in tools))

    async def both():
        async with Harness(env["home"], models=Models(), adapter_factories={"probe": Tools}, tools=(mail_send, log_workout)) as harness:
            await harness.start("main", "chat")
            await harness.start("main", "Automation: x", scope={"read": [], "write": [], "network": False, "terminal": False})

    run(both())
    assert seen == [["log_workout", "mail_send"], ["log_workout"]]
