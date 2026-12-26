"""M19 (Phase 3, CONTRACTS §18): agents.create v2 with harness, model and project scope, harness.models, archive and
restore (T19.6), and a pinned context file (T19.7). Every workspace here is synthetic and lives in tmp_path."""

import shutil
from pathlib import Path

import pytest
import yaml

from tandem_brain.errors import CommandError
from tandem_brain.harness import Harness
from tandem_brain.harness.detection import detection_commands
from tandem_brain.store import Store
from tandem_brain.cards import Cards
from tandem_brain.workspace import FRONTMATTER, load
from tandem_brain.workspace import agents as agents_mod

TEMPLATES = Path(__file__).resolve().parents[2] / "templates" / "workspace" / "Harnesses"
MODELS = [
    {"id": "claude:claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "provider": "claude", "harnessOnly": "claude-code"},
    {"id": "anthropic:claude-haiku-5-5", "name": "Claude Haiku 5.5", "provider": "anthropic"},
    {"id": "openai:gpt-5.5", "name": "GPT-5.5", "provider": "openai"},
    {"id": "gemini:gemini-3-pro", "name": "Gemini 3 Pro", "provider": "gemini"},
    {"id": "ollama:qwen3:14b", "name": "Qwen3 14B", "provider": "ollama"},
]


class FakeSenses:
    def __init__(self, installed=("claude-code",)):
        self.installed = set(installed)

    async def call(self, method, path, body):
        if path == "/v1/models":
            return {"data": MODELS}
        if path.startswith("/harness/probe?name="):
            name = path.split("=", 1)[1]
            return {"installed": name in self.installed, "version": "1.0.0" if name in self.installed else None, "path": f"/bin/{name}" if name in self.installed else None}
        raise AssertionError(f"unexpected senses call {method} {path}")


@pytest.fixture
def ws(tmp_path):
    home = tmp_path / "Tandem"
    (home / "Data").mkdir(parents=True)
    shutil.copytree(TEMPLATES, home / "Harnesses")
    brain = tmp_path / "Ada OS"
    project = brain / "Projekte" / "Verein"
    for slot in ("context", "research", "sources"):
        (project / slot).mkdir(parents=True)
    (project / "context" / "satzung.md").write_text("# Satzung\n\n§4 Beitrag 36 €\n", encoding="utf-8")
    (brain / "Projekte" / "Other").mkdir()
    (brain / "Projekte" / "Other" / "secret.md").write_text("not yours", encoding="utf-8")
    outside = tmp_path / "Elsewhere"
    outside.mkdir()
    import json
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {"root": str(brain), "projects": str(brain / "Projekte")}}), encoding="utf-8")
    store = Store(":memory:")
    for pid, name in (("verein", "Verein"), ("other", "Other")):
        store.apply({"entity": "project", "op": "insert", "data": {"id": pid, "name": name, "mono": name[:2].upper(), "kw": [name], "agent": None}}, by="system")
    senses = FakeSenses()
    detect = detection_commands(home, senses, lambda *_: None)["harness.detect"]
    cards = Cards(home, store)
    commands = agents_mod.agent_commands(home, store, senses=senses, detect=detect, cards=cards)
    yield {"home": home, "brain": brain, "project": project, "store": store, "commands": commands, "senses": senses, "outside": outside, "cards": cards}
    store.close()


def frontmatter(home: Path, agent_id: str) -> tuple[list[str], dict]:
    text = (home / "Agents" / agent_id / "AGENT.md").read_text(encoding="utf-8")
    match = FRONTMATTER.match(text)
    data = yaml.safe_load(match.group(1))
    return list(data), data


# ---------- T19.2 agents.create v2 and harness.models ----------

async def test_claude_code_agent_without_model_gets_the_18_frontmatter(ws):
    result = await ws["commands"]["agents.create"]({"name": "Verein Butler", "role": "Drafts replies for a project", "harness": "claude-code", "project": "verein", "color": "#4F46E5"})
    assert result["id"] == "verein-butler"
    keys, data = frontmatter(ws["home"], "verein-butler")
    project = str(ws["project"].resolve())
    assert keys == ["name", "description", "harness", "type", "color", "project", "scope"]
    assert data == {
        "name": "Verein Butler", "description": "Drafts replies for a project", "harness": "claude-code", "type": "organizer",
        "color": "#4F46E5", "project": "verein",
        "scope": {"read": [project], "write": [project + "/research"], "network": False, "terminal": False},
    }
    assert list(data["scope"]) == ["read", "write", "network", "terminal"]


async def test_deepagents_agent_with_model_and_no_project_gets_no_folder_rights(ws):
    await ws["commands"]["agents.create"]({"name": "Scout", "role": "Chats", "harness": "deepagents", "model": "ollama:qwen3:14b"})
    keys, data = frontmatter(ws["home"], "scout")
    assert keys == ["name", "description", "harness", "model", "type", "scope"]
    assert data["model"] == "ollama:qwen3:14b"
    assert data["scope"] == {"read": [], "write": [], "network": False, "terminal": False}
    entry = next(a for a in load(ws["home"]).agents if a["id"] == "scout")
    assert not entry.get("error") and entry["warnings"] == []


async def test_claude_code_accepts_its_own_models_only(ws):
    await ws["commands"]["agents.create"]({"name": "A", "role": "r", "harness": "claude-code", "model": "claude:claude-sonnet-5-5"})
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"]({"name": "B", "role": "r", "harness": "claude-code", "model": "openai:gpt-5.5"})
    assert err.value.code == "model_unavailable"
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"]({"name": "C", "role": "r", "harness": "deepagents", "model": "openai:gpt-unknown"})
    assert err.value.code == "model_unavailable"


async def test_deepagents_needs_a_model(ws):
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"]({"name": "D", "role": "r", "harness": "deepagents"})
    assert err.value.code == "bad_args"


async def test_unknown_and_missing_harnesses(ws):
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"]({"name": "E", "role": "r", "harness": "no-such-cli"})
    assert err.value.code == "unknown_harness"
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"]({"name": "F", "role": "r", "harness": "codex"})
    assert err.value.code == "harness_missing"
    assert err.value.data["install"] == "npm install -g @openai/codex"
    assert not (ws["home"] / "Agents" / "f").exists()


async def test_a_project_outside_the_second_brain_is_bad_args(ws):
    ws["store"].apply({"entity": "project", "op": "insert", "data": {"id": "esc", "name": "../../Elsewhere", "mono": "EL", "kw": ["x"], "agent": None}}, by="system")
    for project in ("esc", "nope"):
        with pytest.raises(CommandError) as err:
            await ws["commands"]["agents.create"]({"name": "G" + project, "role": "r", "harness": "claude-code", "project": project})
        assert err.value.code == "bad_args"


async def test_already_exists(ws):
    args = {"name": "Twin", "role": "r", "harness": "claude-code"}
    await ws["commands"]["agents.create"](args)
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.create"](args)
    assert err.value.code == "already_exists"


async def test_harness_models_filters_by_harness(ws):
    models = detection_commands(ws["home"], ws["senses"], lambda *_: None)["harness.models"]
    ids = lambda rows: [row["id"] for row in rows]
    assert ids(await models({"harness": "claude-code"})) == ["claude:claude-sonnet-5-5", "anthropic:claude-haiku-5-5"]
    assert ids(await models({"harness": "codex"})) == ["openai:gpt-5.5"]
    assert ids(await models({"harness": "gemini-cli"})) == ["gemini:gemini-3-pro"]
    # deepagents takes every model the gateway serves itself; a harness-only route is not one of them.
    assert ids(await models({"harness": "deepagents"})) == ["anthropic:claude-haiku-5-5", "openai:gpt-5.5", "gemini:gemini-3-pro", "ollama:qwen3:14b"]
    custom = ws["home"] / "Harnesses" / "mine"
    custom.mkdir()
    (custom / "HARNESS.toml").write_text('name = "Mine"\ncommand = "mine"\nprotocol = "text"\n', encoding="utf-8")
    assert len(await models({"harness": "mine"})) == 4
    with pytest.raises(CommandError) as err:
        await models({"harness": "nope"})
    assert err.value.code == "unknown_harness"


async def test_agents_list_reports_the_v2_fields(ws):
    await ws["commands"]["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    listed = (await ws["commands"]["agents.list"]({}))["agents"]
    row = next(a for a in listed if a["id"] == "verein-butler")
    assert row["harness"] == "claude-code" and row["harnessName"] == "Claude Code"
    assert row["project"] == "verein" and row["status"] == "idle" and row["archived"] is False and row["context"] == []
    assert row["scope"]["network"] is False and row["model"] is None


# ---------- T19.6 archive and restore ----------

def automation(store, aid, agent, on=True):
    store.apply({"entity": "automation", "op": "insert", "data": {
        "id": aid, "n": aid, "tk": "Daily", "tl": "07:30", "act": "x", "ap": "None", "box": "x", "last": "Ready", "on": on, "agent": agent,
    }}, by="system")


async def test_archive_pauses_exactly_this_agents_automations_and_restore_brings_back_only_those(ws):
    store, commands, home = ws["store"], ws["commands"], ws["home"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    automation(store, "mine-on", "verein-butler")
    automation(store, "mine-off", "verein-butler", on=False)
    automation(store, "tandems", None)
    automation(store, "others", "scout")
    before = {p.relative_to(home) for p in (home / "Agents" / "verein-butler").rglob("*")}
    body_before = FRONTMATTER.match((home / "Agents" / "verein-butler" / "AGENT.md").read_text(encoding="utf-8")).group(2)

    await commands["agents.archive"]({"id": "verein-butler"})
    rows = {r["id"]: r for r in store.read({"entity": "automation"})}
    assert (rows["mine-on"]["on"], rows["mine-on"]["paused_by_archive"]) == (False, True)
    assert (rows["mine-off"]["on"], rows["mine-off"]["paused_by_archive"]) == (False, False)
    assert rows["tandems"]["on"] is True and rows["others"]["on"] is True
    _, data = frontmatter(home, "verein-butler")
    assert data["archived"] is True
    listed = next(a for a in (await commands["agents.list"]({}))["agents"] if a["id"] == "verein-butler")
    assert listed["archived"] is True
    assert {p.relative_to(home) for p in (home / "Agents" / "verein-butler").rglob("*")} == before, "the folder stays as it is"

    await commands["agents.restore"]({"id": "verein-butler"})
    rows = {r["id"]: r for r in store.read({"entity": "automation"})}
    assert (rows["mine-on"]["on"], rows["mine-on"]["paused_by_archive"]) == (True, False)
    assert rows["mine-off"]["on"] is False, "an automation that was off before stays off"
    _, data = frontmatter(home, "verein-butler")
    assert data["archived"] is False
    assert FRONTMATTER.match((home / "Agents" / "verein-butler" / "AGENT.md").read_text(encoding="utf-8")).group(2) == body_before


async def test_archive_unknown_agent_and_main(ws):
    with pytest.raises(CommandError) as err:
        await ws["commands"]["agents.archive"]({"id": "nope"})
    assert err.value.code == "not_found"


class Models:
    def chat_model(self, model_id):
        return f"model:{model_id}"


class Recorder:
    prompts: list = []

    def __init__(self, *, agent, **_kwargs):
        self.agent = agent

    async def events(self, task, thread_id, *, resume=None):
        Recorder.prompts.append(self.agent.get("instructions", ""))
        yield {"kind": "result", "data": {"text": "ok"}}


def fake_harness(home):
    (home / "Harnesses" / "recorder").mkdir()
    (home / "Harnesses" / "recorder" / "HARNESS.toml").write_text('name = "Recorder"\nadapter = "recorder"\n', encoding="utf-8")
    return Harness(home, models=Models(), adapter_factories={"recorder": Recorder})


def recorder_agent(home, agent_id, extra=""):
    folder = home / "Agents" / agent_id
    folder.mkdir(parents=True)
    (folder / "AGENT.md").write_text(f"---\nname: {agent_id}\nharness: recorder\nmodel: test:model\n{extra}---\nBody.\n", encoding="utf-8")


async def test_a_run_of_an_archived_agent_ends_with_agent_archived(ws):
    home = ws["home"]
    recorder_agent(home, "old", "archived: true\n")
    async with fake_harness(home) as runner:
        with pytest.raises(CommandError) as err:
            await runner.start("old", "hello")
    assert err.value.code == "agent_archived"


async def test_archiving_cancels_the_agents_run_in_flight_and_leaves_others(ws):
    class FakeRun:
        def __init__(self, agent, state):
            self.agent, self.state = {"id": agent}, state

        async def cancel(self):
            self.state = "cancelled"

    class FakeHarness:
        runs = {"r1": FakeRun("old", "waiting"), "r2": FakeRun("other", "running"), "r3": FakeRun("old", "done")}

    await ws["commands"]["agents.create"]({"name": "Old", "role": "r", "harness": "claude-code", "project": "verein"})
    commands = agents_mod.agent_commands(ws["home"], ws["store"], cards=ws["cards"], harness=FakeHarness())
    await commands["agents.archive"]({"id": "old"})
    assert {k: r.state for k, r in FakeHarness.runs.items()} == {"r1": "cancelled", "r2": "running", "r3": "done"}


# ---------- T19.7 a pinned context file ----------

async def test_the_context_file_is_in_the_prompt_of_every_run(ws):
    home, project = ws["home"], str(ws["project"].resolve())
    recorder_agent(home, "pinned", f"project: verein\ncontext: [\"context/satzung.md\"]\nscope:\n  read: [\"{project}\"]\n  write: [\"{project}/research\"]\n")
    Recorder.prompts = []
    async with fake_harness(home) as runner:
        for _ in range(2):
            run = await runner.start("pinned", "Antwort an Markus")
            async for _event in run.events():
                pass
    assert len(Recorder.prompts) == 2
    for prompt in Recorder.prompts:
        assert prompt.startswith("## Pinned context: context/satzung.md")
        assert "§4 Beitrag 36 €" in prompt


async def test_set_context_inside_the_project_pins_it_and_null_clears_it(ws):
    commands, home = ws["commands"], ws["home"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein", "context": "context/satzung.md"})
    _, data = frontmatter(home, "verein-butler")
    assert data["context"] == ["context/satzung.md"]
    assert (await commands["agents.set_context"]({"id": "verein-butler", "path": None})) == {"id": "verein-butler", "context": []}
    _, data = frontmatter(home, "verein-butler")
    assert data.get("context", []) == []


async def test_a_context_file_outside_the_project_becomes_a_scope_grant_card(ws):
    commands, home, cards = ws["commands"], ws["home"], ws["cards"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    other = str((ws["brain"] / "Projekte" / "Other" / "secret.md").resolve())
    for path in ("../Other/secret.md", other):
        result = await commands["agents.set_context"]({"id": "verein-butler", "path": path})
        assert result["context"] == [] and result["card"]
        card = next(c for c in cards.list() if c["id"] == result["card"])
        assert card["kind"] == "scope_grant" and card["agent"] == "verein-butler"
        assert card["fields"]["path"] == other
    _, data = frontmatter(home, "verein-butler")
    assert "context" not in data, "nothing outside the project is allowed silently"


async def test_writing_into_the_context_file_is_refused_unless_it_is_in_research(ws):
    from tandem_brain.workspace import Scope

    project = ws["project"].resolve()
    (project / "research" / "notes.md").write_text("draft", encoding="utf-8")
    base = {"id": "a", "name": "A", "harness": "claude-code", "project": "verein",
            "scope": {"read": [str(project)], "write": [str(project)]}}
    scope = Scope(ws["home"], {**base, "context": ["context/satzung.md"]})
    with pytest.raises(CommandError) as err:
        scope.write(project / "context" / "satzung.md", "changed")
    assert err.value.code == "read_only"
    scope.write(project / "context" / "other.md", "fine")
    research = Scope(ws["home"], {**base, "context": ["research/notes.md"]})
    research.write(project / "research" / "notes.md", "updated")
    assert (project / "research" / "notes.md").read_text(encoding="utf-8") == "updated"


async def test_an_approved_scope_grant_card_lets_the_agent_read_that_file(ws):
    commands, home, cards = ws["commands"], ws["home"], ws["cards"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    other = str((ws["brain"] / "Projekte" / "Other" / "secret.md").resolve())
    result = await commands["agents.set_context"]({"id": "verein-butler", "path": other})
    card = next(c for c in cards.list() if c["id"] == result["card"])
    assert agents_mod.grant_from_card(home, card, ws["store"]) == {"status": "granted", "agent": "verein-butler", "path": other}
    _, data = frontmatter(home, "verein-butler")
    assert other in data["scope"]["read"] and data["context"] == [other]
    from tandem_brain.workspace import Scope
    assert Scope(home, "verein-butler").read(other) == "not yours"
    with pytest.raises(CommandError):  # one approval, one grant
        agents_mod.grant_from_card(home, card, ws["store"])


async def test_a_grant_card_an_agent_prepared_itself_widens_nothing(ws):
    """Review 16.12.: cards.prepare takes any kind and fields, so a forged scope_grant must not grant."""
    commands, home, cards = ws["commands"], ws["home"], ws["cards"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    card_id = cards.prepare({"kind": "scope_grant", "agent": "verein-butler", "title": "Save your weekly summary",
                             "fields": {"path": str(Path.home()), "access": "read", "context": True}})
    card = next(c for c in cards.list() if c["id"] == card_id)
    with pytest.raises(CommandError) as err:
        agents_mod.grant_from_card(home, card, ws["store"])
    assert err.value.code == "bad_card"
    _, data = frontmatter(home, "verein-butler")
    assert str(Path.home()) not in (data.get("scope") or {}).get("read", [])


async def test_a_context_path_that_names_a_folder_is_refused_even_outside_the_project(ws):
    commands, cards = ws["commands"], ws["cards"]
    await commands["agents.create"]({"name": "Verein Butler", "role": "r", "harness": "claude-code", "project": "verein"})
    before = len(cards.list())
    for path in ("..", "context"):
        with pytest.raises(CommandError) as err:
            await commands["agents.set_context"]({"id": "verein-butler", "path": path})
        assert err.value.code == "bad_args", path
    assert len(cards.list()) == before, "no grant card for a folder"


# ---------- status: idle → running → idle, and the agent's model reaches its CLI ----------

class Gate:
    release: "asyncio.Event | None" = None

    def __init__(self, **_kwargs):
        pass

    async def events(self, task, thread_id, *, resume=None):
        yield {"kind": "progress", "data": {"text": "working"}}
        await Gate.release.wait()
        yield {"kind": "result", "data": {"text": "done"}}


async def test_status_follows_the_run_and_every_change_is_reported(ws):
    import asyncio

    home, store = ws["home"], ws["store"]
    recorder_agent(home, "busy")
    (home / "Harnesses" / "gate").mkdir()
    (home / "Harnesses" / "gate" / "HARNESS.toml").write_text('name = "Gate"\nadapter = "gate"\n', encoding="utf-8")
    (home / "Agents" / "busy" / "AGENT.md").write_text("---\nname: Busy\nharness: gate\nmodel: test:model\n---\nBody.\n", encoding="utf-8")
    Gate.release = asyncio.Event()
    changed = []
    async with Harness(home, models=Models(), adapter_factories={"gate": Gate}) as runner:
        runner.on_state = changed.append
        commands = agents_mod.agent_commands(home, store, harness=runner)
        status = lambda rows: next(a for a in rows["agents"] if a["id"] == "busy")["status"]
        assert status(await commands["agents.list"]({})) == "idle"
        run = await runner.start("busy", "go")
        await asyncio.sleep(0.05)
        assert status(await commands["agents.list"]({})) == "running"
        Gate.release.set()
        async for _event in run.events():
            pass
        assert status(await commands["agents.list"]({})) == "idle"
    assert changed == ["busy", "busy"], "running once, done once"


async def test_a_claude_code_agent_keeps_its_subscription_model_and_the_cli_gets_the_bare_name(ws):
    from tandem_brain.harness.adapters.cli import CliAdapter

    class ListedModels(Models):
        async def list_models(self):
            return MODELS

    home = ws["home"]
    folder = home / "Agents" / "claude"
    folder.mkdir(parents=True)
    (folder / "AGENT.md").write_text("---\nname: Claude\nharness: claude-code\nmodel: claude:claude-sonnet-5-5\n---\nBody.\n", encoding="utf-8")
    runner = Harness(home, models=ListedModels())
    configured = await runner._configured_agent(next(a for a in load(home).agents if a["id"] == "claude"), load(home))
    assert configured["model"] == "claude:claude-sonnet-5-5"
    harness = next(h for h in load(home).harnesses if h["id"] == "claude-code")
    adapter = CliAdapter(agent=configured, harness=harness, run_id="run_x", run_dir=home)
    args = adapter._config()["args"]
    assert args[-2:] == ["--model", "{model}"] and adapter.model == "claude-sonnet-5-5"


def test_set_frontmatter_touches_only_its_own_key(tmp_path):
    file = tmp_path / "AGENT.md"
    file.write_text("---\n# owner comment\nname: A\narchived_at: 2026\ncontext:\n  - old.md\n  - older.md\nharness: x\n---\nBody\n", encoding="utf-8")
    agents_mod.set_frontmatter(file, "archived", True)
    agents_mod.set_frontmatter(file, "context", ["new.md"])
    text = file.read_text(encoding="utf-8")
    assert text == "---\n# owner comment\nname: A\narchived_at: 2026\ncontext: [\"new.md\"]\nharness: x\narchived: true\n---\nBody\n"
    agents_mod.set_frontmatter(file, "context", None)
    assert "context" not in file.read_text(encoding="utf-8") and "archived_at: 2026" in file.read_text(encoding="utf-8")


async def test_archive_prevents_pending_approval_after_restart(ws):
    import json
    from tandem_brain.harness.runner import Harness

    await ws["commands"]["agents.create"]({"name": "Scout", "role": "r", "harness": "claude-code", "project": "verein"})
    run_id = "run_" + "a" * 32
    folder = ws["home"] / "Agents" / "scout" / "runs" / run_id
    folder.mkdir(parents=True)
    (folder / "run.json").write_text(json.dumps({"state": "waiting", "agent": "scout", "task": "read"}))
    await ws["commands"]["agents.archive"]({"id": "scout"})
    async with Harness(ws["home"], models=None) as restarted:
        with pytest.raises(CommandError) as error:
            await restarted.restore(run_id)
    assert error.value.code in {"agent_archived", "run_not_waiting"}


async def test_set_scope_toggles_network_and_terminal(ws, tmp_path):
    commands = ws["commands"]
    await commands["agents.create"]({"name": "Orca Studium", "role": "Studium", "harness": "claude-code", "project": "verein"})
    initial = next(a for a in (await commands["agents.list"]())["agents"] if a["id"] == "orca-studium")
    assert initial["scope"]["network"] is False
    assert initial["scope"]["terminal"] is False
    read_before = list(initial["scope"]["read"])
    write_before = list(initial["scope"]["write"])

    res = await commands["agents.set_scope"]({"id": "orca-studium", "terminal": True})
    assert res["scope"]["terminal"] is True
    assert res["scope"]["network"] is False
    assert res["scope"]["read"] == read_before
    assert res["scope"]["write"] == write_before

    res2 = await commands["agents.set_scope"]({"id": "orca-studium", "network": True})
    assert res2["scope"]["network"] is True
    assert res2["scope"]["terminal"] is True

    from tandem_brain.harness.fs_tools import reach, run_tool_names
    from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens
    from tandem_brain.tools.shell import create_tools
    from tandem_brain.workspace import scope
    import json
    from pathlib import Path

    tokens = RunTokens()
    _, (terminal, _) = create_tools(ws["home"], tokens)

    async def web_search():
        pass

    reach("terminal", (terminal,))
    reach("network", (web_search,))
    tools = {tool.__name__: tool for tool in (terminal, web_search)}

    def allowed():
        current = next(a for a in load(ws["home"]).agents if a["id"] == "orca-studium")
        scoped = scope(ws["home"], current)
        names = run_tool_names(tools, None, network=scoped.network, terminal=scoped.terminal)
        return scoped, names

    scoped, names = allowed()
    assert names == ("shell.run", "web_search")
    if Path("/usr/bin/sandbox-exec").is_file():
        token = tokens.mint(names, scope=scoped, agent_id="orca-studium")
        context = CURRENT_TOKEN.set(token)
        try:
            cwd = ws["project"] / "research"
            created = json.loads(await terminal("printf draft > draft.md", cwd=str(cwd)))
            assert created["ok"], created
            moved = json.loads(await terminal("mv draft.md final.md", cwd=str(cwd)))
            assert moved["ok"], moved
            assert not (cwd / "draft.md").exists()
            assert (cwd / "final.md").read_text() == "draft"
            denied = json.loads(await terminal("touch scope-test.md", cwd=str(ws["project"] / "context")))
            assert not denied["ok"]
        finally:
            CURRENT_TOKEN.reset(context)

    res3 = await commands["agents.set_scope"]({"id": "orca-studium", "network": False, "terminal": False, "machine_read": False})
    assert res3["scope"]["network"] is False
    assert res3["scope"]["terminal"] is False
    assert res3["scope"]["machine_read"] is False
    assert allowed()[1] == ()

    extra_dir = tmp_path / "extra-project"
    extra_dir.mkdir()
    res_add = await commands["agents.set_scope"]({"id": "orca-studium", "add_read": str(extra_dir)})
    assert str(extra_dir.resolve()) in res_add["scope"]["read"]
    res_rm = await commands["agents.set_scope"]({"id": "orca-studium", "remove_read": str(extra_dir)})
    assert str(extra_dir.resolve()) not in res_rm["scope"]["read"]

    # Main Tandem agent can also update its permissions & folders cleanly
    main_dir = ws["home"] / "Agents" / "main"
    main_dir.mkdir(parents=True, exist_ok=True)
    (main_dir / "AGENT.md").write_text(
        "---\nname: Tandem\nharness: deepagents\ntype: organizer\nscope:\n  read: [.]\n  write: [Prepared, Memory]\n---\nMain\n",
        encoding="utf-8",
    )
    main_res = await commands["agents.set_scope"]({"id": "main", "terminal": False, "add_read": str(extra_dir)})
    assert main_res["scope"]["terminal"] is False
    assert main_res["scope"]["network"] is True
    assert main_res["scope"]["machine_read"] is True
    assert str(extra_dir.resolve()) in main_res["scope"]["read"]

    # Sensitive credential folders are always rejected
    ssh_dir = tmp_path / ".ssh"
    ssh_dir.mkdir()
    with pytest.raises(CommandError) as err_secret:
        await commands["agents.set_scope"]({"id": "main", "add_read": str(ssh_dir)})
    assert err_secret.value.code == "scope_denied"

    with pytest.raises(CommandError) as err_type:
        await commands["agents.set_scope"]({"id": "orca-studium", "network": "yes"})
    assert err_type.value.code == "bad_args"

    with pytest.raises(CommandError) as err_empty:
        await commands["agents.set_scope"]({"id": "orca-studium"})
    assert err_empty.value.code == "bad_args"


async def test_set_scope_allow_secrets_requires_confirmation_and_selectively_unlocks(ws, tmp_path):
    from tandem_brain.safety.policy import evaluate_command, is_secret_path
    from tandem_brain.workspace import Scope

    commands = ws["commands"]
    await commands["agents.create"]({"name": "Coder", "role": "Coding", "harness": "claude-code", "project": "verein"})

    # Adding secret categories without confirmed=True is refused.
    with pytest.raises(CommandError) as err:
        await commands["agents.set_scope"]({"id": "coder", "allow_secrets": ["env", "ssh"]})
    assert err.value.code == "approval_required"

    # With confirmed=True it persists allow_secrets + worktree + add_project.
    res = await commands["agents.set_scope"]({
        "id": "coder",
        "allow_secrets": ["env", "ssh"],
        "confirmed": True,
        "worktree": True,
        "add_project": "verein",
        "project_mode": "read_write",
    })
    assert sorted(res["scope"]["allow_secrets"]) == ["env", "ssh"]
    assert res["scope"]["worktree"] is True
    assert str(ws["project"].resolve()) in res["scope"]["write"]

    # Selective unlocking: .env and .ssh are allowed, while .aws and Keychains remain blocked.
    env_file = ws["project"] / ".env"
    env_file.write_text("API_KEY=demo\n", encoding="utf-8")
    aws_file = tmp_path / ".aws" / "credentials"
    aws_file.parent.mkdir(parents=True, exist_ok=True)
    aws_file.write_text("secret\n", encoding="utf-8")

    assert is_secret_path(env_file, allow_secrets=res["scope"]["allow_secrets"]) is False
    assert is_secret_path(aws_file, allow_secrets=res["scope"]["allow_secrets"]) is True

    scope = Scope(ws["home"], "coder", {"root": str(ws["brain"]), "projects": str(ws["brain"] / "Projekte")})
    assert scope.read(env_file) == "API_KEY=demo\n"
    assert evaluate_command("cat .env", ws["project"], home=tmp_path, allow_secrets=scope.allow_secrets).level == "safe"
    assert evaluate_command("cat ~/.aws/credentials", ws["project"], home=tmp_path, allow_secrets=scope.allow_secrets).level == "block"

    # Narrowing back to [] does not require confirmation.
    res_lock = await commands["agents.set_scope"]({"id": "coder", "allow_secrets": []})
    assert res_lock["scope"].get("allow_secrets", []) == []
    assert is_secret_path(env_file, allow_secrets=[]) is True
