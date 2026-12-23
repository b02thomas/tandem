"""Phase 7 (M30–M34) comprehensive unit & integration tests."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess

import pytest

from tandem_brain.chat import Chat
from tandem_brain.cli import _brain_url_and_token, run_cli
from tandem_brain.errors import CommandError
from tandem_brain.main import _workspace_audit, _workspace_backup
from tandem_brain.memory import Memory
from tandem_brain.screen.engine import FreefallScreenEngine
from tandem_brain.screen.safety import SafetyGate
from tandem_brain.store import Store
from tandem_brain.tools import documents as docs_mod
from tandem_brain.tools.registry import create_registry


@pytest.fixture
def ws(tmp_path: Path):
    home = tmp_path / "Tandem"
    (home / "Data").mkdir(parents=True)
    (home / "Memory").mkdir(parents=True)
    (home / "Agents").mkdir(parents=True)
    (home / "config").mkdir(parents=True)
    proj_root = home / "Projekte"
    (proj_root / "Verein" / "sources").mkdir(parents=True)
    (proj_root / "Verein" / "context").mkdir(parents=True)
    (proj_root / "Verein" / "context" / "notes.md").write_text("# Vereinsfest\n\nBudget liegt bei 2400 EUR.\n", encoding="utf-8")
    store = Store(home / "Data" / "tandem.db")
    store.settings_set({"secondBrain": {"root": str(proj_root), "projects": str(proj_root)}})
    store.apply({"entity": "project", "op": "insert", "data": {"id": "verein", "name": "Verein", "mono": "VE", "kw": ["Verein"], "agent": None}}, by="system")
    yield home, proj_root, store
    store.close()


# ---- M30: Persistent Agent, Threads & MemoryMiddleware ----

def test_m30_chat_threads_lifecycle(ws):
    home, _proj_root, store = ws

    class FakeHarness:
        def __init__(self):
            self.root = home
            self.started = []

        async def start(self, target, text, **kwargs):
            self.started.append((target, text, kwargs))
            return type("Run", (), {"id": "run_1", "agent": {"sandbox": "workspace"}})()

    events = []
    chat = Chat(FakeHarness(), store, lambda k, p: events.append((k, p)))
    t0 = chat.ensure_active_thread("main")
    assert t0 and t0.startswith("thr_")

    created = chat.thread_create({"agent": "main", "title": "Steuer 2027", "folder": "/tmp/steuer"})
    t1 = created["thread"]["id"]
    assert created["activeThreadId"] == t1

    listing = chat.threads_list({"agent": "main"})
    assert len(listing["threads"]) == 2
    assert listing["activeThreadId"] == t1

    chat.thread_rename({"threadId": t1, "title": "Steuererklärung 2027"})
    assert any(t["title"] == "Steuererklärung 2027" for t in chat.threads_list({"agent": "main"})["threads"])

    chat.thread_switch({"agent": "main", "threadId": t0})
    assert chat.threads_list({"agent": "main"})["activeThreadId"] == t0

    chat.thread_archive({"threadId": t1, "archived": True})
    assert all(t["id"] != t1 for t in chat.threads_list({"agent": "main"})["threads"])


@pytest.mark.asyncio
async def test_m30_memory_recall_for_prompt_and_conflict_dream(ws):
    home, _proj_root, store = ws
    mem = Memory(home, store)
    (home / "config" / "owner.md").write_text("# Owner\nName: Benedikt\n", encoding="utf-8")
    mem.update_active_goals(["M33 Dokumente testen", "M34 CLI prüfen"])
    mem.note("Lieblingsgetränk ist Espresso.", "chat:main")
    mem.note("Lieblingsgetränk ist Matcha.", "chat:main")

    block = mem.recall_for_prompt("Espresso Dokumente")
    assert "Benedikt" in block
    assert "M33 Dokumente testen" in block
    assert "Espresso" in block

    res = await mem.dream()
    assert res["merged"] >= 1
    assert res["conflicts"] >= 1


# ---- M31: Computer-Use 2.0 & Safety ----

def test_m31_safety_blocks_password_managers_and_single_json_act():
    gate = SafetyGate()
    verdict = gate.assess(action="click", target="1Password", target_label="Copy", mode="drive", approved=True)
    assert not verdict.allowed
    assert "password manager" in verdict.reason.lower()

    captured: list[list[str]] = []

    def fake_runner(args, _env):
        captured.append(args)
        return {"ok": True, "steps": 1}

    engine = FreefallScreenEngine(runner=fake_runner)
    out = engine.act(action="click", target="Notes", target_label="New Note", x=100, y=120, mode="drive", approved=True)
    assert out["ok"] is True
    # Must pass single JSON object argument to `tandem-hands act <json>`
    act_cmds = [c for c in captured if len(c) >= 1 and c[0] == "act"]
    assert act_cmds
    assert len(act_cmds[0]) == 2
    parsed = json.loads(act_cmds[0][1])
    assert parsed["app"] == "Notes"
    assert isinstance(parsed["steps"], list) and len(parsed["steps"]) == 1


def test_m31_browser_fill_blocks_passwords_and_click_gates_risky(ws):
    home, _proj_root, store = ws
    reg = create_registry(store, home=home)
    by_name = {fn.__name__: fn for fn in reg.functions}

    pw_res = by_name["browser.fill"](field="Password", value="secret123")
    assert pw_res["ok"] is False and pw_res["blocked"] is True

    risky_click = by_name["browser.click"](text="Buy Now & Pay", approved=False)
    assert risky_click["ok"] is False and risky_click["blocked"] is True


# ---- M33: PDF, DOCX, XLSX, PPTX Creation, Read, Preview & Search ----

def test_m33_documents_full_roundtrip_and_readonly_sources(ws):
    home, proj_root, store = ws

    pdf_res = docs_mod.create_pdf(
        store, home,
        project="verein",
        title="Jahresbericht 2027",
        subtitle="Musterverein e.V.",
        sections=[
            {"heading": "Überblick", "body": "Das Jahr verlief erfolgreich.", "bullets": ["124 Mitglieder", "Saldo +6.200 EUR"]},
            {"heading": "Finanzen", "table": [["Posten", "EUR"], ["Beiträge", "4200"], ["Ausgaben", "1800"]]},
        ],
    )
    assert pdf_res["ok"] and Path(pdf_res["diskPath"]).is_file()
    assert pdf_res["relPath"].startswith("deliverables/")
    pdf_read = docs_mod.read_document(store, home, project="verein", path=pdf_res["relPath"])
    assert "Jahresbericht 2027" in pdf_read["text"]
    assert pdf_read["pageCount"] >= 1

    docx_res = docs_mod.create_docx(
        store, home,
        project="verein",
        title="Einladung Hauptversammlung",
        sections=[{"heading": "Tagesordnung", "bullets": ["Begrüßung", "Kassenbericht", "Neuwahlen"]}],
    )
    assert docx_res["ok"] and Path(docx_res["diskPath"]).is_file()
    docx_pv = docs_mod.preview_file(store, home, "verein", docx_res["relPath"])
    assert docx_pv["kind"] == "docx" and "Tagesordnung" in docx_pv["text"]

    xlsx_res = docs_mod.create_xlsx(
        store, home,
        project="verein",
        title="Budget 2027",
        sheets=[
            {"name": "Budget", "columns": ["Posten", "Plan EUR"], "rows": [["Zelt", 1200], ["Musik", 600], ["Summe", "=SUM(B2:B3)"]]},
        ],
    )
    assert xlsx_res["ok"] and Path(xlsx_res["diskPath"]).is_file()
    xlsx_pv = docs_mod.preview_file(store, home, "verein", xlsx_res["relPath"])
    assert xlsx_pv["kind"] == "xlsx"
    assert xlsx_pv["sheets"][0]["formulas"].get("B4") == "=SUM(B2:B3)"

    pptx_res = docs_mod.create_pptx(
        store, home,
        project="verein",
        title="Vorstand Pitch 2027",
        slides=[
            {"eyebrow": "MUSTERVEREIN", "title": "Jahresplanung 2027", "bullets": ["Frühjahrskonzert April", "Sommerfest Juli"], "notes": "Kurz vorstellen."},
            {"title": "Budget", "bullets": ["Ziel-Saldo +6.200 EUR"]},
        ],
    )
    assert pptx_res["ok"] and Path(pptx_res["diskPath"]).is_file()
    pptx_pv = docs_mod.preview_file(store, home, "verein", pptx_res["relPath"])
    assert pptx_pv["kind"] == "pptx" and pptx_pv["slideCount"] == 2
    assert pptx_pv["slides"][0]["notes"] == "Kurz vorstellen."

    # Read-only protection for sources/
    with pytest.raises(CommandError) as exc:
        docs_mod.create_pdf(store, home, project="verein", title="Hack", path="sources/illegal.pdf")
    assert exc.value.code == "read_only"

    # Full-text search finds both markdown & generated Office files
    search_hits = docs_mod.search_files(store, home, query="Frühjahrskonzert", project="verein")
    assert search_hits["count"] >= 1
    assert any(m["kind"] == "pptx" for m in search_hits["matches"])


# ---- M34: Tandem CLI bridge.json Discovery, Audit & Backup ----

def test_m34_cli_bridge_autodiscovery_and_backup_audit(ws, monkeypatch):
    home, _proj_root, store = ws
    monkeypatch.delenv("TANDEM_BRAIN_PORT", raising=False)
    monkeypatch.delenv("TANDEM_TOKEN", raising=False)
    monkeypatch.delenv("TANDEM_LAUNCH_TOKEN", raising=False)

    bridge_file = home / "Data" / "bridge.json"
    bridge_file.write_text(json.dumps({"port": 19999, "token": "tok_test_123", "pid": 42}), encoding="utf-8")
    url, token = _brain_url_and_token(home)
    assert url == "http://127.0.0.1:19999"
    assert token == "tok_test_123"

    # Audit & 1-click ZIP backup
    audit = _workspace_audit(home, store)
    assert isinstance(audit["entries"], list)

    backup = _workspace_backup(home)
    assert backup["ok"] is True
    assert Path(backup["path"]).is_file()
    assert backup["filesCount"] >= 1

    # Offline CLI context works cleanly
    code, out = run_cli(["--home", str(home), "context", "--json"])
    assert code == 0
    assert json.loads(out)
