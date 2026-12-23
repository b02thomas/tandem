"""Phase 9 (M38, M39, M40) tests: Progressive disclosure, offloading, thread compression,
Open Loops, Procedural Learning, Skill Creator, EventTriggerBus & DownloadsWatcher, Deep Research dossier."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
from pathlib import Path

from tandem_brain.briefing import build_morning_briefing
from tandem_brain.context_engineering import (
    build_progressive_skill_hint,
    compress_thread_messages,
    offload_large_output,
    partition_tools,
)
from tandem_brain.open_loops import add_loop, list_loops, resolve_loop
from tandem_brain.procedural_learning import record_correction
from tandem_brain.store import Store
from tandem_brain.tools.skills_tools import create_skill, list_skill_summaries, test_skill as run_skill_test
from tandem_brain.tools.web_research import active_research_provider, write_research_dossier
from tandem_brain.watchers import DownloadsWatcher, EventTriggerBus, suggest_file_target


def test_m38_progressive_disclosure_reduces_tools():
    sample_tools = [
        "memory.search", "tasks.create", "loops.add", "skill.activate",
        "mail.send", "mail.read", "gmail.list",
        "calendar.read", "calendar.update",
        "doc.create_pdf", "doc.create_docx", "doc.create_xlsx", "doc.create_pptx",
        "screen.click", "screen.type", "browser.click", "browser.fill",
        "fitness.log", "finance.add_invoice", "shell.run", "git.diff",
    ]
    visible, hidden = partition_tools(sample_tools)
    assert len(visible) < len(sample_tools) * 0.5
    assert "mail" in hidden and "documents" in hidden and "computer-use" in hidden

    visible_docs, hidden_docs = partition_tools(sample_tools, active_groups=["documents"])
    assert "doc.create_pdf" in visible_docs
    assert "documents" not in hidden_docs

    hint = build_progressive_skill_hint([{"name": "morning-brief", "description": "Daily briefing"}], hidden)
    assert "skill.activate" in hint and "morning-brief" in hint


def test_m38_offload_and_thread_compression(tmp_path: Path):
    big = "A" * 6000
    res = offload_large_output(tmp_path / "run1", "doc.read", big)
    assert res["offloaded"] is True
    assert Path(res["path"]).is_file()
    assert len(res["content"]) < 700
    assert "offloaded" in res["content"]

    small = offload_large_output(tmp_path / "run1", "memory.search", "short")
    assert small["offloaded"] is False
    assert small["content"] == "short"

    msgs = [{"role": "user", "content": f"Turn {i} " + ("word " * 120)} for i in range(16)]
    comp, meta = compress_thread_messages(msgs, max_tokens=500, keep_recent=4)
    assert meta["compressed"] is True
    assert meta["afterTokens"] < meta["beforeTokens"]
    assert len(comp) == 5
    assert comp[0]["role"] == "system"


def test_m39_open_loops_and_briefing_integration(tmp_path: Path):
    now = datetime(2026, 12, 21, 9, 0).astimezone()
    lp = add_loop(tmp_path, "Warten auf Angebot von Handwerker", waiting_on="Markus", due_date="2026-12-24", project="Musterverein", now=now - timedelta(days=4))
    assert len(list_loops(tmp_path, status="open")) == 1
    stale = list_loops(tmp_path, stale_days=3, today=date(2026, 12, 21))
    assert len(stale) == 1 and stale[0]["id"] == lp["id"]

    data_dir = tmp_path / "Data"
    data_dir.mkdir(parents=True, exist_ok=True)
    store = Store(data_dir / "tandem.db")
    try:
        brief = build_morning_briefing(store, tmp_path, now=now)
        assert any(s["id"] == "openLoops" for s in brief["sections"])
    finally:
        store.close()

    resolved = resolve_loop(tmp_path, lp["id"], now=now)
    assert resolved is not None and resolved["status"] == "resolved"
    assert list_loops(tmp_path, status="open") == []


def test_m39_procedural_learning_proposes_after_two_corrections(tmp_path: Path):
    data_dir = tmp_path / "Data"
    data_dir.mkdir(parents=True, exist_ok=True)
    store = Store(data_dir / "tandem.db")
    try:
        first = record_correction(store, card_kind="email_reply", before_text="Sehr geehrte Damen", after_text="Hallo Markus,")
        assert first["recorded"] is True and first["proposed"] is False

        second = record_correction(store, card_kind="email_reply", before_text="Sehr geehrte Frau", after_text="Hallo Lisa,")
        assert second["proposed"] is True
        assert "Du" in second["proposal"]["rule"]
        assert second["proposal"]["target"] == "Skills/inbox-reply/SKILL.md"
    finally:
        store.close()


def test_m39_skill_creator(tmp_path: Path):
    made = create_skill(
        tmp_path,
        "monatliche-abrechnung",
        description="Rechnungen sammeln und als Übersicht speichern",
        steps=["Belege aus Finanzen/sources/ prüfen", "Excel-Übersicht erstellen"],
        triggers=["abrechnung", "rechnung"],
    )
    assert made["ok"] is True
    assert Path(made["path"]).is_file()
    assert any(s["name"] == "monatliche-abrechnung" for s in list_skill_summaries(tmp_path))
    check = run_skill_test(tmp_path, "monatliche-abrechnung", "Bitte mach die monatliche Abrechnung")
    assert check["ok"] is True and check["wouldActivate"] is True and check["hasSteps"] is True


def test_m40_event_bus_downloads_watcher_and_research(tmp_path: Path):
    dl = tmp_path / "Downloads"
    dl.mkdir()
    (dl / "old.pdf").write_bytes(b"%PDF")

    watcher = DownloadsWatcher(dl)
    assert watcher.seed() == 1
    assert watcher.scan_new() == []

    (dl / "Hetzner_Rechnung_2026-12.pdf").write_bytes(b"%PDF-new")
    found = watcher.scan_new()
    assert len(found) == 1
    assert found[0]["project"] == "Finanzen"
    assert found[0]["kind"] == "invoice"
    assert suggest_file_target("Musterverein_Vorstand.docx")["project"] == "Inbox"
    names = ["Uni", "Musterverein", "Musterverein Fest"]
    assert suggest_file_target("Musterverein_Vorstand.docx", names)["project"] == "Musterverein"
    assert suggest_file_target("musterverein-fest-plan.pdf", names)["project"] == "Musterverein Fest"
    assert suggest_file_target("Universum.pdf", names)["project"] == "Inbox"
    (dl / "Musterverein_Satzung.pdf").write_bytes(b"%PDF-club")
    watcher.projects = names
    assert watcher.scan_new()[0]["project"] == "Musterverein"

    seen = []
    bus = EventTriggerBus()
    bus.on("download_file", lambda p: seen.append(p))
    assert asyncio.run(bus.emit("download_file", found[0])) == 1
    assert len(seen) == 1

    assert active_research_provider({}) == "local"
    assert active_research_provider({"TAVILY_API_KEY": "tvly-123"}) == "tavily"
    dossier = write_research_dossier(tmp_path / "proj", "Market Check", "Key findings here.", [{"title": "Example", "url": "https://example.com", "snippet": "Good source"}])
    assert dossier["ok"] is True and Path(dossier["path"]).is_file()
