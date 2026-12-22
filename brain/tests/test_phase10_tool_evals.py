"""M41 T41.4: the benchmark requests, replayed without a model."""

import pytest

from tandem_brain.evals.tool_calling import CASES, Case, run_case, stand_ins, tool_names
from tandem_brain.store import Store


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.id)
async def test_every_recorded_call_reaches_its_tool(case):
    result = await run_case(case)
    assert result["failed"] == [] and result["right"], result


async def test_a_wrong_or_failed_choice_does_not_count():
    wrong = Case("wrong", "Open google", ("stage_open",), (("screen_act", {"action": "click", "target_label": "Google"}),), never=("screen_act",))
    assert not (await run_case(wrong))["right"]
    failing = Case("failing", "Termin löschen", ("calendar_delete",), (("calendar_delete", {}),))
    result = await run_case(failing)
    assert result["failed"] and not result["right"]
    other = Case("other", "Codex-Agent anlegen", ("agent_spawn",), (("agent_spawn", {"name": "Scout", "role": "Code", "harness_id": "gemini-cli"}),), args={"harness_id": "codex"})
    assert not (await run_case(other))["right"], "the right tool with the wrong choice in it"


def test_cases_name_real_tools_and_nothing_real_can_run(tmp_path):
    store = Store(":memory:")
    try:
        tools = stand_ins(tmp_path, store)
        names = tool_names()
        assert len({case.id for case in CASES}) == len(CASES) >= 20
        for case in CASES:
            assert {*case.one_of, *case.never, *case.also, *(name for name, _ in case.recorded)} <= names, case.id
        assert {fn.__code__.co_qualname for fn in tools} == {"_stand_in.<locals>.call"}
    finally:
        store.close()
