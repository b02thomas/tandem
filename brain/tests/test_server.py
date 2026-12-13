"""The brain's server (CONTRACTS §1, §2): bearer token on HTTP, token as the first WebSocket message, `hello`."""

import logging

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from tandem_brain.config import Config, from_env
from tandem_brain.logs import RedactTokens
from tandem_brain.server.app import CommandError, create_app

TOKEN = "ab" * 32


@pytest.fixture
def client(tmp_path):
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    def refuse(_args):
        raise CommandError("not_found", "No card c1")

    commands = {"echo.say": lambda args: {"said": args.get("text", "")}, "cards.get": refuse}
    with TestClient(create_app(config, commands=commands)) as c:
        yield c


def test_health_answers_with_the_token(client):
    r = client.get("/health", headers={"Authorization": f"Bearer {TOKEN}"})
    assert r.status_code == 200
    assert r.json()["ok"] is True


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": TOKEN}])
def test_health_refuses_a_missing_or_wrong_token(client, headers):
    assert client.get("/health", headers=headers).status_code == 401


def test_socket_with_a_wrong_first_message_is_closed(client):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"token": "wrong"})
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4401


def test_socket_that_sends_a_command_before_the_token_is_closed(client):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"id": 1, "cmd": "hello", "args": {}})
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4401


def test_hello_lists_the_commands(client):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        ws.send_json({"id": 7, "cmd": "hello", "args": {}})
        reply = ws.receive_json()
    assert reply["id"] == 7 and reply["ok"] is True
    assert reply["result"]["version"]
    assert reply["result"]["commands"] == ["agents.create", "agents.list", "cards.get", "echo.say", "hello"]


def test_agents_list_reads_the_workspace_snapshot(tmp_path):
    harness = tmp_path / "Harnesses" / "deepagents"
    harness.mkdir(parents=True)
    (harness / "HARNESS.toml").write_text('name = "Deepagents"\ncommand = "python"\nargs = []\n')
    agent = tmp_path / "Agents" / "helper"
    agent.mkdir(parents=True)
    (agent / "AGENT.md").write_text("---\nname: Helper\nharness: deepagents\n---\nRead only.\n")
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    with TestClient(create_app(config)) as c, c.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        ws.send_json({"id": 1, "cmd": "agents.list", "args": {}})
        reply = ws.receive_json()
    assert reply == {"id": 1, "ok": True, "result": {"agents": [{"id": "helper", "path": str(agent / "AGENT.md"), "warnings": [], "name": "Helper", "harness": "deepagents", "instructions": "Read only."}]}}


def test_commands_answer_with_their_id_and_unknown_ones_fail(client):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        ws.send_json({"id": 1, "cmd": "echo.say", "args": {"text": "hi"}})
        assert ws.receive_json() == {"id": 1, "ok": True, "result": {"said": "hi"}}
        ws.send_json({"id": 2, "cmd": "cards.nope", "args": {}})
        reply = ws.receive_json()
    assert reply["id"] == 2 and reply["ok"] is False
    assert reply["error"]["code"] == "unknown_command"


def test_config_reads_the_environment(tmp_path):
    env = {"TANDEM_TOKEN": TOKEN, "TANDEM_HOME": str(tmp_path), "TANDEM_BRAIN_PORT": "4100", "TANDEM_SENSES_PORT": "4101"}
    c = from_env(env)
    assert (c.token, c.home, c.brain_port, c.senses_port) == (TOKEN, tmp_path, 4100, 4101)
    assert c.log_file == tmp_path / "Data" / "logs" / "brain.log"


def test_config_without_a_token_refuses_to_start(tmp_path):
    with pytest.raises(SystemExit):
        from_env({"TANDEM_HOME": str(tmp_path)})


def test_home_defaults_to_tandem_in_the_home_folder(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    assert from_env({"TANDEM_TOKEN": TOKEN}).home == tmp_path / "Tandem"


def test_logs_never_carry_the_token():
    record = logging.LogRecord("brain", logging.INFO, __file__, 1, "got %s and Bearer %s", (TOKEN, TOKEN), None)
    RedactTokens([TOKEN]).filter(record)
    assert TOKEN not in record.getMessage()


@pytest.mark.parametrize(
    ("text", "hidden"),
    [
        ("Authorization: Bearer abc.def-123", "abc.def-123"),
        ("key sk-test-1234abcdEFGH saved", "sk-test-1234abcdEFGH"),
        ("gemini AIzaSyA1234567890abcdefghijk ok", "AIzaSyA1234567890abcdefghijk"),
    ],
)
def test_key_shapes_are_hidden(text, hidden):
    record = logging.LogRecord("brain", logging.INFO, __file__, 1, text, None, None)
    RedactTokens([]).filter(record)
    assert hidden not in record.getMessage() and "[redacted]" in record.getMessage()


@pytest.mark.parametrize("text", ["a risk-free-strategy-2026 plan", "ask-me-anything-today", "the sk- prefix alone", "desk_sk-1"])
def test_ordinary_words_stay(text):
    record = logging.LogRecord("brain", logging.INFO, __file__, 1, text, None, None)
    RedactTokens([]).filter(record)
    assert record.getMessage() == text


def test_a_command_error_answers_with_its_code(client):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        ws.send_json({"id": 3, "cmd": "cards.get", "args": {"id": "c1"}})
        assert ws.receive_json() == {"id": 3, "ok": False, "error": {"code": "not_found", "message": "No card c1"}}


def test_workspace_snapshot_is_empty_until_the_workspace_module_exists(client):
    # A caller that does not configure the workspace gets the empty shape used by unit fakes.
    r = client.get("/workspace/snapshot", headers={"Authorization": f"Bearer {TOKEN}"})
    assert r.status_code == 200
    assert r.json() == {"agents": [], "harnesses": [], "second_brain": None}


def test_workspace_snapshot_returns_real_agents_and_harnesses(tmp_path):
    root = tmp_path
    (root / "Agents" / "main").mkdir(parents=True)
    (root / "Agents" / "main" / "AGENT.md").write_text(
        "---\nname: Main\nharness: deepagents\nscope:\n  read: [.]\n---\nMain.\n"
    )
    (root / "Harnesses" / "deepagents").mkdir(parents=True)
    (root / "Harnesses" / "deepagents" / "HARNESS.toml").write_text('name = "Deep Agents"\nadapter = "deepagents"\n')
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    with TestClient(create_app(config)) as c:
        r = c.get("/workspace/snapshot", headers={"Authorization": f"Bearer {TOKEN}"})

    assert r.status_code == 200
    assert r.json()["agents"][0]["name"] == "Main"
    assert r.json()["harnesses"][0]["id"] == "deepagents"
    assert r.json()["second_brain"] is None


def test_workspace_changes_are_broadcast_as_workspace_events(tmp_path):
    from tandem_brain.events import Hub

    (tmp_path / "Agents").mkdir()
    hub = Hub()
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    with TestClient(create_app(config, events=hub.stream, publish_event=hub.publish)) as c:
        with c.websocket_connect("/bridge") as ws:
            ws.send_json({"token": TOKEN})
            agent = tmp_path / "Agents" / "x"
            agent.mkdir()
            (agent / "AGENT.md").write_text("---\nname: X\nharness: deepagents\n---\n")
            event = ws.receive_json()

    assert event["event"] == "workspace"
    assert any(item["id"] == "x" for item in event["data"]["agents"])


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}])
def test_workspace_snapshot_refuses_a_missing_or_wrong_token(client, headers):
    assert client.get("/workspace/snapshot", headers=headers).status_code == 401


def test_a_socket_that_never_says_who_it_is_is_closed(client, monkeypatch):
    monkeypatch.setattr("tandem_brain.server.app.FIRST_MESSAGE_WAIT", 0.2)
    with client.websocket_connect("/bridge") as ws:
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_text()
    assert closed.value.code == 4401


@pytest.mark.parametrize("bad", ["not json", "[1, 2]", '{"id": 7, "cmd": "echo.say", "args": [1]}'])
def test_a_bad_frame_is_answered_and_the_socket_stays_open(client, bad):
    with client.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        ws.send_text(bad)
        frame = ws.receive_json()
        assert frame["ok"] is False and frame["error"]["code"] == "bad_frame"
        ws.send_json({"id": 8, "cmd": "echo.say", "args": {"text": "still here"}})
        assert ws.receive_json() == {"id": 8, "ok": True, "result": {"said": "still here"}}


def test_a_traceback_in_the_log_is_redacted_too(tmp_path):
    import os
    import stat

    from tandem_brain import logs

    log_file = tmp_path / "logs" / "brain.log"
    log = logs.setup(log_file, [TOKEN])
    try:
        raise RuntimeError(f"call failed with {TOKEN} and sk-test-12345678")
    except RuntimeError:
        log.exception("command failed")
    for h in logging.getLogger().handlers:
        h.flush()
    text = log_file.read_text()
    assert "command failed" in text and "RuntimeError" in text, "control: the traceback was written"
    assert TOKEN not in text and "sk-test-12345678" not in text
    assert stat.S_IMODE(os.stat(log_file).st_mode) == 0o600
    for h in list(logging.getLogger().handlers):
        if getattr(h, "baseFilename", None) == str(log_file):
            logging.getLogger().removeHandler(h)
            h.close()


def test_memory_http_routes_write_then_recall_with_source(tmp_path):
    from tandem_brain.memory import Memory
    from tandem_brain.store import Store

    store = Store(":memory:")
    memory = Memory(tmp_path, store)
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    with TestClient(create_app(config, memory=memory)) as c:
        headers = {"Authorization": f"Bearer {TOKEN}"}
        saved = c.post("/memory/note", headers=headers, json={"text": "Prefers short answers", "source": "chat:1"})
        found = c.get("/memory/recall?q=short", headers=headers)
    assert saved.status_code == 200 and saved.json()["id"]
    assert found.status_code == 200
    assert found.json()["results"][0]["sources"] == ["chat:1"]
    store.close()


def test_create_agent_persists_a_discoverable_folder_without_overwriting(tmp_path):
    harness = tmp_path / "Harnesses/deepagents"
    harness.mkdir(parents=True)
    (harness / "HARNESS.toml").write_text('name = "Deepagents"\ncommand = "python"\nargs = []\n')
    config = Config(token=TOKEN, home=tmp_path, brain_port=0, senses_port=0)
    args = {"name": "Inbox Butler", "role": "Draft: replies", "color": "#059669"}
    with TestClient(create_app(config)) as c, c.websocket_connect("/bridge") as ws:
        ws.send_json({"token": TOKEN})
        for i, name in enumerate(["Inbox Butler", "Inbox Butler", "runs", "  "]):
            ws.send_json({"id": i, "cmd": "agents.create", "args": {**args, "name": name}})
            reply = ws.receive_json()
            if i == 0:
                assert reply["result"]["id"] == "inbox-butler"
            else:
                assert reply["error"]["code"] == ("already_exists" if i == 1 else "bad_args")
    with TestClient(create_app(config)) as c:
        data = c.get("/workspace/snapshot", headers={"Authorization": f"Bearer {TOKEN}"}).json()
    agent, = data["agents"]
    assert agent["instructions"] == args["role"]
    assert agent["color"] == args["color"]
    assert not agent["warnings"]
