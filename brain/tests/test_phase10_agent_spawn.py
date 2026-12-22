"""T42.5: "Erstelle einen Codex-Agenten" from Tandem's own tool to the list the sidebar shows and a finished run."""

import json
import sys

import pytest

from tandem_brain.config import Config
from tandem_brain.errors import CommandError
from tandem_brain.events import Hub
from tandem_brain.harness.adapters.deepagents import _provider_tools
from tandem_brain.harness.detection import detection_commands
from tandem_brain.main import compose_modules
from tandem_brain.store import Store
from tandem_brain.workspace import agents as agents_mod
from tandem_brain.workspace import load
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates

MODELS = [
    {"id": "openai:gpt-5.5", "name": "GPT-5.5", "provider": "openai"},
    {"id": "gemini:gemini-3-flash", "name": "Gemini 3 Flash", "provider": "gemini"},
]
# Speaks Codex's --json events and says what it was given.
FAKE_CODEX = f"""#!{sys.executable}
import json, sys
task = sys.stdin.read().strip().splitlines()[-1]
print(json.dumps({{"type": "item.completed", "item": {{"type": "agent_message", "text": "Codex: " + task}}}}))
print(json.dumps({{"type": "turn.completed"}}))
"""


class App:
    """The composed brain with only Senses (sign-ins, installed CLIs, models) replaced."""

    def __init__(self, root):
        self.home = root / "Tandem"
        copy_missing_templates(TEMPLATE_ROOT, self.home)
        (self.home / "Data").mkdir(exist_ok=True)
        self.codex = root / "codex"
        self.codex.write_text(FAKE_CODEX, encoding="utf-8")
        self.codex.chmod(0o755)
        self.installed = True
        self.store = Store(self.home / "Data" / "tandem.db")
        hub = Hub()
        config = Config(token="ab" * 32, home=self.home, brain_port=4119, senses_port=0)
        self.modules = compose_modules(config, self.store, hub, senses=self)
        self.commands = agents_mod.agent_commands(
            self.home, self.store, senses=self, detect=detection_commands(self.home, self, hub.publish)["harness.detect"],
            cards=self.modules.cards, harness=self.modules.harness)
        self.modules.harness._agent_cmds_box.update(self.commands)
        self.tools = {fn.__name__: fn for fn in self.modules.tools}

    async def call(self, _method, path, _body):
        if path == "/v1/models":
            return {"data": MODELS}
        if path == "/harness/probe?name=codex" and self.installed:
            return {"installed": True, "signedIn": True, "version": "1.0.0", "path": str(self.codex)}
        return {}

    async def spawn(self, **args):
        return json.loads(await self.tools["agent.spawn"](**{"name": "Codex Scout", "role": "Reads code", **args}))

    async def sidebar(self):
        """What ui/brain.js loads for the sidebar."""
        return {row["id"]: row for row in (await self.commands["agents.list"]({}))["agents"] if not row.get("error")}


@pytest.fixture
def app(tmp_path):
    app = App(tmp_path.resolve())
    yield app
    app.store.close()


@pytest.mark.parametrize("said", ["codex", "Codex", " CODEX "])
async def test_a_codex_agent_lands_in_the_sidebar_with_the_least_access(app, said):
    assert "codex-scout" not in await app.sidebar()
    assert (await app.spawn(harness_id=said))["agent_id"] == "codex-scout"
    row = (await app.sidebar())["codex-scout"]
    assert (row["name"], row["harness"], row["harnessName"], row["model"], row["status"], row["archived"]) == ("Codex Scout", "codex", "Codex", None, "idle", False)
    assert row["scope"] == {"read": [], "write": [], "network": False, "terminal": False}


async def test_its_first_task_runs_in_codex_and_the_answer_comes_back(app):
    async with app.modules.harness:
        started = await app.spawn(harness_id="codex", task="Zähle die Dateien")
        run = app.modules.harness.runs[started["run_id"]]
        await run._task
        output = json.loads(await app.tools["agent.read_output"](run_id=started["run_id"]))
    assert (output["agent"], output["status"], output["text"]) == ("codex-scout", "done", "Codex: Zähle die Dateien")


async def test_every_refusal_says_what_to_do_and_leaves_no_agent_behind(app):
    refusals = [
        ({"harness_id": "codex-cli"}, "unknown_harness", ("claude-code", "codex", "deepagents", "gemini-cli")),
        ({"harness_id": "codex", "model": "gpt-5-codex"}, "model_unavailable", ("openai:gpt-5.5", "Leave model out")),
        ({"harness_id": "codex", "name": "../.."}, "bad_args", ("name",)),
    ]
    for args, code, hints in refusals:
        with pytest.raises(CommandError) as error:
            await app.spawn(**args)
        assert error.value.code == code and all(hint in str(error.value) for hint in hints), str(error.value)
    app.installed = False
    with pytest.raises(CommandError, match="npm install -g @openai/codex") as error:
        await app.spawn(harness_id="codex")
    assert error.value.code == "harness_missing"
    assert set(await app.sidebar()) == {agent["id"] for agent in load(app.home).agents} == {"main"}


async def test_a_name_that_is_taken_keeps_the_first_agent(app):
    await app.spawn(harness_id="codex")
    before = (app.home / "Agents" / "codex-scout" / "AGENT.md").read_bytes()
    with pytest.raises(CommandError) as error:
        await app.spawn(harness_id="codex", role="Something else")
    assert error.value.code == "already_exists"
    assert (app.home / "Agents" / "codex-scout" / "AGENT.md").read_bytes() == before


async def test_without_a_harness_the_agent_gets_the_model_tandem_runs_on(app, monkeypatch):
    monkeypatch.setattr(app.modules.harness, "default_model", lambda _agent: {"model": "gemini:gemini-3-flash", "harness": "deepagents"})
    await app.spawn(name="Helper")
    row = (await app.sidebar())["helper"]
    assert (row["harness"], row["model"]) == ("deepagents", "gemini:gemini-3-flash")


def test_the_model_sees_one_way_to_create_an_agent_and_its_choices(app):
    tools = {getattr(tool, "name", getattr(tool, "__name__", "")): tool for tool in _provider_tools(app.modules.tools)[0]}
    assert "spawn_agent" not in tools
    fields = tools["agent_spawn"].tool_call_schema.model_json_schema()["properties"]
    assert all(field.get("description") for field in fields.values()), fields
    assert all(name in fields["harness_id"]["description"] for name in ("codex", "claude-code", "gemini-cli", "deepagents"))
