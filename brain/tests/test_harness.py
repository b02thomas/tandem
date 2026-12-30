import asyncio
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import pytest

from tandem_brain.harness import Harness, Run, approval_tools
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.store import Store


class Models:
    def chat_model(self, model_id):
        return f"model:{model_id}"


class ScriptedAdapter:
    def __init__(self, *, run_id, **_kwargs):
        self.run_id = run_id

    async def events(self, task, thread_id, *, resume=None):
        if resume is None:
            yield {"kind": "step", "data": {"name": "inspect"}}
            yield {"kind": "progress", "data": {"text": "working"}}
            if task == "cancel me":
                await asyncio.Event().wait()
            yield {"kind": "ask", "data": {"askId": "ask-1", "tool": "send_email", "args": {"to": "a@example.com"}, "question": "Send?"}}
            return
        if resume["decision"]["type"] == "approve":
            yield {"kind": "progress", "data": {"text": "approved"}}
            yield {"kind": "result", "data": {"text": "sent"}}
        else:
            yield {"kind": "result", "data": {"text": "cancelled by user"}}


class TokenCliAdapter:
    def __init__(self, *, tool_names, mcp_url, run_token, **_kwargs):
        self.tool_names, self.mcp_url, self.run_token = tuple(tool_names), mcp_url, run_token

    async def events(self, task, thread_id, *, resume=None):
        if resume is None:
            yield {"kind": "ask", "data": {"askId": "cli-ask", "tool": "sample_tool", "args": {}, "question": "Approve?"}}
            return
        yield {"kind": "result", "data": {"text": "done"}}


def workspace(tmp_path: Path) -> Path:
    (tmp_path / "Data").mkdir()
    harness = tmp_path / "Harnesses" / "scripted"
    harness.mkdir(parents=True)
    (harness / "HARNESS.toml").write_text('name = "Scripted"\nadapter = "scripted"\n')
    agent = tmp_path / "Agents" / "main"
    agent.mkdir(parents=True)
    (agent / "AGENT.md").write_text('---\nname: Main\nharness: scripted\nmodel: test:model\n---\nTest agent.\n')
    config = tmp_path / "_config"
    config.mkdir()
    (config / "approvals.md").write_text("# Approval-required tools\n\n- `send_email`\n- delete_file\n- send invoices\n")
    return tmp_path


def manager(root: Path, events=None) -> Harness:
    return Harness(root, models=Models(), adapter_factories={"scripted": ScriptedAdapter}, on_event=events.append if events is not None else None)


def create_event(title: str, day: int, start: str, duration_min: float, category: str) -> str:
    """Record an event in the scripted local adapter test."""
    marker = os.environ.get("TEST_EVENT_LOG")
    if marker:
        with Path(marker).open("a", encoding="utf-8") as file:
            file.write(title + "\n")
    return f"created {title}"


def deep_manager(root: Path) -> Harness:
    from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    class ScriptedChat(FakeMessagesListChatModel):
        def bind_tools(self, tools, **kwargs):
            object.__setattr__(self, "bound_tools", tuple(tools))
            return self

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            if any(isinstance(message, ToolMessage) for message in messages):
                message = AIMessage(content="event saved")
            else:
                message = AIMessage(content="", tool_calls=[
                    {"name": "create_event", "args": {"title": "Review", "day": 12, "start": "10:00", "duration_min": 30, "category": "work"}, "id": "call1", "type": "tool_call"}
                ])
            return ChatResult(generations=[ChatGeneration(message=message)])

    class DeepModels:
        def __init__(self):
            self.model = ScriptedChat(responses=[AIMessage(content="")])

        def chat_model(self, model_id):
            assert model_id == "test:model"
            return self.model

    return Harness(root, models=DeepModels(), tools=(create_event,))


@pytest.mark.asyncio
async def test_step_progress_result_order(tmp_path):
    root = workspace(tmp_path)
    emitted = []
    async with manager(root, emitted) as harness:
        run = await harness.start("main", "do it")
        seen = []
        async for event in run.events():
            seen.append(event["kind"])
            if event["kind"] == "ask":
                await run.answer(event["data"]["askId"], "yes")
        assert seen == ["step", "progress", "ask", "progress", "result"]
        assert run.state == "done"
        assert [event["kind"] for event in emitted] == seen


def test_pending_approval_resumes_after_process_restart(tmp_path):
    root = workspace(tmp_path)
    test_dir = str(Path(__file__).parent)
    first_code = f'''import asyncio, json, sys
from pathlib import Path
sys.path.insert(0, {test_dir!r})
from test_harness import manager
async def main():
    harness = await manager(Path({str(root)!r})).open()
    run = await harness.start("main", "do it")
    async for event in run.events():
        if event["kind"] == "ask":
            print(json.dumps({{"run_id": run.id, "state": run.state}}))
            break
    await harness.close()
asyncio.run(main())
'''
    first = subprocess.run([sys.executable, "-c", first_code], capture_output=True, text=True, check=True, timeout=15)
    saved = json.loads(first.stdout.strip().splitlines()[-1])
    assert saved["state"] == "waiting"

    second_code = f'''import asyncio, json
from pathlib import Path
from test_harness import manager
async def main():
    harness = await manager(Path({str(root)!r})).open()
    run = await harness.restore({saved["run_id"]!r})
    assert run.state == "waiting"
    await run.answer("ask-1", "yes")
    events = [event["kind"] async for event in run.events()]
    print(json.dumps({{"events": events, "state": run.state}}))
    await harness.close()
asyncio.run(main())
'''
    second = subprocess.run([sys.executable, "-c", second_code], cwd=test_dir, capture_output=True, text=True, check=True, timeout=15)
    result = json.loads(second.stdout.strip().splitlines()[-1])
    assert result == {"events": ["progress", "result"], "state": "done"}
    assert (root / "Data" / "agent-state.db").is_file()


def test_deepagents_approval_checkpoint_resumes_after_process_restart(tmp_path):
    root = workspace(tmp_path)
    (root / "Harnesses" / "scripted" / "HARNESS.toml").write_text(
        'name = "DeepAgents"\nadapter = "deepagents"\n', encoding="utf-8"
    )
    (root / "Agents" / "main" / "AGENT.md").write_text(
        '---\nname: Main\nharness: scripted\nmodel: test:model\ntools: [create_event]\n---\nTest agent.\n', encoding="utf-8"
    )
    (root / "_config" / "approvals.md").write_text("- `create_event`\n", encoding="utf-8")
    marker = root / "tool-calls.log"
    child_env = {**os.environ, "TEST_EVENT_LOG": str(marker)}
    test_dir = str(Path(__file__).parent)
    first_code = f'''import asyncio, json, sys
from pathlib import Path
sys.path.insert(0, {test_dir!r})
from test_harness import deep_manager
async def main():
    harness = await deep_manager(Path({str(root)!r})).open()
    run = await harness.start("main", "Schedule the review")
    async for event in run.events():
        if event["kind"] == "ask":
            print(json.dumps({{"run_id": run.id, "ask": event["data"]}}))
            break
    await harness.close()
asyncio.run(main())
'''
    first = subprocess.run([sys.executable, "-c", first_code], capture_output=True, text=True, check=True, timeout=15, env=child_env)
    saved = json.loads(first.stdout.strip().splitlines()[-1])
    assert saved["ask"]["tool"] == "create_event"

    second_code = f'''import asyncio, json
from pathlib import Path
from test_harness import deep_manager
async def main():
    harness = await deep_manager(Path({str(root)!r})).open()
    run = await harness.restore({saved["run_id"]!r})
    await run.answer({saved["ask"]["askId"]!r}, "yes")
    events = []
    iterator = run.events()
    while True:
        try:
            event = await asyncio.wait_for(iterator.__anext__(), 5)
        except (TimeoutError, StopAsyncIteration):
            break
        events.append(event)
        if event["kind"] in ("ask", "result"):
            break
    print(json.dumps({{"events": events, "state": run.state}}))
    await harness.close()
asyncio.run(main())
'''
    second = subprocess.run([sys.executable, "-c", second_code], cwd=test_dir, capture_output=True, text=True, check=True, timeout=15, env=child_env)
    result = json.loads(second.stdout.strip().splitlines()[-1])
    assert result["state"] == "done", result
    assert [event["kind"] for event in result["events"]][-1] == "result"
    assert "event saved" in result["events"][-1]["data"]["text"]
    assert (root / "Data" / "agent-state.db").is_file()
    assert marker.read_text(encoding="utf-8").splitlines() == ["Review"]


@pytest.mark.asyncio
async def test_cancel_stops_the_run(tmp_path):
    root = workspace(tmp_path)
    async with manager(root) as harness:
        run = await harness.start("main", "cancel me")
        iterator = run.events()
        assert (await iterator.__anext__())["kind"] == "step"
        assert (await iterator.__anext__())["kind"] == "progress"
        await run.cancel()
        result = await iterator.__anext__()
        assert result["kind"] == "result" and result["data"]["status"] == "cancelled"
        with pytest.raises(StopAsyncIteration):
            await iterator.__anext__()
        assert run.state == "cancelled"


def test_approval_list_reads_exact_bullet_tool_names(tmp_path):
    root = workspace(tmp_path)
    assert approval_tools(root) == {"send_email", "delete_file"}


def test_jsonl_event_matcher_accepts_and_rejects_expected_conditions():
    from tandem_brain.harness.adapters.cli import _error_category, _matches

    assert _matches({"type": "tool"}, "$.type == 'tool'")[0]
    assert not _matches({"type": "final"}, "$.type == 'tool'")[0]
    assert _matches({"progress": "working"}, "$.progress") == (True, "working")
    assert _matches({"progress": ""}, "$.progress") == (False, "")
    assert _error_category("HTTP 429 usage limit exceeded") == "usage_limit"
    assert _error_category("You’ve hit your limit · resets 10am") == "usage_limit"
    assert _error_category('{"error":"rate_limit"}') == "usage_limit"
    assert _error_category("{\"error\": \"OAuth credentials are missing\"}") == "auth"
    assert _error_category("invalid option --mcp") == "cli_args"
    assert _error_category("provider returned an unexpected response") == "runtime"


@pytest.mark.asyncio
async def test_cli_maps_jsonl_and_removes_tandem_environment(tmp_path):
    from tandem_brain.harness.adapters import cli

    run_dir = tmp_path / "run"
    (run_dir / "work").mkdir(parents=True)
    script = (
        "import json,os,sys; "
        "print(json.dumps({'type':'tool','name':'inspect'})); "
        "print(json.dumps({'progress':'working'})); "
        "print(json.dumps({'type':'final','result':{'text':'done','tandem':sorted(k for k in os.environ if k.startswith('TANDEM_')),'allowed':sys.argv[1]}}))"
    )
    harness = {
        "name": "Fake CLI", "command": sys.executable, "protocol": "jsonl", "mcp": False,
        "args": ["-c", script, "{allowed_tools}"],
        "events": {"step": "$.type == 'tool'", "progress": "$.progress", "result": "$.type == 'final'"},
    }
    events = [event async for event in cli.run(
        harness, run_dir=run_dir, task="local synthetic prompt",
        tool_names=("sample_tool",),
        base_env={"PATH": os.environ.get("PATH", ""), "TANDEM_TOKEN": "must-not-pass", "TANDEM_BRAIN_PORT": "1"},
    )]
    assert [event["kind"] for event in events] == ["step", "progress", "result"]
    assert events[1]["data"]["text"] == "working"
    assert events[2]["data"] == {"type": "final", "result": {"text": "done", "tandem": [], "allowed": "mcp__tandem__sample_tool"}}


@pytest.mark.asyncio
async def test_claude_code_may_use_every_tool_the_run_has(tmp_path):
    """Claude Code offers `calendar.read` as mcp__tandem__calendar_read and refuses what its allow-list spells differently."""
    from tandem_brain.harness.adapters import cli
    from tandem_brain.tools.registry import create_registry

    (tmp_path / "work").mkdir()
    names = [fn.__name__ for fn in create_registry(Store(":memory:"), home=tmp_path).functions]
    assert "calendar.read" in names
    harness = {"name": "Fake CLI", "command": sys.executable, "mcp": False, "events": {"result": "$.allowed"},
               "args": ["-c", "import json,sys; print(json.dumps({'allowed': sys.argv[1]}))", "{allowed_tools}"]}
    [event] = [event async for event in cli.run(harness, run_dir=tmp_path, task="x", tool_names=names, base_env={})]
    allowed = event["data"]["allowed"].split(",")
    assert "mcp__tandem__calendar_read" in allowed
    assert len(allowed) == len(names) and all(re.fullmatch(r"mcp__tandem__[A-Za-z0-9_-]+", name) for name in allowed)


@pytest.mark.asyncio
async def test_cli_secret_mcp_config_is_private_and_cleaned(tmp_path):
    import stat

    from tandem_brain.harness.adapters import cli

    run_dir = tmp_path / "run"
    (run_dir / "work").mkdir(parents=True)
    script = (
        "import json,os,stat,sys; p=sys.argv[1]; c=json.load(open(p)); "
        "print(json.dumps({'type':'final','result':{'private':stat.S_IMODE(os.stat(p).st_mode)==0o600,"
        "'token_matches':c['mcpServers']['tandem']['headers']['Authorization']=='Bearer test-run-token',"
        "'tandem':sorted(k for k in os.environ if k.startswith('TANDEM_')),'path':p}}))"
    )
    harness = {
        "name": "Fake CLI", "command": sys.executable, "protocol": "jsonl", "mcp": True,
        "args": ["-c", script, "{mcp_config}"], "events": {"result": "$.type == 'final'"},
    }
    events = [event async for event in cli.run(
        harness, run_dir=run_dir, task="local synthetic prompt", mcp_url="http://127.0.0.1:4100/mcp",
        run_token="test-run-token", base_env={"PATH": os.environ.get("PATH", ""), "TANDEM_TOKEN": "launch-secret"},
    )]
    data = events[-1]["data"]["result"]
    assert data["private"] and data["token_matches"] and data["tandem"] == []
    assert not Path(data["path"]).exists()


@pytest.mark.asyncio
async def test_cli_error_discards_stderr_and_reports_only_exit_status(tmp_path):
    from tandem_brain.harness.adapters import cli

    run_dir = tmp_path / "run"
    (run_dir / "work").mkdir(parents=True)
    harness = {"name": "Fake CLI", "command": sys.executable, "args": ["-c", "import sys; print('401 unauthorized secret output', file=sys.stderr); sys.exit(7)"]}
    with pytest.raises(cli.CliError, match="status 7 \\(auth\\)") as error:
        [event async for event in cli.run(harness, run_dir=run_dir, task="synthetic")]
    assert "secret output" not in str(error.value)


@pytest.mark.asyncio
async def test_cli_run_token_is_scoped_while_parked_and_revoked_when_done(tmp_path):
    root = workspace(tmp_path)
    (root / "Harnesses" / "scripted" / "HARNESS.toml").write_text(
        'name = "Token CLI"\nadapter = "cli"\nmcp = true\n', encoding="utf-8"
    )
    (root / "Agents" / "main" / "AGENT.md").write_text(
        '---\nname: Main\nharness: scripted\ntools: [sample_tool, send_email]\n---\nTest agent.\n', encoding="utf-8"
    )
    (root / "_config" / "approvals.md").write_text("- `send_email`\n", encoding="utf-8")
    def sample_tool(value: str) -> str:
        """Return a value."""
        return value
    def other_tool(value: str) -> str:
        """Return a second value."""
        return value
    def send_email(to: str) -> str:
        """Send email after owner approval."""
        raise AssertionError("CLI must not receive approval-required tools")

    tokens = RunTokens()
    harness = Harness(
        root, models=Models(), tools=(sample_tool, other_tool, send_email), adapter_factories={"cli": TokenCliAdapter},
        run_tokens=tokens, mcp_url="http://127.0.0.1:4100/mcp",
    )
    async with harness:
        run = await harness.start("main", "do it")
        event = await run.events().__anext__()
        token = run.adapter.run_token
        assert event["kind"] == "ask"
        assert run.adapter.tool_names == ("sample_tool",)
        assert run.adapter.mcp_url == "http://127.0.0.1:4100/mcp"
        assert tokens.tools_for(token) == {"sample_tool"}
        await run.answer("cli-ask", "yes")
        events = [event async for event in run.events()]
        assert events[-1]["kind"] == "result"
        assert tokens.tools_for(token) is None


@pytest.mark.asyncio
async def test_custom_harness_uses_cli_adapter_and_result_beats_stale_progress(tmp_path):
    root = workspace(tmp_path)
    (root / "Agents" / "main" / "AGENT.md").write_text(
        '---\nname: Main\nharness: orchard\n---\nSynthetic CLI test.\n', encoding="utf-8"
    )
    orchard = root / "Harnesses" / "orchard"
    orchard.mkdir()
    script = (
        "import json; print(json.dumps({'progress':'Orchard in progress'})); "
        "print(json.dumps({'type':'result','result':'Orchard complete'}))"
    )
    (orchard / "HARNESS.toml").write_text(
        "name = 'Orchard'\ncommand = " + json.dumps(sys.executable) + "\nprotocol = 'jsonl'\nmcp = false\n"
        "args = ['-c', " + json.dumps(script) + "]\n"
        "[events]\nprogress = '$.progress'\nresult = \"$.type == 'result'\"\n",
        encoding="utf-8",
    )
    async with Harness(root, models=Models()) as harness:
        run = await harness.start("main", "synthetic orchard prompt")
        events = [event async for event in run.events()]
        assert events[-1]["kind"] == "result"
        assert events[-1]["data"]["text"] == "Orchard complete"


@pytest.mark.asyncio
async def test_deepagents_runs_with_factory_bound_scope_and_tools(tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel

    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

    root = workspace(tmp_path)
    agent_file = root / "Agents" / "main" / "AGENT.md"
    agent_file.write_text(
        '---\nname: Main\nharness: scripted\nmodel: test:model\ntools: [sample_tool, other_tool]\nscope:\n  read: [Notes]\n  write: [Output]\n---\nTest agent.\n',
        encoding="utf-8",
    )
    (root / "Harnesses" / "scripted" / "HARNESS.toml").write_text(
        'name = "DeepAgents"\nadapter = "deepagents"\n', encoding="utf-8"
    )
    (root / "Notes").mkdir()
    (root / "Output").mkdir()

    class ScriptedChat(FakeListChatModel):
        def bind_tools(self, tools, **kwargs):
            object.__setattr__(self, "bound_tools", tuple(tools))
            return self

    class DeepModels:
        def __init__(self):
            self.model = ScriptedChat(responses=["ready"])

        def chat_model(self, model_id):
            assert model_id == "test:model"
            return self.model

    def sample_tool(value: str) -> str:
        """Return the provided value."""
        return value

    def other_tool(value: str) -> str:
        """Return another value."""
        return value

    models = DeepModels()
    async with Harness(root, models=models, tools=(sample_tool, other_tool), allowed_tools={"sample_tool"}) as harness:
        run = await harness.start("main", "Say ready")
        events = [event async for event in run.events()]
        assert events[-1]["kind"] == "result"
        assert events[-1]["data"]["text"] == "ready"
        assert run.state == "done"
        assert isinstance(run.adapter, DeepAgentsAdapter)
        assert run.adapter.tools == (sample_tool,)
        assert tuple(run.adapter.backend.routes) == ("/scope/0/", "/scope/1/")
        assert {permission.mode for permission in run.adapter.permissions} == {"allow", "deny"}
        assert models.model.bound_tools


@pytest.mark.asyncio
async def test_deepagents_approval_list_interrupts_before_tool_execution(tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
    from langchain_core.messages import AIMessage

    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

    root = workspace(tmp_path)
    agent_file = root / "Agents" / "main" / "AGENT.md"
    agent_file.write_text(
        '---\nname: Main\nharness: scripted\nmodel: test:model\ntools: [create_event]\n---\nTest agent.\n',
        encoding="utf-8",
    )
    (root / "Harnesses" / "scripted" / "HARNESS.toml").write_text(
        'name = "DeepAgents"\nadapter = "deepagents"\n', encoding="utf-8"
    )
    (root / "_config" / "approvals.md").write_text("- `create_event`\n", encoding="utf-8")

    class ScriptedChat(FakeMessagesListChatModel):
        def bind_tools(self, tools, **kwargs):
            object.__setattr__(self, "bound_tools", tuple(tools))
            return self

    class DeepModels:
        def __init__(self):
            self.model = ScriptedChat(responses=[AIMessage(content="", tool_calls=[
                {"name": "create_event", "args": {"title": "Review", "day": 12, "start": "10:00", "duration_min": 30, "category": "work"}, "id": "call1", "type": "tool_call"}
            ])])

        def chat_model(self, model_id):
            return self.model

    def create_event(title: str, day: int, start: str, duration_min: float, category: str) -> str:
        """Record a calendar event."""
        raise AssertionError("approval-gated tool ran before approval")

    async with Harness(root, models=DeepModels(), tools=(create_event,)) as harness:
        run = await harness.start("main", "Schedule the review")
        iterator = run.events()
        event = await iterator.__anext__()
        assert event["kind"] == "step"
        event = await iterator.__anext__()
        assert event["kind"] == "ask"
        assert event["data"]["tool"] == "create_event"
        assert event["data"]["args"]["title"] == "Review"
        assert run.state == "waiting"
        assert isinstance(run.adapter, DeepAgentsAdapter)
        assert run.adapter.tools == (create_event,)
        await run.cancel()
