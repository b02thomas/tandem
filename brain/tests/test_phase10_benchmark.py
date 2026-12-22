"""T41.4 over time: results are kept, a step back is caught, and real failures become cases."""

import json
from types import SimpleNamespace

import pytest

from tandem_brain.cli import run_cli
from tandem_brain.errors import CommandError
from tandem_brain.evals import benchmark
from tandem_brain.evals.tool_calling import CASES, Case, _RecordedModels, stand_ins
from tandem_brain.harness import Harness
from tandem_brain.store import Store
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates


@pytest.fixture
def home(tmp_path):
    home = tmp_path.resolve() / "Tandem"
    copy_missing_templates(TEMPLATE_ROOT, home)
    (home / "Data").mkdir(exist_ok=True)
    return home


def entry(at, model="a:b", **scores):
    return {"at": at, "model": model, "scores": scores}


def test_a_result_is_compared_with_the_best_of_the_same_model_not_the_last():
    earlier = [entry("1", one=True, two=True), entry("2", one=False, two=True), entry("3", model="other:x", one=True, two=True, three=True)]
    assert benchmark.compare(entry("4", one=False, two=True, new=False), earlier) == {"best": "1", "lost": ["one"], "gained": []}
    assert benchmark.compare(entry("4", one=True, two=True), earlier[1:2]) == {"best": "2", "lost": [], "gained": ["one"]}
    assert benchmark.compare(entry("4", model="new:y", one=False), earlier)["best"] is None


async def test_measure_rechecks_what_was_wrong_keeps_the_result_and_reports_a_step_back(home, monkeypatch):
    harness = SimpleNamespace(models=SimpleNamespace(list_models=None), _model_id=lambda agent: "a:b")

    async def models():
        return [{"id": "a:b"}, {"id": "claude:x", "harnessOnly": "claude-code"}]

    harness.models.list_models = models
    monkeypatch.setattr(benchmark, "CASES", tuple(Case(key, key, ("ls",), ()) for key in ("steady", "flaky", "broken")))
    answers = {"steady": [], "flaky": [False], "broken": []}  # what comes before "right"
    prompts = []

    async def run_all(cases, **options):
        prompts.append(options["prompt"])
        return [{"id": case.id, "right": not answers[case.id] or answers[case.id].pop(0), "called": ["ls"], "failed": [], "error": "", "answer": ""} for case in cases]

    monkeypatch.setattr(benchmark, "run_all", run_all)
    first = await benchmark.measure(home, harness)
    assert first["ok"] and first["scores"] == {"steady": True, "flaky": True, "broken": True} and len(prompts) == 3
    assert prompts[0].startswith("You are Tandem") and "harness:" not in prompts[0]

    answers["broken"] = [False] * 3
    second = await benchmark.measure(home, harness)
    assert (second["ok"], second["lost"], second["best"], second["why"]) == (False, ["broken"], first["at"], {"broken": "called ls"})
    assert "WORSE" in benchmark.report(second)
    assert [item["scores"]["broken"] for item in benchmark.history(home)] == [True, False]
    with pytest.raises(CommandError, match="claude:x"):
        await benchmark.measure(home, harness, "claude:x")

    async def unreachable(cases, **_options):
        return [{"id": case.id, "right": False, "called": [], "failed": [], "error": "usage limit reached", "answer": ""} for case in cases]

    monkeypatch.setattr(benchmark, "run_all", unreachable)
    with pytest.raises(CommandError, match="usage limit reached"):
        await benchmark.measure(home, harness)
    assert len(benchmark.history(home)) == 2, "a model that never answered was not measured"


async def test_failed_calls_of_real_chats_become_cases_once(home):
    chat = Case("chat", "Lösche den Termin am Freitag", (), (("calendar_delete", {}), ("tasks_list", {"status": "open"})))
    store = Store(home / "Data" / "tandem.db")
    try:
        async with Harness(home, models=_RecordedModels(chat), tools=stand_ins(home, store), default_model="test:recorded", store=store) as harness:
            run = await harness.start("main", chat.prompt)
            async for _event in run.events():
                pass
    finally:
        store.close()
    before = (home / "Data" / "agent-state.db").read_bytes()
    [key] = benchmark.learn(home)
    found = benchmark.open_cases(home)[key]
    assert "Lösche den Termin am Freitag" in found["prompt"] and found["failed"].startswith("calendar_delete:")
    assert benchmark.cases(home) == CASES, "an open case is not measured"

    benchmark.add(home, learned=key, tools=["calendar_read"], never=["tasks_complete"])
    assert [(case.id, case.one_of, case.never) for case in benchmark.cases(home)[len(CASES):]] == [(key, ("calendar_read",), ("tasks_complete",))]
    assert benchmark.learn(home) == [] and not benchmark.open_cases(home)
    assert (home / "Data" / "agent-state.db").read_bytes() == before


def test_the_command_adds_lists_and_refuses_unknown_tools(home):
    assert run_cli(["--home", str(home), "eval", "learn"], home=home) == (0, "No new failures.")
    code, text = run_cli(["--home", str(home), "eval", "add", "Zeig mir die News", "--tool", "workspace_list_updates", "--never", "screen_act"], home=home)
    assert code == 0 and text.startswith("own-")
    assert json.loads((home / "Data" / "evals" / "cases.json").read_text())[text]["one_of"] == ["workspace_list_updates"]
    code, text = run_cli(["--home", str(home), "eval", "add", "Zeig mir die News", "--tool", "spawn_agent"], home=home)
    assert code == 2 and "Unknown tools: spawn_agent" in text
    assert run_cli(["--home", str(home), "eval", "history"], home=home) == (0, "No results yet.")
