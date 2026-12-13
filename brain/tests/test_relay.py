"""The brain relays auth.* and keys.* to senses and passes senses' auth events on to the Bridge (CONTRACTS §2, §3),
against a stub of senses' endpoints."""

import json
import logging
import queue
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from starlette.testclient import TestClient

from tandem_brain.config import Config
from tandem_brain.senses import Senses, relay_commands
from tandem_brain.server.app import create_app

TOKEN = "ab" * 32
STATE = {"providers": [{"id": "openai", "on": False}], "oauth": [], "apikey": []}


class StubSenses(BaseHTTPRequestHandler):
    """Answers like senses. A POST /auth/login emits an auth event, which an open /events stream sends; like senses'
    emitter, an event with no stream listening is gone. `events_delay` holds /events back before it answers;
    `one_event_per_stream` ends the stream after each event, as when senses restarts."""

    seen: list = []
    events: queue.Queue = queue.Queue()
    stop = threading.Event()
    one_event_per_stream = False
    events_delay = 0.0
    listening = 0

    def log_message(self, *args):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def record(self, body=None):
        StubSenses.seen.append({"method": self.command, "path": self.path, "auth": self.headers.get("Authorization"), "body": body})

    def do_GET(self):
        self.record()
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            return self.reply(401, {"error": {"code": "unauthorized", "message": "Unauthorized"}})
        if self.path == "/auth/state":
            return self.reply(200, STATE)
        if self.path == "/keys/list":
            return self.reply(200, [{"id": "gemini", "name": "Gemini · chat and Live voice", "last4": "5678"}])
        if self.path == "/models/local":
            return self.reply(200, [{"k": "ollama", "n": "Ollama", "state": "running", "models": ["qwen3-vl:8b"]}])
        if self.path == "/events":
            StubSenses.stop.wait(StubSenses.events_delay)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            StubSenses.listening += 1
            try:
                while not StubSenses.stop.is_set():
                    try:
                        data = StubSenses.events.get(timeout=0.05)
                    except queue.Empty:
                        continue
                    self.wfile.write(f"event: auth\ndata: {json.dumps(data)}\n\n".encode())
                    self.wfile.flush()
                    if StubSenses.one_event_per_stream:
                        return None
            finally:
                StubSenses.listening -= 1
            return None
        return self.reply(404, {"error": {"code": "not_found", "message": "No such route"}})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"null")
        self.record(body)
        if self.path == "/keys/set":
            if body["id"] == "nope":
                return self.reply(400, {"error": {"code": "unknown_key_id", "message": "There is no key called nope"}})
            return self.reply(200, {"id": body["id"], "last4": body["value"][-4:]})
        if self.path == "/auth/login":
            if StubSenses.listening:
                StubSenses.events.put({"provider": body["provider"], "id": "l1", "phase": "browser"})
            return self.reply(200, {"id": "l1"})
        if self.path == "/models/local":
            return self.reply(200, [{"k": "test-server", "n": body.get("name"), "state": "running", "models": ["qwen3-vl:8b"]}])
        return self.reply(200, {"ok": True})


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def stub():
    server = ThreadingHTTPServer(("127.0.0.1", 0), StubSenses)
    server.daemon_threads = True
    StubSenses.seen, StubSenses.events, StubSenses.stop = [], queue.Queue(), threading.Event()
    StubSenses.one_event_per_stream, StubSenses.events_delay, StubSenses.listening = False, 0.0, 0
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    StubSenses.stop.set()
    server.shutdown()


@pytest.fixture
def bridge(stub, tmp_path):
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=stub)
    senses = Senses(config, retry_delays=(0.05,))
    with TestClient(create_app(config, commands=relay_commands(senses), events=senses.auth_events)) as client:
        with client.websocket_connect("/bridge") as ws:
            ws.send_json({"token": TOKEN})
            yield ws


def ask(ws, rid, cmd, args=None):
    """Sends a command and returns its answer, and the events that came in meanwhile."""
    ws.send_json({"id": rid, "cmd": cmd, "args": args or {}})
    events = []
    while True:
        frame = ws.receive_json()
        if frame.get("id") == rid:
            return frame, events
        events.append(frame)


def next_event(ws, events):
    return events.pop(0) if events else ws.receive_json()


def test_keys_and_sign_ins_are_relayed_with_the_launch_token(bridge, caplog):
    caplog.set_level(logging.DEBUG)
    frame, _ = ask(bridge, 1, "keys.set", {"id": "composio", "value": "ak_test_5678"})
    assert frame == {"id": 1, "ok": True, "result": {"id": "composio", "last4": "5678"}}
    sent = StubSenses.seen[-1]
    assert (sent["method"], sent["path"], sent["auth"]) == ("POST", "/keys/set", f"Bearer {TOKEN}")
    assert sent["body"] == {"id": "composio", "value": "ak_test_5678"}
    assert ask(bridge, 2, "auth.state")[0]["result"] == STATE
    assert ask(bridge, 3, "keys.list")[0]["result"] == [{"id": "gemini", "name": "Gemini · chat and Live voice", "last4": "5678"}]
    assert ask(bridge, 4, "models.local")[0]["result"][0]["k"] == "ollama"
    assert ask(bridge, 5, "models.add_local", {"name": "test-server", "url": "http://127.0.0.1:8080/v1"})[0]["result"][0]["k"] == "test-server"
    assert ask(bridge, 6, "auth.login", {"provider": "openai"})[0]["result"] == {"id": "l1"}
    for rid, (cmd, path) in enumerate([("auth.cancel", "/auth/cancel"), ("auth.code", "/auth/code"), ("auth.logout", "/auth/logout"), ("keys.delete", "/keys/delete")], start=7):
        assert ask(bridge, rid, cmd, {"x": 1})[0]["ok"] is True
        assert (StubSenses.seen[-1]["path"], StubSenses.seen[-1]["body"]) == (path, {"x": 1})
    assert "ak_test_5678" not in caplog.text, "a key value never reaches the brain's log"


def test_senses_errors_keep_their_code(bridge):
    frame, _ = ask(bridge, 1, "keys.set", {"id": "nope", "value": "sk-test-0000"})
    assert frame == {"id": 1, "ok": False, "error": {"code": "unknown_key_id", "message": "There is no key called nope"}}


def test_auth_events_reach_the_bridge(bridge):
    _, events = ask(bridge, 1, "auth.login", {"provider": "openai"})
    assert next_event(bridge, events) == {"event": "auth", "data": {"provider": "openai", "id": "l1", "phase": "browser"}}


def test_a_sign_in_waits_until_its_events_can_be_followed(stub, tmp_path):
    # The app starts senses and the brain together: a sign-in sent before the brain's /events stream is open would
    # report into nothing.
    StubSenses.events_delay = 0.5
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=stub)
    senses = Senses(config, retry_delays=(0.05,))
    with TestClient(create_app(config, commands=relay_commands(senses), events=senses.auth_events)) as client:
        with client.websocket_connect("/bridge") as ws:
            ws.send_json({"token": TOKEN})
            frame, events = ask(ws, 1, "auth.login", {"provider": "openai"})
            assert frame["ok"] is True
            assert next_event(ws, events)["data"]["phase"] == "browser"


def test_a_sign_in_whose_events_cannot_be_followed_is_refused(tmp_path, monkeypatch):
    monkeypatch.setattr("tandem_brain.senses.EVENTS_WAIT", 0.3)
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=free_port())
    senses = Senses(config, retry_delays=(0.05,))
    with TestClient(create_app(config, commands=relay_commands(senses), events=senses.auth_events)) as client:
        with client.websocket_connect("/bridge") as ws:
            ws.send_json({"token": TOKEN})
            frame, _ = ask(ws, 1, "auth.login", {"provider": "openai"})
    assert frame["ok"] is False and frame["error"]["code"] == "senses_unavailable"


def test_the_event_stream_comes_back_after_senses_drops_it(bridge):
    StubSenses.one_event_per_stream = True
    for rid, provider in enumerate(["openai", "anthropic"], start=1):
        _, events = ask(bridge, rid, "auth.login", {"provider": provider})
        assert next_event(bridge, events)["data"]["provider"] == provider
    assert sum(1 for s in StubSenses.seen if s["path"] == "/events") >= 2, "the brain reconnected"


def test_hello_lists_the_relayed_commands(bridge):
    commands = ask(bridge, 1, "hello")[0]["result"]["commands"]
    assert {"auth.state", "auth.login", "auth.cancel", "auth.code", "auth.logout", "keys.set", "keys.delete", "keys.list", "models.local", "models.add_local"} <= set(commands)


def test_senses_that_cannot_be_reached_is_an_error_not_a_hang(tmp_path):
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=free_port())
    with TestClient(create_app(config, commands=relay_commands(Senses(config)))) as client:
        with client.websocket_connect("/bridge") as ws:
            ws.send_json({"token": TOKEN})
            frame, _ = ask(ws, 1, "auth.state")
    assert frame["ok"] is False and frame["error"]["code"] == "senses_unavailable"
