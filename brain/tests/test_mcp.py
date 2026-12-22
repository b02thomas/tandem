"""The brain's tools over MCP (CONTRACTS §4): /mcp takes a per-run token, never the launch token, and a run only
reaches the tools it was given. Driven by a real MCP client against the app served by uvicorn."""

import socket
import threading
import time

import httpx2
import pytest
import uvicorn
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.exceptions import MCPError
from starlette.testclient import TestClient

from tandem_brain.config import Config
from tandem_brain.server.app import create_app
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry
from tandem_brain.cards import Cards, create_tool as cards_tool
from tandem_brain.memory import Memory, create_tools as memory_tools

TOKEN = "cd" * 32


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def served(tmp_path_factory):
    tokens = RunTokens()
    config = Config(token=TOKEN, home=tmp_path_factory.mktemp("home"), brain_port=free_port(), senses_port=0)
    store = Store(":memory:")
    registry = create_registry(store)
    memory = Memory(config.home, store)
    functions = (*registry.functions, cards_tool(Cards(config.home, store)), *memory_tools(memory))
    app = create_app(config, run_tokens=tokens, tool_functions=functions)
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=config.brain_port, log_config=None))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{config.brain_port}/mcp", tokens, config, registry, store
    server.should_exit = True
    thread.join(5)
    store.close()


async def session_call(url, token, action):
    async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}) as http:
        async with streamable_http_client(url, http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await action(session)


async def test_a_run_calls_calendar_read_through_mcp(served):
    url, tokens, _, _, _ = served
    run = tokens.mint(["calendar.read"])
    names = await session_call(url, run, lambda s: s.list_tools())
    assert [t.name for t in names.tools] == ["calendar.read"]
    result = await session_call(url, run, lambda s: s.call_tool("calendar.read", {}))
    assert not result.is_error


async def test_null_for_an_optional_field_works_over_mcp(served):
    url, tokens, _, _, _ = served
    run = tokens.mint(["tasks.list"])
    result = await session_call(url, run, lambda s: s.call_tool("tasks.list", {"status": "open", "project": None}))
    assert not result.is_error, result.content


async def test_a_tool_outside_the_runs_list_is_hidden_and_refused(served):
    url, tokens, _, _, _ = served
    run = tokens.mint([])
    listed = await session_call(url, run, lambda s: s.list_tools())
    assert listed.tools == [], "a run sees only its own tools"
    async def call_calendar(s):
        try:
            return await s.call_tool("calendar.read", {})
        except MCPError as e:
            return e

    refused = await session_call(url, run, call_calendar)
    assert isinstance(refused, MCPError)
    assert refused.error.message == "The tool calendar.read is not allowed in this run"


async def test_memory_module_tools_work_over_the_actual_mcp_transport(served):
    url, tokens, _, _, _ = served
    run = tokens.mint(["memory.note", "memory.recall"])
    listed = await session_call(url, run, lambda s: s.list_tools())
    assert {tool.name for tool in listed.tools} == {"memory.note", "memory.recall"}
    saved = await session_call(url, run, lambda s: s.call_tool("memory.note", {"text": "Likes green tea", "source": "mcp-test"}))
    recalled = await session_call(url, run, lambda s: s.call_tool("memory.recall", {"query": "green tea"}))
    assert not saved.is_error and not recalled.is_error
    assert "mcp-test" in str(recalled.content)


async def test_mcp_listing_matches_in_process_registry_for_allowed_set(served):
    url, tokens, _, registry, _ = served
    allowed = {"calendar.read", "inbox.draft", "add_invoice"}
    run = tokens.mint(allowed)
    listed = await session_call(url, run, lambda s: s.list_tools())
    expected = registry.listing(allowed)
    assert {tool.name for tool in listed.tools} == {schema["name"] for schema in expected}
    actual = {tool.name: tool.input_schema for tool in listed.tools}
    for schema in expected:
        sent = schema["inputSchema"]
        got = actual[schema["name"]]
        assert got.get("required", []) == sent["required"]
        assert {k: v["type"] for k, v in got["properties"].items()} == {k: v["type"] for k, v in sent["properties"].items()}


def http_status(config, token, run_tokens=None):
    app = create_app(config, run_tokens=run_tokens or RunTokens())
    headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    body = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}}
    with TestClient(app, base_url="http://127.0.0.1") as client:  # runs the lifespan, which starts MCP sessions
        return client.post("/mcp", json=body, headers=headers).status_code


@pytest.mark.parametrize("token", [None, "unknown", TOKEN], ids=["none", "unknown", "launch-token"])
def test_mcp_refuses_anything_but_a_run_token(served, token):
    # The launch token opens the Bridge and senses; it is not a run token, so a harness that somehow had it gets nothing.
    assert http_status(served[2], token) == 401


def test_a_revoked_run_token_is_refused(served):
    tokens = RunTokens()
    run = tokens.mint(["calendar.read"])
    assert http_status(served[2], run, tokens) != 401, "control: the same token works before it is revoked"
    tokens.revoke(run)
    assert http_status(served[2], run, tokens) == 401


def test_run_tokens_are_random_and_scoped():
    tokens = RunTokens()
    a, b = tokens.mint(["echo"]), tokens.mint(["echo", "cards.prepare"])
    assert a != b and len(a) == 64
    assert tokens.check(a, "echo") and not tokens.check(a, "cards.prepare")
    assert tokens.check(b, "cards.prepare")
    assert not tokens.check("nope", "echo") and not tokens.check("", "echo")


def test_every_tool_name_is_one_the_model_apis_accept():
    from tandem_brain.tools.registry import load_schemas

    assert all(isinstance(name, str) and 1 <= len(name) <= 64 for name in load_schemas())
