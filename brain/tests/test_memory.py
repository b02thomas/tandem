import asyncio
import json
from pathlib import Path

from tandem_brain.memory import Memory, _blocks
from tandem_brain.store import Store


def test_dream_deduplicates_and_preserves_sources_and_mid_dream_note(tmp_path):
    store = Store(":memory:")
    memory = None

    def add_during_dream():
        memory.note("My preferred editor is Vim", "conversation:later")

    memory = Memory(tmp_path, store, dream_hook=add_during_dream)
    memory.note("Prefers green tea", "conversation:1")
    memory.note("Prefers green tea!", "conversation:2")
    memory.note("Works in Berlin", "conversation:3")
    result = asyncio.run(memory.dream())
    assert result["merged"] == 3
    topics = list((tmp_path / "Memory" / "topics").glob("*.md"))
    entries = [entry for path in topics for entry in _blocks(path.read_text())]
    tea = [entry for entry in entries if entry["text"].lower().startswith("prefers green tea")]
    assert len(tea) == 1
    assert set(tea[0]["sources"]) == {"conversation:1", "conversation:2"}
    assert [entry["text"] for entry in _blocks(memory.buffer.read_text())] == ["My preferred editor is Vim"]
    recalled = memory.recall("Berlin")
    assert len(recalled) == 1 and recalled[0]["text"] == "Works in Berlin"
    assert store.search("Berlin")[0]["entity"] == "memory_index"
    report = Path(result["review"])
    assert "## Approve" in report.read_text() and "## Reject" in report.read_text()
    store.close()


def test_legacy_import_is_once_and_includes_commitments_and_learned_facts(tmp_path):
    store = Store(":memory:")
    data = tmp_path / "Data"
    data.mkdir()
    (data / "memory.json").write_text(json.dumps({"version": 1, "commitments": [{"id": "c1", "text": "Call the dentist"}], "facts": [{"id": "f1", "text": "Prefers short answers"}]}))
    memory = Memory(tmp_path, store)
    assert memory.import_legacy() == 2
    assert memory.import_legacy() == 0
    assert {row["text"] for row in memory.recall("Prefers")} == {"Prefers short answers"}
    assert {row["text"] for row in memory.recall("dentist")} == {"Call the dentist"}
    store.close()


def test_memory_tools_are_namespaced_and_share_module_functions(tmp_path):
    from tandem_brain.memory import TOOL_SCHEMAS, create_tools

    memory = Memory(tmp_path)
    funcs = create_tools(memory)
    assert [schema["name"] for schema in TOOL_SCHEMAS] == ["memory.note", "memory.recall"]
    first = funcs[0]("Remember this", "test")
    assert funcs[1]("Remember")["results"][0]["text"] == "Remember this"
    assert first["id"]


def test_memory_tools_register_with_langchain():
    from langchain_core.tools import tool
    from tandem_brain.memory import TOOL_SCHEMAS, create_tools

    registered = [tool(fn) for fn in create_tools(None)]
    assert {t.name: t.description for t in registered} == {s["name"]: s["description"] for s in TOOL_SCHEMAS}
