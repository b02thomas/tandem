"""models.chat_model (CONTRACTS §3): a LangChain chat model on senses' /v1/chat/completions, run against a stub of
that endpoint which answers like senses does (OpenAI JSON or SSE)."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import openai
import pytest
from langchain_core.tools import tool

from tandem_brain.config import Config
from tandem_brain.models import Models

TOKEN = "ef" * 32


def chunk(delta, finish=None):
    return {"id": "c1", "object": "chat.completion.chunk", "created": 0, "model": "m", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}


class Stub(BaseHTTPRequestHandler):
    requests: list = []

    def log_message(self, *args):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Stub.requests.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            return self.reply(401, {"error": {"code": "unauthorized", "message": "Unauthorized"}})
        if body["model"].startswith("claude:"):
            return self.reply(400, {"error": {"code": "use_harness", "message": "runs only in claude-code", "harness": "claude-code"}})
        wants_tool = bool(body.get("tools")) and body["messages"][-1]["role"] == "user"
        if not body.get("stream"):
            message = {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city": "Berlin"}'}}]} if wants_tool else {"role": "assistant", "content": "Hello there"}
            return self.reply(200, {"id": "c1", "object": "chat.completion", "created": 0, "model": body["model"], "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if wants_tool else "stop"}], "usage": {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}})
        if wants_tool:
            chunks = [chunk({"role": "assistant", "tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "get_weather", "arguments": '{"city":'}}]}),
                      chunk({"tool_calls": [{"index": 0, "function": {"arguments": ' "Berlin"}'}}]}), chunk({}, "tool_calls")]
        else:
            chunks = [chunk({"role": "assistant", "content": "Hello"}), chunk({"content": " there"}), chunk({}, "stop")]
        if body.get("stream_options", {}).get("include_usage"):
            chunks.append({**chunk({}), "choices": [], "usage": {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for c in chunks:
            self.wfile.write(f"data: {json.dumps(c)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")


@pytest.fixture
def models():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    Stub.requests = []
    yield Models(Config(token=TOKEN, home=Path("/nowhere"), brain_port=0, senses_port=server.server_address[1]))
    server.shutdown()


@tool
def get_weather(city: str) -> str:
    """Weather for a city."""
    return "sunny"


def test_it_streams_text_from_the_gateway_with_the_token(models):
    text = "".join(c.content for c in models.chat_model("openai:gpt-x").stream("Hi"))
    assert text == "Hello there"
    sent = Stub.requests[-1]
    assert sent["path"] == "/v1/chat/completions", "chat completions, not the Responses API"
    assert sent["auth"] == f"Bearer {TOKEN}"
    assert sent["body"]["model"] == "openai:gpt-x", "the id is passed as it is: provider:model"
    assert sent["body"]["stream"] is True
    assert sent["body"]["messages"] == [{"role": "user", "content": "Hi"}]


def test_tool_calls_arrive_as_langchain_tool_calls(models):
    llm = models.chat_model("openai:gpt-x").bind_tools([get_weather])
    msg = llm.invoke("Weather in Berlin?")
    assert msg.tool_calls == [{"name": "get_weather", "args": {"city": "Berlin"}, "id": "call_1", "type": "tool_call"}]
    assert Stub.requests[-1]["body"]["tools"][0]["function"]["name"] == "get_weather"
    streamed = None
    for c in llm.stream("Weather in Berlin?"):
        streamed = c if streamed is None else streamed + c
    assert streamed.tool_calls == [{"name": "get_weather", "args": {"city": "Berlin"}, "id": "call_1", "type": "tool_call"}]
    assert streamed.usage_metadata["total_tokens"] == 5, "usage is asked for and read"


def test_a_harness_only_model_raises_with_the_harness_code(models):
    with pytest.raises(openai.BadRequestError) as e:
        models.chat_model("claude:claude-a").invoke("Hi")
    assert e.value.code == "use_harness"
    assert len(Stub.requests) == 1, "a refused request is not retried"


def test_the_token_never_leaves_as_text(models):
    assert TOKEN not in repr(models.chat_model("openai:gpt-x"))
