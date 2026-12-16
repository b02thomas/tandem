"""T19.3 (Phase 3, CONTRACTS §18): the runner enforces an agent's scope for every harness. Per adapter the same four
cases: writing research/x.md is allowed, context/x.md is refused, sources/x.pdf is refused even with
`scope.write: [<project>]`, and reading outside the project is refused. Synthetic workspaces in tmp_path only."""

import json
import shutil
import socket
import stat
import sys
import threading
import time
from pathlib import Path

import pytest
import uvicorn

from tandem_brain.config import Config
from tandem_brain.harness import Harness
from tandem_brain.harness.adapters.deepagents import _backend
from tandem_brain.harness.fs_tools import FS_TOOLS, create_tools, run_tool_names
from tandem_brain.server.app import create_app
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.workspace import Scope

TEMPLATES = Path(__file__).resolve().parents[2] / "templates" / "workspace" / "Harnesses"
TOKEN = "ef" * 32


def brain(tmp_path: Path) -> tuple[Path, Path, Path]:
    home = tmp_path / "Tandem"
    (home / "Data").mkdir(parents=True)
    root = tmp_path / "Ada OS"
    project = root / "Projekte" / "Verein"
    for slot in ("context", "research", "sources"):
        (project / slot).mkdir(parents=True)
    (project / "context" / "satzung.md").write_text("Satzung", encoding="utf-8")
    other = root / "Projekte" / "Other"
    other.mkdir()
    (other / "secret.md").write_text("not yours", encoding="utf-8")
    (home / "Data" / "settings.json").write_text(json.dumps({"secondBrain": {"root": str(root), "projects": str(root / "Projekte")}}), encoding="utf-8")
    return home, root, project.resolve()


def agent(project: Path, *, write_project: bool = False, harness: str = "claude-code", **scope) -> dict:
    write = [str(project)] if write_project else [str(project / "research")]
    return {"id": "verein-butler", "name": "Verein Butler", "harness": harness, "project": "verein",
            "scope": {"read": [str(project)], "write": write, "network": False, "terminal": False, **scope}}


# ---------- deepagents: the scoped backend and its permission rules ----------

def verdict(backend, permissions, operation: str, path: str) -> str:
    from deepagents.middleware.filesystem import _check_fs_permission

    if _check_fs_permission(permissions, operation, path) == "deny":
        return "deny"
    if operation == "read":
        try:
            return "allow" if "Error" not in str(backend.read(path)) else "deny"
        except ValueError:  # deepagents refuses a path that climbs out of its root
            return "deny"
    return "allow" if backend.write(path, "x").error is None else "deny"


def test_deepagents_writes_research_only_and_never_sources(tmp_path):
    home, _, project = brain(tmp_path)
    backend, permissions = _backend(tmp_path / "run", Scope(home, agent(project)))
    assert verdict(backend, permissions, "write", "/scope/0/research/x.md") == "allow"
    assert (project / "research" / "x.md").read_text(encoding="utf-8") == "x"
    assert verdict(backend, permissions, "write", "/scope/0/context/x.md") == "deny"
    assert verdict(backend, permissions, "write", "/scope/0/sources/x.pdf") == "deny"
    assert not (project / "context" / "x.md").exists() and not (project / "sources" / "x.pdf").exists()

    wide_backend, wide = _backend(tmp_path / "run2", Scope(home, agent(project, write_project=True)))
    for path in ("/scope/0/sources/x.pdf", "/scope/0/SOURCES/x.pdf", "/scope/0/ſources/x.pdf"):
        assert verdict(wide_backend, wide, "write", path) == "deny", path
    assert not any((project / "sources").iterdir())


def test_deepagents_reads_the_project_but_nothing_outside_it(tmp_path):
    home, _, project = brain(tmp_path)
    backend, permissions = _backend(tmp_path / "run", Scope(home, agent(project)))
    assert verdict(backend, permissions, "read", "/scope/0/context/satzung.md") == "allow"
    for path in ("/scope/0/../Other/secret.md", "/Other/secret.md", str(project.parent / "Other" / "secret.md")):
        assert verdict(backend, permissions, "read", path) == "deny", path


# ---------- the scoped file tools and the tool allowlist ----------

def _tool(name, kind=None):
    def fn() -> str:
        return name
    fn.__name__ = name
    if kind:
        fn.tandem_reach = kind
    return fn


def test_run_tool_names_follows_the_declared_reach_and_denies_undeclared_tools(tmp_path):
    home, _, project = brain(tmp_path)
    scoped = Scope(home, agent(project))
    tools = {name: _tool(name, kind) for name, kind in (
        ("log_workout", "local"), ("mail_search", "network"), ("screen.act", "terminal"), ("mystery", None), ("fs_write", None))}
    assert run_tool_names(tools, scoped) == ("fs_list", "fs_read", "fs_write", "log_workout")
    assert run_tool_names(tools, None) == ("log_workout",), "deepagents uses its backend, not the file tools"
    assert run_tool_names(tools, None, network=True, terminal=True) == ("log_workout", "mail_search", "screen.act")
    no_folders = Scope(home, {"id": "x", "name": "X", "harness": "claude-code", "scope": {"read": [], "write": []}})
    assert run_tool_names(tools, no_folders) == ("log_workout",)
    assert (scoped.network, scoped.terminal) == (False, False)


class _Senses:
    async def call(self, *args, **kwargs):
        return {}


def test_every_brain_tool_declares_its_reach_and_a_confined_agent_gets_nothing_that_leaves(tmp_path):
    """The review's probe (16.12.): mail, screen and stage tools reached a `network: false` agent by name gaps."""
    from tandem_brain.events import Hub
    from tandem_brain.harness.fs_tools import REACH
    from tandem_brain.main import compose_modules
    from tandem_brain.store import Store

    config = Config(token="ab" * 32, home=tmp_path, brain_port=4112, senses_port=0)
    modules = compose_modules(config, Store(tmp_path / "tandem.db"), Hub(), senses=_Senses())
    tools = {getattr(t, "name", getattr(t, "__name__", "")): t for t in modules.tools}
    undeclared = sorted(name for name, tool in tools.items() if getattr(tool, "tandem_reach", None) not in REACH)
    assert undeclared == []
    confined = set(run_tool_names(tools, None))
    leaving = {"mail_search", "mail_read_thread", "mail_draft", "mail_send", "screen.act", "screen.task", "stage.open", "mcp_call"}
    assert leaving & tools.keys() == leaving, "the probe must still see the real tools"
    assert not confined & leaving
    assert {"cards.prepare", "log_workout"} <= confined


# ---------- claude-code through the CLI adapter, a fake `claude` and the real /mcp ----------

FAKE = """#!{python}
import asyncio, json, os, sys
import httpx2
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

args = sys.argv[1:]
cfg = json.load(open(args[args.index("--mcp-config") + 1]))["mcpServers"]["tandem"]
sys.stdin.read()
CALLS = json.loads(os.environ["FAKE_CALLS"])

async def main():
    out = []
    async with httpx2.AsyncClient(headers=cfg["headers"]) as http:
        async with streamable_http_client(cfg["url"], http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                listed = [t.name for t in (await session.list_tools()).tools]
                for name, arguments in CALLS:
                    result = await session.call_tool(name, arguments)
                    out.append({{"tool": name, "error": result.is_error, "text": result.content[0].text if result.content else ""}})
    return {{"argv": args, "listed": listed, "calls": out}}

print(json.dumps({{"type": "result", "result": json.dumps(asyncio.run(main()))}}), flush=True)
"""


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def served(tmp_path):
    tokens = RunTokens()
    config = Config(token=TOKEN, home=tmp_path / "server-home", brain_port=free_port(), senses_port=0)
    functions = create_tools(tokens)
    app = create_app(config, run_tokens=tokens, tool_functions=functions)
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=config.brain_port, log_config=None))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{config.brain_port}/mcp", tokens, functions
    server.should_exit = True
    thread.join(5)


class Models:
    def chat_model(self, model_id):
        return f"model:{model_id}"


async def run_claude_code(tmp_path, served, monkeypatch, calls, *, write_project=False):
    url, tokens, functions = served
    home, _, project = brain(tmp_path)
    shutil.copytree(TEMPLATES / "claude-code", home / "Harnesses" / "claude-code")
    fake = tmp_path / "claude"
    fake.write_text(FAKE.format(python=sys.executable), encoding="utf-8")
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    folder = home / "Agents" / "verein-butler"
    folder.mkdir(parents=True)
    write = str(project) if write_project else str(project / "research")
    (folder / "AGENT.md").write_text(
        f"---\nname: Verein Butler\nharness: claude-code\nproject: verein\nscope:\n  read: [\"{project}\"]\n  write: [\"{write}\"]\n"
        "  network: false\n  terminal: false\n---\nDrafts replies.\n", encoding="utf-8")
    monkeypatch.setenv("FAKE_CALLS", json.dumps(calls))
    probes = {"claude-code": {"installed": True, "path": str(fake), "env": {}}}
    async with Harness(home, models=Models(), tools=functions, run_tokens=tokens, mcp_url=url, probes=probes) as runner:
        run = await runner.start("verein-butler", "Draft the reply")
        result = None
        async for event in run.events():
            if event["kind"] == "result":
                result = event["data"]
    assert result and "text" in result, result
    return json.loads(result["text"]), project


async def test_claude_code_writes_research_and_is_refused_context_and_outside(tmp_path, served, monkeypatch):
    outside = str(tmp_path / "Ada OS" / "Projekte" / "Other" / "secret.md")
    seen, project = await run_claude_code(tmp_path, served, monkeypatch, [
        ["fs_write", {"path": "research/x.md", "content": "draft"}],
        ["fs_write", {"path": "context/x.md", "content": "no"}],
        ["fs_read", {"path": "../Other/secret.md"}],
        ["fs_read", {"path": outside}],
        ["fs_read", {"path": "context/satzung.md"}],
        ["fs_list", {"path": "."}],
    ])
    argv = seen["argv"]
    assert argv[argv.index("--tools") + 1] == ""
    assert argv[argv.index("--allowedTools") + 1] == "mcp__tandem__fs_list,mcp__tandem__fs_read,mcp__tandem__fs_write"
    assert sorted(seen["listed"]) == list(FS_TOOLS)
    write_research, write_context, read_up, read_abs, read_own, listing = seen["calls"]
    assert not write_research["error"] and (project / "research" / "x.md").read_text(encoding="utf-8") == "draft"
    assert write_context["error"] and "outside its declared scope" in write_context["text"]
    assert not (project / "context" / "x.md").exists()
    assert read_up["error"] and read_abs["error"] and "not yours" not in read_up["text"] + read_abs["text"]
    assert not read_own["error"] and read_own["text"] == "Satzung"
    assert json.loads(listing["text"]) == ["context", "research", "sources"]


async def test_claude_code_cannot_write_sources_even_with_the_whole_project(tmp_path, served, monkeypatch):
    seen, project = await run_claude_code(tmp_path, served, monkeypatch, [
        ["fs_write", {"path": "sources/x.pdf", "content": "forged"}],
        ["fs_write", {"path": "Sources/x.pdf", "content": "forged"}],
        ["fs_write", {"path": "context/notes.md", "content": "allowed with the wider scope"}],
    ], write_project=True)
    lower, upper, context = seen["calls"]
    assert lower["error"] and upper["error"] and "read-only" in lower["text"] and "read-only" in upper["text"]
    assert not any((project / "sources").iterdir())
    assert not context["error"]


async def test_a_token_without_a_scope_reaches_no_files(tmp_path, served):
    url, tokens, functions = served
    from tandem_brain.server.run_tokens import CURRENT_TOKEN

    token = tokens.mint(FS_TOOLS)
    fs_read = next(f for f in functions if f.__name__ == "fs_read")
    CURRENT_TOKEN.set(token)
    from mcp.server.mcpserver.exceptions import ToolError
    with pytest.raises(ToolError, match="scope_denied"):
        await fs_read("context/satzung.md")


def test_deepagents_prompt_names_the_mounted_folders(tmp_path):
    from tandem_brain.harness.adapters.deepagents import _prompt

    home, _, project = brain(tmp_path)
    prompt = _prompt({"id": "a", "name": "A"}, Scope(home, agent(project)))
    assert f"/scope/0/ is {project}" in prompt and f"/scope/1/ is {project / 'research'}" in prompt
    assert "Your folders" not in _prompt({"id": "a", "name": "A"})


async def test_a_cli_agent_without_a_model_keeps_its_harness_and_its_own_default_model(tmp_path):
    """Review 16.12.: a codex agent without a model got the chat role's anthropic model and failed with `-m`."""
    from tandem_brain import workspace

    home, _, project = brain(tmp_path)
    shutil.copytree(TEMPLATES / "codex", home / "Harnesses" / "codex")
    runner = Harness(home, models=Models(), tools=(), default_model=lambda _agent: {"harness": "claude-code", "model": "anthropic:claude-sonnet-5-5"})
    selected = await runner._configured_agent(agent(project, harness="codex"), workspace.load(home))
    assert selected["harness"] == "codex" and "model" not in selected


async def test_gemini_cli_runs_with_its_own_shell_web_and_file_tools_switched_off(tmp_path, served):
    url, tokens, functions = served
    home, _, project = brain(tmp_path)
    shutil.copytree(TEMPLATES / "gemini-cli", home / "Harnesses" / "gemini-cli")
    fake = tmp_path / "gemini"
    fake.write_text(f"#!{sys.executable}\nimport json, os, sys\nsys.stdin.read()\n"
                    "print(json.dumps({'type': 'result', 'result': open(os.environ['GEMINI_CLI_SYSTEM_SETTINGS_PATH']).read()}))\n",
                    encoding="utf-8")
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    folder = home / "Agents" / "gem"
    folder.mkdir(parents=True)
    (folder / "AGENT.md").write_text(f"---\nname: Gem\nharness: gemini-cli\nscope:\n  read: [\"{project}\"]\n  write: [\"{project / 'research'}\"]\n---\nx\n", encoding="utf-8")
    probes = {"gemini-cli": {"installed": True, "path": str(fake), "env": {}}}
    async with Harness(home, models=Models(), tools=functions, run_tokens=tokens, mcp_url=url, probes=probes) as runner:
        run = await runner.start("gem", "hi")
        result = None
        async for event in run.events():
            if event["kind"] == "result":
                result = event["data"]
    excluded = json.loads(result["text"])["tools"]["exclude"]
    assert {"run_shell_command", "web_fetch", "google_web_search", "write_file", "replace", "read_file"} <= set(excluded)
