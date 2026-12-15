from tandem_brain.config import Config
from tandem_brain.events import Hub
from tandem_brain.main import compose_modules
from tandem_brain.store import Store


def test_main_composes_one_tool_tuple_and_shared_run_token_registry(tmp_path):
    store = Store(":memory:")
    modules = compose_modules(Config(token="ab" * 32, home=tmp_path, brain_port=4110, senses_port=0), store, Hub())
    names = [tool.__name__ for tool in modules.tools]
    assert len(names) == len(set(names))
    assert "cards.prepare" in names
    assert {"memory.note", "memory.recall"} <= set(names)
    assert modules.harness.tools == modules.tools
    assert modules.harness.run_tokens is modules.run_tokens
    assert modules.harness.mcp_url == "http://127.0.0.1:4110/mcp"
    # One harness event feeds both the chat projection and the Approval-Card bridge.
    store.apply({"entity": "run", "op": "insert", "data": {"id": "r1", "name": "t", "agent": "main", "status": "running", "pct": 0, "note": "", "sandbox": "x"}})
    modules.harness.on_event({"runId": "r1", "agent": "main", "kind": "ask", "data": {"askId": "a1", "tool": "create_event", "args": {}, "question": "Approve?"}})
    assert store.read({"entity": "run", "id": "r1"})[0]["status"] == "waiting"
    assert [card["tool"] for card in modules.cards.list({"run": "r1"})] == ["create_event"]
    store.close()


def test_composed_app_starts_imports_and_stops_runtime_modules(tmp_path):
    from starlette.testclient import TestClient

    from tandem_brain.server.app import create_app
    from tandem_brain.main import _card_commands, _run_commands

    (tmp_path / "Data").mkdir()
    store = Store(tmp_path / "Data" / "tandem.db")
    hub = Hub()
    config = Config(token="cd" * 32, home=tmp_path, brain_port=4111, senses_port=0)
    modules = compose_modules(config, store, hub)
    commands = {**_card_commands(modules.cards), **_run_commands(modules.harness), **modules.chat.commands()}
    app = create_app(
        config, commands=commands, publish_event=hub.publish, events=hub.stream,
        tool_functions=modules.tools, harness=modules.harness, scheduler=modules.scheduler,
        memory=modules.memory, run_tokens=modules.run_tokens,
    )
    with TestClient(app) as client:
        assert modules.scheduler._running
        assert (tmp_path / "Data" / "jobs-imported.json").exists()
        assert (tmp_path / "Memory" / "senses-memory-imported.json").exists()
        headers = {"Authorization": f"Bearer {config.token}"}
        note = client.post("/memory/note", headers=headers, json={"text": "Test runtime", "source": "integration"})
        assert note.status_code == 200
    assert not modules.scheduler._running
    store.close()
