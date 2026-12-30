from pathlib import Path

import pytest

from tandem_brain.chat import Chat
from tandem_brain.errors import CommandError
from tandem_brain.harness import Harness as HarnessRunner
from tandem_brain.store import Store


def workspace(root: Path) -> Path:
    (root / "Agents" / "main").mkdir(parents=True)
    (root / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Tandem\nharness: scripted\ntype: organizer\n---\nMain assistant.\n", encoding="utf-8"
    )
    (root / "Agents" / "scout").mkdir()
    (root / "Agents" / "scout" / "AGENT.md").write_text(
        "---\nname: Scout\nharness: scripted\ntype: researcher\n---\nResearch assistant.\n", encoding="utf-8"
    )
    (root / "Harnesses" / "scripted").mkdir(parents=True)
    (root / "Harnesses" / "scripted" / "HARNESS.toml").write_text('name = "Scripted"\nadapter = "scripted"\n', encoding="utf-8")
    return root


class StartedRun:
    id = "run_0123456789abcdef0123456789abcdef"
    agent = {"id": "main", "sandbox": "scoped"}


class Harness:
    def __init__(self, root):
        self.root = root
        self.started = []

    async def start(self, agent, task):
        if agent not in {"main", "scout"}:
            raise CommandError("invalid_agent", f"Agent {agent} is missing or invalid")
        self.started.append((agent, task))
        return StartedRun()


class CatalogModels:
    def __init__(self, models):
        self.catalog = models

    async def list_models(self):
        return self.catalog

    def chat_model(self, model_id):
        return model_id


class CaptureAdapter:
    def __init__(self, *, agent, **_kwargs):
        self.agent = agent

    async def events(self, task, thread_id, *, resume=None):
        yield {"kind": "result", "data": {"text": "ok"}}


@pytest.fixture
def store(tmp_path):
    value = Store(tmp_path / "store.db")
    yield value
    value.close()


@pytest.mark.asyncio
async def test_chat_send_streams_run_event_and_persists_assistant_reply(tmp_path, store):
    root = workspace(tmp_path)
    harness, published = Harness(root), []
    chat = Chat(harness, store, lambda name, event: published.append((name, event)))

    result = await chat.commands()["chat.send"]({"agent": "main", "text": "  Hello Tandem  "})

    assert result["runId"] == StartedRun.id
    assert result["threadId"].startswith("thr_")
    assert harness.started == [("main", "Hello Tandem")]
    assert [row["who"] for row in store.read({"entity": "message"})] == ["me"]
    assert store.read({"entity": "run", "id": StartedRun.id})[0]["status"] == "running"

    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "progress", "data": {"text": "working"}})
    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "result", "data": {"text": "Hello back"}})

    assert [row["text"] for row in store.read({"entity": "message"})] == ["Hello Tandem", "Hello back"]
    assert store.read({"entity": "run", "id": StartedRun.id})[0]["status"] == "done"
    assert [name for name, _ in published] == ["run", "run"]


@pytest.mark.asyncio
async def test_mention_creates_handoff_lane_and_returns_to_source_thread(tmp_path, store):
    root = workspace(tmp_path)
    harness = Harness(root)
    chat = Chat(harness, store, lambda *_: None)

    await chat.commands()["chat.mention"]({"agent": "main", "target": "scout", "text": "Find the source"})
    messages = store.read({"entity": "message"})

    assert harness.started == [("scout", "Find the source")]
    assert messages[0]["agent"] == "main" and messages[0]["who"] == "me"
    assert messages[1]["agent"] == "main" and messages[1]["card"] == {
        "agent": "scout", "lane": StartedRun.id, "title": "Find the source", "go": "chat",
    }

    chat.on_run_event({"runId": StartedRun.id, "agent": "scout", "kind": "result", "data": {"text": "Found it"}})
    reply = store.read({"entity": "message"})[-1]
    assert (reply["agent"], reply["who"], reply["text"]) == ("main", "scout", "Found it")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "data", "expected"),
    [("failed", {"status": "failed", "error": "provider offline"}, "Run failed: provider offline"),
     ("cancelled", {"status": "cancelled"}, "Run cancelled")],
)
async def test_failed_or_cancelled_run_is_visible_in_chat(tmp_path, store, status, data, expected):
    root = workspace(tmp_path)
    chat = Chat(Harness(root), store, lambda *_: None)
    await chat.commands()["chat.send"]({"agent": "main", "text": "Run this"})

    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "result", "data": data})

    assert store.read({"entity": "message"})[-1]["text"] == expected
    assert store.read({"entity": "run", "id": StartedRun.id})[0]["status"] == status


@pytest.mark.asyncio
async def test_chat_rejects_empty_text_and_unknown_agents(tmp_path, store):
    harness = Harness(workspace(tmp_path))
    chat = Chat(harness, store, lambda *_: None)

    with pytest.raises(Exception, match="text must be a non-empty string"):
        await chat.commands()["chat.send"]({"agent": "main", "text": "  "})
    with pytest.raises(Exception, match="Agent absent is missing or invalid"):
        await chat.commands()["chat.send"]({"agent": "absent", "text": "Hi"})


@pytest.mark.asyncio
async def test_harness_uses_workspace_prompt_skills_and_harness_only_model(tmp_path):
    root = workspace(tmp_path)
    (root / "AGENTS.md").write_text("Workspace safety rules.", encoding="utf-8")
    (root / "CONTEXT.md").write_text("Workspace routing context.", encoding="utf-8")
    (root / "Skills" / "research").mkdir(parents=True)
    (root / "Skills" / "research" / "SKILL.md").write_text("Research skill instructions.", encoding="utf-8")
    (root / "Harnesses" / "claude-code").mkdir()
    (root / "Harnesses" / "claude-code" / "HARNESS.toml").write_text(
        'name = "Claude Code"\nadapter = "scripted"\n', encoding="utf-8"
    )
    manager = HarnessRunner(
        root,
        models=CatalogModels([{"id": "claude:opus", "harnessOnly": "claude-code"}]),
        default_model=lambda _agent: {"model": "claude:opus"},
        adapter_factories={"scripted": CaptureAdapter},
    )
    async with manager:
        run = await manager.start("main", "Answer")
        assert run.agent["harness"] == "claude-code"
        assert "model" not in run.agent
        stable, now = run.adapter.agent["instructions"].split("\n\n## Now\n\n")
        assert "UTC" in now
        assert stable.splitlines() == [
            "## Workspace rules", "", "Workspace safety rules.", "", "## Workspace context", "",
            "Workspace routing context.", "", "## Skill: research", "", "Research skill instructions.",
            "", "## Agent instructions", "", "Main assistant.",
        ]
        [event async for event in run.events()]


@pytest.mark.asyncio
async def test_manual_automation_starts_a_lane_without_writing_a_dm(tmp_path, store):
    harness = Harness(workspace(tmp_path))
    chat = Chat(harness, store, lambda *_: None)
    args = {"agent": "main", "name": "Daily brief", "note": "Summarize my notes"}
    run = await chat.commands()["runs.start"](args)
    assert harness.started == [("main", args["note"])]
    chat.on_run_event({**run, "kind": "result", "data": {"status": "failed", "error": "offline"}})
    lane, = store.read({"entity": "run"})
    assert lane["name"] == "Daily brief" and lane["status"] == "failed"
    assert not store.read({"entity": "message"})


@pytest.mark.asyncio
async def test_chat_persists_normalized_tool_steps_on_reply(tmp_path, store):
    root = workspace(tmp_path)
    chat = Chat(Harness(root), store, lambda *_: None)
    await chat.commands()["chat.send"]({"agent": "main", "text": "Prüfe Orca"})

    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "step", "data": {"tool": "shell.run", "args": {"command": "orca status"}, "status": "running"}})
    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "step", "data": {"tool": "shell.run", "status": "done", "result": "3 Zeilen"}})
    chat.on_run_event({"runId": StartedRun.id, "agent": "main", "kind": "result", "data": {"text": "Orca läuft."}})

    reply = store.read({"entity": "message"})[-1]
    assert reply["text"] == "Orca läuft."
    assert len(reply["steps"]) == 1
    assert reply["steps"][0]["label"] == "Terminal: orca status"
    assert reply["steps"][0]["result"] == "3 Zeilen"
    assert reply["steps"][0]["status"] == "done"


def test_cli_event_normalizes_claude_codex_gemini_tool_steps():
    from tandem_brain.harness.adapters.cli import _event, _progress_text

    # Tool use blocks do not leak raw "→ ..." lines into live reply progress
    assert _progress_text([{"type": "tool_use", "name": "mcp__tandem__shell_run"}]) == ""

    # Claude Code assistant tool_use step
    claude_ev = _event("step", {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "mcp__tandem__shell_run", "input": {"command": "orca status"}}]}}, "assistant")
    assert claude_ev is not None
    assert claude_ev["data"]["label"] == "Terminal: orca status"
    assert claude_ev["data"]["status"] == "running"

    # Claude Code text-only assistant chunk does not emit bogus step
    assert _event("step", {"type": "assistant", "message": {"content": [{"type": "text", "text": "Hallo"}]}}, "assistant") is None

    # Codex command_execution step
    codex_ev = _event("step", {"type": "item.completed", "item": {"type": "command_execution", "command": "orca status", "exit_code": 0, "aggregated_output": "ready\n"}}, "command_execution")
    assert codex_ev is not None
    assert codex_ev["data"]["label"] == "Terminal: orca status"
    assert codex_ev["data"]["status"] == "done"

    # Gemini CLI tool_use step
    gemini_ev = _event("step", {"type": "tool_use", "tool_name": "mcp__tandem__fs_read", "parameters": {"path": "README.md"}}, "tool_use")
    assert gemini_ev is not None
    assert gemini_ev["data"]["label"] == "Liest README.md"


@pytest.mark.asyncio
async def test_main_scope_machine_read_blocks_secrets_and_shell_respects_terminal_flag(tmp_path):
    from tandem_brain.harness.context import CURRENT_RUN
    from tandem_brain.server.run_tokens import RunTokens
    from tandem_brain.tools.shell import create_tools
    from tandem_brain.workspace import Scope

    home = tmp_path / "Tandem"
    home.mkdir()
    main_agent = {"id": "main", "name": "Tandem", "harness": "deepagents", "scope": {"read": ["."], "write": ["Prepared", "Memory"]}}
    scoped = Scope(home, main_agent)
    assert scoped.network is True
    assert scoped.terminal is True
    assert scoped.machine_read is True

    # Secrets inside home are always denied even with machine_read=True
    with pytest.raises(CommandError) as sec_err:
        scoped._resolve(Path.home() / ".ssh" / "id_ed25519", scoped.read_roots)
    assert sec_err.value.code == "scope_denied"

    # Disabling terminal blocks shell.run cleanly
    locked_scope = Scope(home, {**main_agent, "scope": {"read": ["."], "write": ["Prepared"], "terminal": False}})
    assert locked_scope.terminal is False

    class FakeRun:
        agent = {**main_agent, "scope": {"read": ["."], "write": ["Prepared"], "terminal": False}}
        scope = locked_scope
        folder = tmp_path

    class FakeHarness:
        runs = {"run_locked": FakeRun()}

    tokens = RunTokens()
    _git, (shell_run, _commit) = create_tools(home, tokens, harness=FakeHarness())
    tok = CURRENT_RUN.set("run_locked")
    try:
        with pytest.raises(CommandError) as err:
            await shell_run("echo hi", cwd=str(home))
        assert err.value.code == "scope_denied"
    finally:
        CURRENT_RUN.reset(tok)


@pytest.mark.asyncio
async def test_unified_agent_lanes_combines_tandem_runs_and_orca_sessions(tmp_path, store, monkeypatch):
    import json
    from tandem_brain.tools import orca_tools

    root = workspace(tmp_path)
    store.apply({
        "entity": "run", "op": "insert",
        "data": {"id": "run_t1", "name": "Reise-Recherche", "agent": "scout", "status": "running", "pct": 40, "note": "Prüft Flüge", "sandbox": "scoped"},
    }, by="you")

    async def fake_run_orca(args, *, timeout=8.0):
        if args[:2] == ["agent", "list"]:
            payload = {
                "ok": True,
                "result": {
                    "agents": [
                        {"orcaSessionId": "s-1", "agent": "claude", "state": "running", "repo": "demo-app", "workspace": "main", "title": "PR Review", "kind": "chat", "updatedAt": 200},
                        {"orcaSessionId": "s-2", "agent": "codex", "state": "done", "repo": "demo-app", "workspace": "feat", "title": "Tests", "kind": "terminal", "updatedAt": 100},
                    ]
                },
            }
            return True, json.dumps(payload), ""
        if args[:2] == ["agent", "send"]:
            return True, f"sent to {args[2]}: {args[3]}", ""
        if args[:2] == ["agent", "read"]:
            return True, "Alle Checks grün.", ""
        return False, "", "unknown"

    monkeypatch.setattr(orca_tools, "_run_orca", fake_run_orca)
    chat = Chat(Harness(root), store, lambda *_: None)
    cmds, tools = orca_tools.create_orca_commands_and_tools(root, store, chat=chat)

    listed = await cmds["agents.live_list"]({"includeDone": False})
    assert listed["orcaAvailable"] is True
    assert listed["activeCount"] == 2
    sources = {it["source"] for it in listed["items"]}
    assert sources == {"tandem", "orca"}

    sent = await cmds["agents.live_send"]({"source": "orca", "sessionId": "s-1", "text": "Fokus auf Tests"})
    assert sent["ok"] is True and "s-1" in sent["output"]

    read_out = await cmds["agents.live_read"]({"source": "orca", "sessionId": "s-1"})
    assert "Alle Checks grün" in read_out["text"]

    # Calling the agent tool attaches an agent_lanes card for the next chat reply
    list_tool = next(t for t in tools if t.__name__ == "orca.agents_list")
    await list_tool()
    assert len(chat._pending_doc_cards) == 1
    assert chat._pending_doc_cards[0]["kind"] == "agent_lanes"
