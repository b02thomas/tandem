"""M41 T41.2: tool calls that failed in real runs (Dec 18-22) must reach the tool or come back as a usable answer."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import InMemorySaver

from tandem_brain.errors import CommandError
from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry


class Model(GenericFakeChatModel):
    def bind_tools(self, *_args, **_kwargs):
        return self


class Folders:
    second_brain = None
    read_only = None

    def __init__(self, *roots):
        self.read_roots, self.write_roots = list(roots), []
        self.base = roots[0] if roots else None


def call(name, args, number=1):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": f"c{number}"}])


def adapter(tmp_path, answers, tools, *, saver=None, **kwargs):
    run_dir = tmp_path / "run"
    for name in ("inputs", "work", "files"):
        (run_dir / name).mkdir(parents=True, exist_ok=True)
    return DeepAgentsAdapter(agent={"id": "main", "name": "Main", "instructions": "Test"}, run_id="r1", run_dir=run_dir,
                             model=Model(messages=iter(answers)), tools=tools, checkpointer=saver or InMemorySaver(), **kwargs)


async def play(subject, task="go", **kwargs):
    events = [event async for event in subject.events(task, "r1", **kwargs)]
    state = await subject.graph.aget_state(subject.config)
    return events, [message for message in state.values["messages"] if message.type == "tool"]


# ---------- folders ----------

@pytest.mark.parametrize("path", ["/scope/0", "/scope/0/", "/work", "/files", "/inputs"])
async def test_a_mounted_folder_can_be_listed_itself(tmp_path, path):
    project = tmp_path / "Projekte"
    (project / "Arbeit").mkdir(parents=True)
    _, results = await play(adapter(tmp_path, [call("ls", {"path": path}), AIMessage(content="ok")], [], scope=Folders(project)))
    assert "permission denied" not in results[0].content
    if path.startswith("/scope"):
        assert "Arbeit" in results[0].content


@pytest.mark.parametrize("path", ["/scope/1", "/etc", "/scope/01"])
async def test_folders_outside_the_scope_stay_closed(tmp_path, path):
    project = tmp_path / "Projekte"
    project.mkdir()
    _, results = await play(adapter(tmp_path, [call("ls", {"path": path}), AIMessage(content="ok")], [], scope=Folders(project)))
    assert "permission denied" in results[0].content


# ---------- null for an optional field ----------

@pytest.mark.parametrize("name, args", [
    ("workspace.list_projects", {"query": None}),
    ("tasks.list", {"status": "open", "project": None}),
    ("calendar.read", {"start_date": None, "end_date": None}),
    ("workspace.list_runs", {"agent": None, "limit": 10}),
    ("workspace.list_updates", {"area": None, "limit": 10}),
    ("stage.open", {"mode": "browser", "title": None, "url": "https://example.com", "video_path": None}),
])
async def test_null_for_an_optional_field_means_left_out(tmp_path, name, args):
    store = Store(":memory:")
    try:
        tool = next(fn for fn in create_registry(store).functions if fn.__name__ == name)
        _, results = await play(adapter(tmp_path, [call(name.replace(".", "_"), args), AIMessage(content="ok")], [tool]))
        assert results[0].status == "success", results[0].content
    finally:
        store.close()


async def test_null_is_dropped_for_every_tool_but_not_for_a_required_field(tmp_path):
    seen = []

    async def mail_search(query: str, account: str = "", limit: int = 25) -> str:
        """Search mail."""
        seen.append((query, account, limit))
        return "found"

    _, results = await play(adapter(tmp_path, [
        call("mail_search", {"query": "Rechnung", "account": None, "limit": None}), call("mail_search", {"query": None}, 2), AIMessage(content="ok"),
    ], [mail_search]))
    assert seen == [("Rechnung", "", 25)]
    assert [message.status for message in results] == ["success", "error"]


def test_screen_defaults_survive_an_explicit_null(monkeypatch):
    from tandem_brain.tools import registry

    seen = {}
    monkeypatch.setattr(registry._SCREEN_ENGINE, "act", lambda **kwargs: seen.update(kwargs) or {"ok": True})
    store = Store(":memory:")
    try:
        registry._invoke("screen.act", store, {"action": "click", "target": None, "target_label": "Save", "text": None, "key": None})
    finally:
        store.close()
    assert (seen["target"], seen["text"], seen["key"]) == ("front", "", "")


# ---------- what the model is told about the fields ----------

async def test_field_descriptions_reach_the_model_and_mcp():
    from langchain_core.tools import StructuredTool
    from langchain_core.utils.function_calling import convert_to_openai_tool
    from mcp.server import MCPServer

    store = Store(":memory:")
    try:
        registry = create_registry(store)
        server = MCPServer(name="t", version="0")
        for fn in registry.functions:
            server.add_tool(fn)
        listed = {tool.name: tool.input_schema["properties"] for tool in await server.list_tools()}
        for fn in registry.functions:
            sent = convert_to_openai_tool(StructuredTool.from_function(fn))["function"]["parameters"]["properties"]
            for field, spec in registry.schemas[fn.__name__]["inputSchema"]["properties"].items():
                if spec.get("description"):
                    assert sent[field]["description"] == listed[fn.__name__][field]["description"] == spec["description"], (fn.__name__, field)
    finally:
        store.close()


def test_the_main_prompt_only_names_tools_that_exist(tmp_path):
    import re

    from tandem_brain.evals.tool_calling import stand_ins
    from tandem_brain.workspace.onboarding import TEMPLATE_ROOT

    prompt = (TEMPLATE_ROOT / "Agents" / "main" / "AGENT.md").read_text(encoding="utf-8").split("---\n", 2)[2]
    store = Store(":memory:")
    try:
        names = {fn.__name__.replace(".", "_") for fn in stand_ins(tmp_path, store)}
    finally:
        store.close()
    named = set(re.findall(r"\b[a-z]+(?:_[a-z]+)+\b", prompt))
    assert len(named) > 15 and named <= names, named - names


# ---------- a failing tool ----------

async def test_a_tool_error_reaches_the_model_and_does_not_end_the_run(tmp_path):
    def calendar_delete(event_id: str) -> str:
        """Delete an event."""
        raise CommandError("not_found", "No calendar event e1")

    events, results = await play(adapter(tmp_path, [call("calendar_delete", {"event_id": "e1"}), AIMessage(content="Den Termin gibt es nicht.")], [calendar_delete]))
    assert results[0].status == "error" and "No calendar event e1" in results[0].content
    assert events[-1] == {"kind": "result", "data": {"text": "Den Termin gibt es nicht."}}


async def test_an_unexpected_error_does_not_leak_its_text(tmp_path):
    def export_accounting() -> str:
        """Export."""
        raise RuntimeError("token=secret-value")

    _, results = await play(adapter(tmp_path, [call("export_accounting", {}), AIMessage(content="ok")], [export_accounting]))
    assert results[0].status == "error" and "secret-value" not in results[0].content


async def test_only_reads_are_retried_after_a_connection_failure(tmp_path, monkeypatch):
    from tandem_brain.harness.adapters import tool_guard

    monkeypatch.setattr(tool_guard, "RETRY_DELAY", 0.0)
    attempts = {"mail_search": 0, "mail_send": 0}

    async def mail_search(query: str) -> str:
        """Search."""
        attempts["mail_search"] += 1
        if attempts["mail_search"] < 3:
            raise httpx.ConnectError("offline")
        return "found"

    async def mail_send(to: str) -> str:
        """Send."""
        attempts["mail_send"] += 1
        raise httpx.ReadTimeout("no answer")

    _, results = await play(adapter(tmp_path, [call("mail_search", {"query": "x"}), call("mail_send", {"to": "a@example.com"}, 2), AIMessage(content="ok")], [mail_search, mail_send]))
    assert attempts == {"mail_search": 3, "mail_send": 1}
    assert results[0].content == "found"
    assert "may have" in results[1].content  # a write that timed out is uncertain, never "failed, try again"


# ---------- repeating the same call ----------

async def test_the_same_failing_call_is_not_run_twice(tmp_path):
    runs = []

    def screen_find(query: str) -> str:
        """Find."""
        runs.append(query)
        raise CommandError("bad_args", "usage")

    _, results = await play(adapter(tmp_path, [call("screen_find", {"query": "a"}), call("screen_find", {"query": "a"}, 2), call("screen_find", {"query": "b"}, 3), AIMessage(content="ok")], [screen_find]))
    assert runs == ["a", "b"]
    assert "different" in results[1].content


async def test_the_same_successful_call_stops_at_the_third_time_except_for_status(tmp_path):
    runs = []

    def tasks_list(status: str) -> str:
        """List."""
        runs.append("tasks")
        return "none"

    def agent_status(run_id: str) -> str:
        """Status."""
        runs.append("status")
        return "running"

    answers = [call("tasks_list", {"status": "open"}, n) for n in range(1, 4)] + [call("agent_status", {"run_id": "r"}, n) for n in range(4, 8)]
    await play(adapter(tmp_path, [*answers, AIMessage(content="ok")], [tasks_list, agent_status]))
    assert runs == ["tasks"] * 2 + ["status"] * 4


async def test_a_new_user_message_may_repeat_a_failed_call(tmp_path):
    runs = []

    def app_open(target: str) -> str:
        """Open."""
        runs.append(target)
        raise CommandError("open_failed", "Could not open Outlook")

    saver = InMemorySaver()
    for _ in range(2):
        await play(adapter(tmp_path, [call("app_open", {"target": "Outlook"}, len(runs) + 1), AIMessage(content="no")], [app_open], saver=saver), "Open Outlook")
    assert runs == ["Outlook", "Outlook"]


# ---------- approvals also hold for the built-in helper ----------

@pytest.mark.parametrize("decision, sent_after", [({"type": "approve"}, ["a@example.com"]), ({"type": "reject"}, [])])
async def test_the_built_in_helper_cannot_skip_an_approval(tmp_path, decision, sent_after):
    sent = []

    def create_event(guest: str) -> str:
        """Invite."""
        sent.append(guest)
        return "invited"

    subject = adapter(tmp_path, [
        call("task", {"description": "invite", "subagent_type": "general-purpose"}), call("create_event", {"guest": "a@example.com"}, 2),
        AIMessage(content="helper done"), AIMessage(content="done"),
    ], [create_event], approved_tools=["create_event"])
    events, _ = await play(subject)
    assert events[-1]["kind"] == "ask" and events[-1]["data"]["tool"] == "create_event" and not sent
    events, _ = await play(subject, resume={"ask_id": events[-1]["data"]["askId"], "decision": decision})
    assert sent == sent_after and events[-1]["kind"] == "result"


async def test_an_approval_after_a_rejection_still_runs_the_same_call(tmp_path):
    sent = []

    def mail_send(to: str) -> str:
        """Send."""
        sent.append(to)
        return "sent"

    same = {"to": "a@example.com"}
    subject = adapter(tmp_path, [call("mail_send", same), call("mail_send", same, 2), AIMessage(content="done")], [mail_send], approved_tools=["mail_send"])
    events, _ = await play(subject)
    for decision in ({"type": "reject"}, {"type": "approve"}):
        events, _ = await play(subject, resume={"ask_id": events[-1]["data"]["askId"], "decision": decision})
    assert sent == ["a@example.com"]


async def test_the_helper_keeps_the_folder_limits(tmp_path):
    project = tmp_path / "Projekte"
    project.mkdir()
    subject = adapter(tmp_path, [
        call("task", {"description": "write", "subagent_type": "general-purpose"}), call("write_file", {"file_path": "/scope/0/x.md", "content": "x"}, 2),
        AIMessage(content="helper done"), AIMessage(content="done"),
    ], [], scope=Folders(project))
    await play(subject)
    assert not list(project.iterdir())


# ---------- the same rules for Codex, Claude and Gemini over /mcp ----------

async def test_mcp_drops_null_before_approval_and_call():
    from types import SimpleNamespace

    from tandem_brain.server.mcp import create_mcp
    from tandem_brain.server.run_tokens import RunTokens

    async def mail_search(query: str, account: str = "") -> str:
        """Search."""
        return "found"

    asked, forwarded = [], []

    async def gate(_run, _agent, _tool, args):
        asked.append(args)
        return {"approved": True}

    async def call_next(ctx):
        forwarded.append(ctx.params["arguments"])
        return {}

    tokens = RunTokens()
    token = tokens.mint(["mail_search"], run_id="run_1", approval_tools=["mail_search"])
    server = create_mcp(tokens, [mail_search], approval_gate=gate)
    ctx = SimpleNamespace(request_id=1, method="tools/call", params={"name": "mail_search", "arguments": {"query": "x", "account": None}},
                          request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}))
    await server.middleware[-1](ctx, call_next)
    assert asked == forwarded == [{"query": "x"}]


# ---------- the agent knows what day it is ----------

def test_instructions_carry_date_weekday_and_timezone(tmp_path, monkeypatch):
    from tandem_brain.harness import runner

    monkeypatch.setattr(runner, "_now", lambda: datetime(2026, 12, 22, 8, 5, tzinfo=timezone(timedelta(hours=1), "CET")))
    text = runner.Harness(tmp_path, models=None)._instructions({"id": "main", "instructions": "Body"})
    assert "Tuesday, 2026-12-22, 08:05 (CET, UTC+01:00)" in text
    assert text.index("Body") < text.index("Tuesday")  # last, so the stable part stays cacheable
