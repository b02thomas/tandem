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
