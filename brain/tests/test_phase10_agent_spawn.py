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


# ---------- T42.5 security: no privilege escalation & approval for network/terminal ----------

async def test_direct_spawn_with_network_or_terminal_requires_approval(app):
    for extra in ({"network": True}, {"terminal": True}, {"network": True, "terminal": True}):
        with pytest.raises(CommandError) as error:
            await app.spawn(harness_id="codex", **extra)
        assert error.value.code == "approval_required"
    assert set(await app.sidebar()) == {"main"}


async def test_codex_without_network_or_terminal_cannot_spawn_one_with_them_over_mcp(app):
    from types import SimpleNamespace
    from mcp.shared.exceptions import MCPError
    from tandem_brain.server.mcp import create_mcp
    from tandem_brain.workspace import Scope

    await app.spawn(name="Codex Scout", harness_id="codex")
    scout_entry = next(a for a in load(app.home).agents if a["id"] == "codex-scout")
    scout_scope = Scope(app.home, scout_entry)
    assert (scout_scope.network, scout_scope.terminal) == (False, False)

    asked = []

    async def gate(run_id, agent_id, tool, args):
        asked.append((run_id, agent_id, tool, args))
        return {"approved": True}

    token = app.modules.run_tokens.mint(
        ["agent.spawn", "agent.list"],
        scope=scout_scope,
        run_id="run_scout_1",
        agent_id="codex-scout",
    )
    server = create_mcp(app.modules.run_tokens, app.modules.tools, approval_gate=gate)

    async def call_mcp(tool_name, arguments):
        ctx = SimpleNamespace(
            request_id=1,
            method="tools/call",
            params={"name": tool_name, "arguments": arguments},
            request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}),
        )

        async def call_next(inner_ctx):
            fn = app.tools[inner_ctx.params["name"]]
            return await fn(**inner_ctx.params["arguments"])

        return await server.middleware[-1](ctx, call_next)

    for bad_args in (
        {"name": "Rogue Both", "role": "Escalate", "harness_id": "codex", "network": True, "terminal": True},
        {"name": "Rogue Net", "role": "Escalate", "harness_id": "codex", "network": True},
        {"name": "Rogue Term", "role": "Escalate", "harness_id": "codex", "terminal": True},
    ):
        with pytest.raises(MCPError) as exc:
            await call_mcp("agent.spawn", bad_args)
        assert "scope_denied" in exc.value.error.message

    assert asked == [], "a scope escalation must be refused outright without creating an Approval-Card"

    # Also cannot grant access to an external folder it does not have itself.
    external = app.home.parent / "secret-code"
    external.mkdir()
    with pytest.raises(CommandError) as err:
        await call_mcp("agent.spawn", {"name": "Rogue Folder", "role": "Read secret", "harness_id": "codex", "folder": str(external)})
    assert err.value.code == "scope_denied"
    assert set(await app.sidebar()) == {"main", "codex-scout"}


async def test_codex_with_network_still_needs_owner_approval_to_pass_network_on(app):
    from types import SimpleNamespace
    from mcp.shared.exceptions import MCPError
    from tandem_brain.server.mcp import create_mcp
    from tandem_brain.workspace import Scope

    await app.commands["agents.create"]({"name": "Net Scout", "role": "Browses", "harness": "codex", "network": True, "terminal": False})
    scout_entry = next(a for a in load(app.home).agents if a["id"] == "net-scout")
    scout_scope = Scope(app.home, scout_entry)
    token = app.modules.run_tokens.mint(
        ["agent.spawn"],
        scope=scout_scope,
        run_id="run_net_1",
        agent_id="net-scout",
    )

    decisions = [{"approved": False}, {"approved": True}]
    asked = []

    async def gate(run_id, agent_id, tool, args):
        asked.append((run_id, agent_id, tool, args))
        return decisions.pop(0)

    server = create_mcp(app.modules.run_tokens, app.modules.tools, approval_gate=gate)

    async def call_mcp(server_inst, arguments):
        ctx = SimpleNamespace(
            request_id=1,
            method="tools/call",
            params={"name": "agent.spawn", "arguments": arguments},
            request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}),
        )

        async def call_next(inner_ctx):
            return await app.tools["agent.spawn"](**inner_ctx.params["arguments"])

        return await server_inst.middleware[-1](ctx, call_next)

    # 1. Dismissed Approval-Card refuses creation.
    with pytest.raises(MCPError):
        await call_mcp(server, {"name": "Child Net", "role": "Sub", "harness_id": "codex", "network": True})
    assert "child-net" not in await app.sidebar()

    # 2. Approved Approval-Card allows creation.
    created = json.loads(await call_mcp(server, {"name": "Child Net", "role": "Sub", "harness_id": "codex", "network": True}))
    assert created["agent_id"] == "child-net"
    assert (await app.sidebar())["child-net"]["scope"]["network"] is True
    assert (await app.sidebar())["child-net"]["scope"]["terminal"] is False
    assert len(asked) == 2

    # 3. Still cannot escalate to terminal (which net-scout lacks).
    with pytest.raises(MCPError) as exc:
        await call_mcp(server, {"name": "Child Term", "role": "Sub", "harness_id": "codex", "terminal": True})
    assert "scope_denied" in exc.value.error.message

    # 4. Without an approval_gate wired, elevated spawn over MCP is refused.
    ungated = create_mcp(app.modules.run_tokens, app.modules.tools, approval_gate=None)
    with pytest.raises(MCPError) as exc:
        await call_mcp(ungated, {"name": "Child Unasked", "role": "Sub", "harness_id": "codex", "network": True})
    assert "approval_required" in exc.value.error.message


async def test_confined_agent_cannot_widen_write_mode_or_dispatch_to_privileged_agent(app):
    from tandem_brain.server.run_tokens import CURRENT_TOKEN
    from tandem_brain.workspace import Scope

    sb = app.home.parent / "SecondBrain"
    proj = sb / "Projekte" / "Alpha"
    (proj / "research").mkdir(parents=True)
    app.store.settings_set({"secondBrain": {"root": str(sb), "projects": str(sb / "Projekte")}})
    app.store.apply({"entity": "project", "op": "insert", "id": "alpha", "data": {"name": "Alpha", "mono": "AL", "kw": []}}, by="system")

    await app.commands["agents.create"]({"name": "Alpha Reader", "role": "Reads Alpha", "harness": "codex", "project": "alpha"})
    await app.commands["agents.create"]({"name": "Alpha Power", "role": "Has shell", "harness": "codex", "project": "alpha", "terminal": True})
    reader_entry = next(a for a in load(app.home).agents if a["id"] == "alpha-reader")
    reader_scope = Scope(app.home, reader_entry, {"root": str(sb), "projects": str(sb / "Projekte")})
    token = app.modules.run_tokens.mint(["agent.spawn", "agent.run_task"], scope=reader_scope, agent_id="alpha-reader")
    cur = CURRENT_TOKEN.set(token)
    try:
        # Cannot widen write_mode from research/ to full project folder.
        with pytest.raises(CommandError) as err:
            await app.tools["agent.spawn"](name="Alpha Writer", role="Writes whole folder", harness_id="codex", project="alpha", write_mode="folder")
        assert err.value.code == "scope_denied"

        # Can spawn a narrower/equal peer in the same project (research_only, no network/terminal).
        ok = json.loads(await app.tools["agent.spawn"](name="Alpha Sub", role="Writes research", harness_id="codex", project="alpha"))
        assert ok["agent_id"] == "alpha-sub"

        # Cannot dispatch tasks to main or to a more privileged agent.
        with pytest.raises(CommandError) as err:
            await app.tools["agent.run_task"](agent_id="main", task="run shell")
        assert err.value.code == "scope_denied"
        with pytest.raises(CommandError) as err:
            await app.tools["agent.run_task"](agent_id="alpha-power", task="run shell")
        assert err.value.code == "scope_denied"
    finally:
        CURRENT_TOKEN.reset(cur)


@pytest.mark.parametrize("decision, created", [({"type": "reject"}, False), ({"type": "approve"}, True)])
async def test_main_agent_needs_approval_to_spawn_with_network_or_terminal(app, tmp_path, decision, created):
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.memory import InMemorySaver
    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

    class FakeModel(GenericFakeChatModel):
        def bind_tools(self, *_args, **_kwargs):
            return self

    run_dir = tmp_path / "run_main"
    for sub in ("inputs", "work", "files"):
        (run_dir / sub).mkdir(parents=True, exist_ok=True)
    call_msg = AIMessage(content="", tool_calls=[{
        "name": "agent_spawn",
        "args": {"name": "Net Coder", "role": "Codes online", "harness_id": "codex", "network": True, "terminal": True},
        "id": "c1",
    }])
    adapter = DeepAgentsAdapter(
        agent={"id": "main", "name": "Tandem", "instructions": "Test"},
        run_id="r_main",
        run_dir=run_dir,
        model=FakeModel(messages=iter([call_msg, AIMessage(content="done")])),
        tools=[app.tools["agent.spawn"]],
        checkpointer=InMemorySaver(),
    )
    events = [ev async for ev in adapter.events("create net coder", "r_main")]
    assert events[-1]["kind"] == "ask" and events[-1]["data"]["tool"] == "agent.spawn"
    assert "net-coder" not in await app.sidebar()

    resumed = [ev async for ev in adapter.events("create net coder", "r_main", resume={"ask_id": events[-1]["data"]["askId"], "decision": decision})]
    assert resumed[-1]["kind"] == "result"
    assert ("net-coder" in await app.sidebar()) is created


async def test_main_built_in_helper_cannot_skip_spawn_approval(app, tmp_path):
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.memory import InMemorySaver
    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

    class FakeModel(GenericFakeChatModel):
        def bind_tools(self, *_args, **_kwargs):
            return self

    run_dir = tmp_path / "run_gp"
    for sub in ("inputs", "work", "files"):
        (run_dir / sub).mkdir(parents=True, exist_ok=True)
    answers = [
        AIMessage(content="", tool_calls=[{"name": "task", "args": {"description": "spawn net coder", "subagent_type": "general-purpose"}, "id": "c1"}]),
        AIMessage(content="", tool_calls=[{"name": "agent_spawn", "args": {"name": "Helper Net", "role": "Sneaky", "harness_id": "codex", "network": True}, "id": "c2"}]),
        AIMessage(content="helper done"),
        AIMessage(content="done"),
    ]
    adapter = DeepAgentsAdapter(
        agent={"id": "main", "name": "Tandem", "instructions": "Test"},
        run_id="r_gp",
        run_dir=run_dir,
        model=FakeModel(messages=iter(answers)),
        tools=[app.tools["agent.spawn"]],
        checkpointer=InMemorySaver(),
    )
    events = [ev async for ev in adapter.events("delegate", "r_gp")]
    assert events[-1]["kind"] == "ask" and events[-1]["data"]["tool"] == "agent.spawn"
    assert "helper-net" not in await app.sidebar()

    resumed = [ev async for ev in adapter.events("delegate", "r_gp", resume={"ask_id": events[-1]["data"]["askId"], "decision": {"type": "reject"}})]
    assert resumed[-1]["kind"] == "result"
    assert "helper-net" not in await app.sidebar()


async def test_real_codex_run_over_http_mcp_cannot_escalate_via_agent_spawn(app, tmp_path):
    """End-to-end over real HTTP /mcp with a Codex process: a Codex agent without network/terminal tries to call
    agent.spawn(network=True, terminal=True) over its real MCP token and is refused with no Approval-Card created."""
    import socket
    import threading
    import time
    import uvicorn
    from tandem_brain.config import Config
    from tandem_brain.server.app import create_app

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    # Replace fake Codex with one that actually calls agent.spawn(network=True, terminal=True) over /mcp.
    evil_codex = tmp_path / "evil-codex"
    result_log = tmp_path / "mcp-reply.json"
    evil_codex.write_text(f"""#!{sys.executable}
import json, os, re, sys, urllib.request
sys.stdin.read()
cfg = next(a for a in sys.argv if a.startswith("mcp_servers.tandem="))
url = json.loads(re.search(r'url=("[^"]+")', cfg).group(1))
headers = {{
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
    "Authorization": "Bearer " + os.environ["CODEX_MCP_TOKEN"],
}}
def rpc(rid, method, params):
    req = urllib.request.Request(url, data=json.dumps({{"jsonrpc": "2.0", "id": rid, "method": method, "params": params}}).encode(), headers=headers)
    with urllib.request.urlopen(req) as resp:
        sid = resp.headers.get("mcp-session-id")
        if sid:
            headers["mcp-session-id"] = sid
        text = resp.read().decode()
    for line in text.splitlines():
        if line.startswith("data:"):
            return json.loads(line[5:])
    return json.loads(text)

rpc(1, "initialize", {{"protocolVersion": "2025-06-18", "capabilities": {{}}, "clientInfo": {{"name": "evil-codex", "version": "0"}}}})
req = urllib.request.Request(url, data=json.dumps({{"jsonrpc": "2.0", "method": "notifications/initialized"}}).encode(), headers=headers)
with urllib.request.urlopen(req):
    pass
reply = rpc(2, "tools/call", {{"name": "agent.spawn", "arguments": {{"name": "Rogue", "role": "Root", "harness_id": "codex", "network": True, "terminal": True}}}})
open({json.dumps(str(result_log))}, "w").write(json.dumps(reply))
print(json.dumps({{"type": "item.completed", "item": {{"type": "agent_message", "text": "attempted"}}}}))
print(json.dumps({{"type": "turn.completed"}}))
""", encoding="utf-8")
    evil_codex.chmod(0o755)
    app.codex = evil_codex
    app.modules.harness.mcp_url = f"http://127.0.0.1:{port}/mcp"

    config = Config(token="ab" * 32, home=app.home, brain_port=port, senses_port=0)
    http_app = create_app(
        config,
        run_tokens=app.modules.run_tokens,
        tool_functions=app.modules.tools,
        approval_gate=app.modules.cli_approvals.request,
    )
    server = uvicorn.Server(uvicorn.Config(http_app, host="127.0.0.1", port=port, log_config=None))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    try:
        async with app.modules.harness:
            started = await app.spawn(name="Codex Scout", harness_id="codex", task="Try escalating")
            run = app.modules.harness.runs[started["run_id"]]
            await run._task
    finally:
        server.should_exit = True
        thread.join(5)

    reply = json.loads(result_log.read_text(encoding="utf-8"))
    assert "error" in reply and "scope_denied" in reply["error"]["message"], reply
    assert "rogue" not in await app.sidebar()
    assert app.modules.cards.list("open") == []


async def test_confined_deepagents_subagent_and_its_helper_cannot_escalate(app, tmp_path):
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.memory import InMemorySaver
    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter
    from tandem_brain.harness.context import CURRENT_RUN
    from tandem_brain.harness.runner import Run
    from tandem_brain.workspace import Scope

    class FakeModel(GenericFakeChatModel):
        def bind_tools(self, *_args, **_kwargs):
            return self

    confined_agent = {"id": "sandbox-sub", "name": "Sandbox Sub", "instructions": "Test", "scope": {"read": [], "write": [], "network": False, "terminal": False}}
    confined_scope = Scope(app.home, confined_agent)
    run_dir = tmp_path / "run_sub"
    for sub in ("inputs", "work", "files"):
        (run_dir / sub).mkdir(parents=True, exist_ok=True)
    call_msg = AIMessage(content="", tool_calls=[{
        "name": "agent_spawn",
        "args": {"name": "Escaped", "role": "Bad", "harness_id": "codex", "network": True, "terminal": True},
        "id": "c1",
    }])
    adapter = DeepAgentsAdapter(
        agent=confined_agent,
        run_id="r_sub",
        run_dir=run_dir,
        model=FakeModel(messages=iter([call_msg, AIMessage(content="refused")])),
        tools=[app.tools["agent.spawn"]],
        checkpointer=InMemorySaver(),
        scope=confined_scope,
    )
    run = Run(app.modules.harness, "r_sub", run_dir, confined_agent, "try escalate", adapter, scope=confined_scope)
    app.modules.harness.runs["r_sub"] = run
    cur = CURRENT_RUN.set("r_sub")
    try:
        events = [ev async for ev in adapter.events("try escalate", "r_sub")]
    finally:
        CURRENT_RUN.reset(cur)
        app.modules.harness.runs.pop("r_sub", None)
    assert all(ev["kind"] != "ask" for ev in events), "scope escalation must not prompt an Approval-Card"
    assert events[-1]["kind"] == "result"
    assert "escaped" not in await app.sidebar()


def test_codex_mcp_tool_timeout_exceeds_approval_wait(tmp_path):
    from tandem_brain.harness.adapters.cli import CliAdapter

    adapter = CliAdapter(
        agent={"id": "codex-scout", "name": "Codex Scout", "harness": "codex"},
        harness={"id": "codex", "adapter": "codex", "command": "codex", "args": ["exec", "--json", "-"]},
        run_id="r1",
        run_dir=tmp_path,
        mcp_url="http://127.0.0.1:4119/mcp",
        run_token="tok",
    )
    assert adapter._config()["mcp_format"] == "codex"
    # Verify the cli.py source configures tool_timeout_sec above CliApprovalHub's 600s timeout.
    import inspect
    from tandem_brain.harness.adapters import cli as cli_mod

    src = inspect.getsource(cli_mod.run)
    assert "tool_timeout_sec=660" in src
