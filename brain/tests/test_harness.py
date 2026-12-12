import asyncio
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from tandem_brain.harness import Harness, Run, approval_tools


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


@pytest.mark.asyncio
async def test_deepagents_runs_with_factory_bound_scope_and_tools(tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel

    from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

    root = workspace(tmp_path)
    agent_file = root / "Agents" / "main" / "AGENT.md"
    agent_file.write_text(
        '---\nname: Main\nharness: scripted\nmodel: test:model\nscope:\n  read: [Notes]\n  write: [Output]\n---\nTest agent.\n',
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

    models = DeepModels()
    async with Harness(root, models=models, tools=(sample_tool,)) as harness:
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
