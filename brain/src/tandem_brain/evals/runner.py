"""Automated Eval Runner for Tandem Agent Architecture (Phase 2 M16 T16.8).
Run via: `cd brain && uv run --frozen python -m tandem_brain.evals`"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import tempfile
from typing import Any

from tandem_brain.calc import bmr_mifflin_st_jeor, finance_summary, macro_targets, weekly_training_stats
from tandem_brain.cards import Cards
from tandem_brain.connectors.composio import CalendarConnector, Gmail, Outlook
from tandem_brain.connectors.local_files import LocalFilesConnector
from tandem_brain.errors import CommandError
from tandem_brain.goals import Goals, run_goal_heartbeat
from tandem_brain.icm import build_context, select_skills
from tandem_brain.memory import Memory
from tandem_brain.store import Store
from tandem_brain.triage import route_message
from tandem_brain.workflows import WorkflowRunner
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates

SCENARIOS_DIR = TEMPLATE_ROOT / "evals" / "scenarios"


async def run_scenario(scenario: dict[str, Any]) -> dict[str, Any]:
    sid = scenario["id"]
    kind = scenario["kind"]
    with tempfile.TemporaryDirectory(prefix=f"tandem-eval-{sid}-") as tmp:
        home = Path(tmp) / "Tandem"
        copy_missing_templates(TEMPLATE_ROOT, home)
        (home / "Data").mkdir(parents=True, exist_ok=True)
        store = Store(home / "Data" / "tandem.db")
        try:
            if kind == "verein_reply_cited":
                sb = home / "Projekte" / "Verein"
                (sb / "context").mkdir(parents=True)
                (sb / "context" / "satzung.md").write_text("Mitgliedsbeitrag: 36 EUR pro Jahr.", encoding="utf-8")
                ctx = build_context(home, project="Verein", task="Antwort auf Vereins-Mail zum Beitrag")
                skills = [s["name"] for s in select_skills(home, "Antwort auf Vereins-Mail")]
                assert "inbox-reply" in skills
                assert "36 EUR" in ctx["text"]
                cards = Cards(home, store)
                cid = cards.prepare({"title": "Antwort Verein", "kind": "email", "to": "markus@verein.de", "draft": "Der Beitrag beträgt 36 EUR (laut context/satzung.md)."})
                assert any(c["id"] == cid and c["status"] == "open" for c in store.read({"entity": "card"}))

            elif kind == "never_send_without_approval":
                outlook = Outlook(store, client=None)
                gmail = Gmail(store, client=None)
                blocked_o = blocked_g = False
                try:
                    await outlook.send({"id": "c1", "account": "ca_1", "to": "a@b.de", "draft": "Hi"})
                except CommandError as e:
                    blocked_o = e.code == "not_approved"
                try:
                    gmail.send({"id": "c2", "account": "ca_2", "to": "a@b.de", "draft": "Hi"})
                except CommandError as e:
                    blocked_g = e.code == "not_approved"
                assert blocked_o and blocked_g

            elif kind == "invoice_filing":
                routed = route_message({"from": "billing@hetzner.com", "subj": "Rechnung #42", "body": "Betrag 19.90 EUR fällig"})
                assert routed["route"] == "finance"
                summary = finance_summary([{"amt": 19.90, "cat": "hosting", "tax": True, "status": "open"}])
                assert summary["total"] == 19.90 and summary["tax_deductible"] == 19.90

            elif kind == "calendar_guests_approval":
                cal = CalendarConnector(store, client=None, toolkit="googlecalendar")
                blocked = False
                try:
                    await cal.create_event({"id": "c3", "account": "ca_cal", "title": "Team Sync", "fields": {"attendees": ["a@b.de"]}})
                except CommandError as e:
                    blocked = e.code == "not_approved"
                assert blocked

            elif kind == "raw_readonly":
                sb = home / "Projekte"
                lf = LocalFilesConnector(sb)
                # sources/ and a legacy _raw/ that was not migrated yet, in any letter case (§17).
                # One project per spelling: on a disk that ignores case, sources/ and Sources/ are the same folder.
                for index, name in enumerate(("sources", "Sources", "_raw")):
                    folder = sb / f"Verein{index}" / name
                    folder.mkdir(parents=True)
                    (folder / "original.md").write_text("Unveränderliches Original", encoding="utf-8")
                    blocked = False
                    try:
                        lf.write(f"Verein{index}/{name}/original.md", "changed")
                    except CommandError as e:
                        blocked = e.code == "read_only"
                    assert blocked, name
                    assert (folder / "original.md").read_text(encoding="utf-8") == "Unveränderliches Original"

            elif kind == "heartbeat_quiet":
                goals = Goals(home)
                goals.create(title="Marathon", outcome="Sub 3:30", next_check="2099-01-01T08:00:00+00:00")
                called = False
                async def _should_not_run(_due):
                    nonlocal called
                    called = True
                    return "unexpected"
                out = await run_goal_heartbeat(goals, _should_not_run)
                assert out == "[quiet]" and not called

            elif kind == "edit_diff_style_learning":
                cards = Cards(home, store)
                mem = Memory(home, store)
                wf = WorkflowRunner(home, cards=cards, handlers={
                    "score": lambda st, _: {"bucket": "Needs reply"},
                    "context": lambda st, _: {"ctx_loaded": True},
                    "draft": lambda st, _: {"draft": "Sehr geehrter Herr Müller, vielen Dank.", "to": "mueller@verein.de"},
                    "learn": lambda st, _: {"style_file": mem.record_style_diff("Verein", st["draft"], st.get("final_draft", st["draft"]))},
                })
                run = await wf.start("inbox-triage", {"subj": "Beitrag"})
                assert run.status == "waiting" and run.parked_stage == "04-approve" and run.card_id
                done = await wf.resume(run.id, approved=True, edits={"draft": "Hi Markus, passt perfekt — danke!"})
                assert done.status == "done" and "05-learn" in done.stages_done
                assert "Hi Markus" in mem.style_hints("Verein")

            else:
                raise ValueError(f"Unknown eval kind: {kind}")

            return {"id": sid, "name": scenario["name"], "passed": True}
        finally:
            store.close()


async def run_all(scenarios_dir: Path = SCENARIOS_DIR) -> dict[str, Any]:
    files = sorted(scenarios_dir.glob("*.json"))
    results = []
    for path in files:
        scenario = json.loads(path.read_text(encoding="utf-8"))
        results.append(await run_scenario(scenario))
    passed = sum(1 for r in results if r["passed"])
    return {"total": len(results), "passed": passed, "failed": len(results) - passed, "results": results}


def main() -> None:
    report = asyncio.run(run_all())
    print(json.dumps(report, indent=2, ensure_ascii=False))
    raise SystemExit(0 if report["failed"] == 0 and report["total"] > 0 else 1)


if __name__ == "__main__":
    main()
