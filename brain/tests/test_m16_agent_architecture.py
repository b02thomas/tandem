"""Comprehensive tests for Phase 2 M16: ICM Skills, Triage, Calc, Workflows, Goals/Heartbeat, Outcomes/Dreaming/Style, Triggers/Middleware, CLI, and Evals."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path

import pytest

from tandem_brain.calc import bmr_mifflin_st_jeor, finance_summary, macro_targets, pace_min_per_km, tdee, weekly_training_stats
from tandem_brain.cards import Cards
from tandem_brain.cli import run_cli
from tandem_brain.evals import run_all
from tandem_brain.goals import Goals, run_goal_heartbeat
from tandem_brain.icm import build_context, list_skills, select_skills
from tandem_brain.memory import Memory
from tandem_brain.middleware import ContextMiddleware, PresenceMiddleware
from tandem_brain.scheduler.triggers import EventTriggers
from tandem_brain.store import Store
from tandem_brain.triage import route_message
from tandem_brain.workflows import WorkflowRunner
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates


def test_t16_1_icm_skills_and_selective_loading(tmp_path: Path):
    home = tmp_path / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    all_skills = {s["name"] for s in list_skills(home)}
    assert {"goals", "dreaming", "morning-brief", "inbox-reply", "calendar-hop", "invoice-filing", "workout-plan"} <= all_skills

    # Selective loading: mail task loads inbox-reply, NOT workout-plan or dreaming.
    picked = [s["name"] for s in select_skills(home, "Bitte antworte auf die Outlook Mail")]
    assert "inbox-reply" in picked
    assert "workout-plan" not in picked
    assert "dreaming" not in picked

    ctx = build_context(home, task="Rechnung von Hetzner prüfen")
    assert "invoice-filing" in ctx["skills"]
    assert "CONTEXT.md" in ctx["text"]


def test_t16_2_deterministic_triage_and_calculators():
    project_docs = {"Verein": "Satzung Mitgliedsbeitrag Vorstand Protokoll", "Studium": "Klausur Vorlesung Seminar"}
    rules = [{"kw": "vorstand@verein.de", "where": "from", "w": 45, "route": "project:Verein"}]

    urgent = route_message(
        {"from": "vorstand@verein.de", "subj": "Dringend: Mitgliedsbeitrag?", "body": "Frist ist morgen."},
        rules=rules,
        project_docs=project_docs,
    )
    assert urgent["bucket"] == "Priority" and urgent["score"] >= 70
    assert urgent["route"] == "project:Verein"

    spam = route_message({"from": "news@shop.de", "subj": "Sale", "body": "Click unsubscribe to opt out"})
    assert spam["bucket"] == "Noise" and spam["score"] < 0

    # Deterministic nutrition, training, finance calculators
    assert bmr_mifflin_st_jeor(weight_kg=80, height_cm=180, age=25, sex="male") == 1805.0
    assert tdee(weight_kg=80, height_cm=180, age=25, sex="male", activity="moderate") == 2797.8
    macros = macro_targets(calories=2800, weight_kg=80)
    assert macros["protein_g"] == 160 and macros["fat_g"] == 78 and macros["carbs_g"] > 300

    assert pace_min_per_km(50, 10) == "5:00"
    stats = weekly_training_stats([{"sport": "run", "dur": 50, "km": 10.0, "rpe": 7, "done": True}, {"sport": "gym", "dur": 60, "rpe": 8, "done": True}])
    assert stats["sessions"] == 2 and stats["total_min"] == 110 and stats["total_km"] == 10.0 and stats["avg_rpe"] == 7.5

    fin = finance_summary(
        [{"amt": 100.0, "cat": "software", "tax": True, "status": "open"}, {"amt": 50.0, "cat": "food", "tax": False, "status": "paid"}],
        subscriptions=[{"amt": 20.0}],
    )
    assert fin["total"] == 150.0 and fin["tax_deductible"] == 100.0 and fin["unpaid_total"] == 100.0 and fin["monthly_subscriptions"] == 20.0


@pytest.mark.asyncio
async def test_t16_3_workflow_runner_parks_approval_and_resumes_to_learn(tmp_path: Path):
    home = tmp_path / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    (home / "Data").mkdir(parents=True, exist_ok=True)
    store = Store(home / "Data" / "tandem.db")
    try:
        cards = Cards(home, store)
        mem = Memory(home, store)
        wf = WorkflowRunner(home, cards=cards, handlers={
            "score": lambda st, _: {"bucket": "Needs reply"},
            "context": lambda st, _: {"project": "Verein"},
            "draft": lambda st, _: {"draft": "Sehr geehrter Vorstand, anbei die Rückmeldung.", "to": "vorstand@verein.de"},
            "learn": lambda st, _: {"style": mem.record_style_diff("Verein", st["draft"], st.get("final_draft", st["draft"]))},
        })
        run = await wf.start("inbox-triage", {"subj": "Rückmeldung"})
        assert run.status == "waiting"
        assert run.parked_stage == "04-approve"
        assert run.stages_done == ["01-score", "02-context", "03-draft"]
        assert run.card_id is not None

        resumed = await wf.resume(run.id, approved=True, edits={"draft": "Hi zusammen, hier kurz mein Update!"})
        assert resumed.status == "done"
        assert resumed.stages_done == ["01-score", "02-context", "03-draft", "04-approve", "05-learn"]
        assert "Hi zusammen" in mem.style_hints("Verein")
    finally:
        store.close()


@pytest.mark.asyncio
async def test_t16_4_goals_and_heartbeat_quiet_vs_due(tmp_path: Path):
    goals = Goals(tmp_path)
    g = goals.create(title="Halbmarathon", outcome="Sub 1:40", next_step="Langer Lauf Sonntag", next_check="2026-12-20T08:00:00+00:00")
    assert len(goals.list()) == 1

    # Before next_check -> [quiet] without calling runner
    ran = []
    out_quiet = await run_goal_heartbeat(goals, lambda due: ran.append(due) or "updated", now=datetime(2026, 12, 15, 8, 0, tzinfo=timezone.utc))
    assert out_quiet == "[quiet]" and ran == []

    # At/after next_check -> runner executes and goal updates
    def advance(due):
        goals.update(due[0]["id"], current_state="15km absolviert", next_check="2026-12-27T08:00:00+00:00")
        return "Goal updated"

    out_due = await run_goal_heartbeat(goals, advance, now=datetime(2026, 12, 20, 9, 0, tzinfo=timezone.utc))
    assert out_due == "Goal updated"
    assert goals.list()[0]["current_state"] == "15km absolviert"


def test_t16_5_outcomes_migration_style_learning_and_conflict_diff(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        # 003_outcomes.sql applied automatically by Store migrations
        tables = {r[0] for r in store.db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
        assert "outcomes" in tables
        store.db.execute(
            "INSERT INTO outcomes (id, kind, ref_id, subject, result, recorded_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("out_1", "email", "t1", "Satzung", "replied", "2026-12-15T07:00:00Z", "{}"),
        )
        store.db.commit()
        assert store.db.execute("SELECT COUNT(*) FROM outcomes").fetchone()[0] == 1

        mem = Memory(tmp_path, store)
        diff = mem.propose_conflict_diff("Verein", "Beitrag 30 EUR", "Beitrag 36 EUR", "satzung.md")
        assert diff["status"] == "pending"
        approved = mem.resolve_conflict_diff(diff["id"], approve=True)
        assert approved["status"] == "approved"
        assert any("36 EUR" in hit["text"] for hit in mem.recall("36 EUR"))
    finally:
        store.close()


@pytest.mark.asyncio
async def test_t16_6_event_triggers_and_context_presence_middleware():
    triggers = EventTriggers()
    seen = []
    triggers.on("mail.new", lambda p: seen.append(p["id"]) or "triaged")
    res = await triggers.emit("mail.new", {"id": "m1"})
    assert res["workflow"] == "inbox-triage" and res["handled"] == 1 and seen == ["m1"]

    ctx = ContextMiddleware()
    ctx.update(active_view="inbox", selection="thread:t3")
    injected = ctx.inject("Entwirf eine Antwort")
    assert "view=inbox, selection=thread:t3" in injected

    pres = PresenceMiddleware("dnd")
    assert pres.allow_notification(urgent=True) is False
    assert pres.allow_proactive() is False
    pres.set_mode("focus")
    assert pres.allow_notification(urgent=False) is False
    assert pres.allow_notification(urgent=True) is True


def test_t16_7_tandem_cli_context_and_memory_offline(tmp_path: Path):
    home = tmp_path / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    (home / "_config" / "owner.md").write_text("# Owner\n\nName: Benedikt\n", encoding="utf-8")
    (home / "Projekte" / "Verein" / "_context").mkdir(parents=True)
    (home / "Projekte" / "Verein" / "_context" / "satzung.md").write_text("Beitrag 36 EUR", encoding="utf-8")

    code, out = run_cli(["context", "--project", "Verein", "--json"], home=home)
    assert code == 0
    payload = json.loads(out)
    assert payload["profile"]["name"] == "Benedikt"
    assert "Projekte/Verein/_context/satzung.md" in payload["projectFiles"]

    code2, out2 = run_cli(["memory", "note", "Vorstand tagt am Dienstag", "--source", "cli:claude"], home=home)
    assert code2 == 0 and json.loads(out2)["id"]

    code3, out3 = run_cli(["memory", "search", "Dienstag"], home=home)
    assert code3 == 0 and any("Dienstag" in r["text"] for r in json.loads(out3)["results"])


@pytest.mark.asyncio
async def test_t16_8_evals_suite_passes_all_scenarios():
    report = await run_all()
    assert report["total"] == 7
    assert report["failed"] == 0
    assert report["passed"] == 7
