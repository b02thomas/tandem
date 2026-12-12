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

TOKEN = "cd" * 32


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def served(tmp_path_factory):
    tokens = RunTokens()
    config = Config(token=TOKEN, home=tmp_path_factory.mktemp("home"), brain_port=free_port(), senses_port=0)
    server = uvicorn.Server(uvicorn.Config(create_app(config, run_tokens=tokens), host="127.0.0.1", port=config.brain_port, log_config=None))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{config.brain_port}/mcp", tokens, config
    server.should_exit = True
    thread.join(5)


async def session_call(url, token, action):
    async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}) as http:
        async with streamable_http_client(url, http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await action(session)


async def test_a_run_calls_echo_through_mcp(served):
    url, tokens, _ = served
    run = tokens.mint(["echo"])
    names = await session_call(url, run, lambda s: s.list_tools())
    assert [t.name for t in names.tools] == ["echo"]
    result = await session_call(url, run, lambda s: s.call_tool("echo", {"text": "hi"}))
    assert not result.is_error
    assert result.content[0].text == "hi"


async def test_a_tool_outside_the_runs_list_is_hidden_and_refused(served):
    url, tokens, _ = served
    run = tokens.mint([])
    listed = await session_call(url, run, lambda s: s.list_tools())
    assert listed.tools == [], "a run sees only its own tools"
    async def call_echo(s):
        try:
            return await s.call_tool("echo", {"text": "hi"})
        except MCPError as e:
            return e

    refused = await session_call(url, run, call_echo)
    assert isinstance(refused, MCPError)
    assert refused.error.message == "The tool echo is not allowed in this run"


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
    run = tokens.mint(["echo"])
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
    import re

    from tandem_brain import tools

    assert all(re.fullmatch(r"[A-Za-z0-9_-]{1,64}", fn.__name__) for fn in tools.ALL)
