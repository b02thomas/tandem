"""M41 T41.4: the 20 benchmark requests, replayed without a model."""

import pytest

from tandem_brain.evals.tool_calling import CASES, Case, run_case, stand_ins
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


def test_cases_name_real_tools_and_nothing_real_can_run(tmp_path):
    store = Store(":memory:")
    try:
        tools = stand_ins(tmp_path, store)
        names = {fn.__name__.replace(".", "_") for fn in tools} | {"ls", "glob", "grep", "read_file"}
        assert len(CASES) == 20
        for case in CASES:
            assert {*case.one_of, *case.never, *case.also, *(name for name, _ in case.recorded)} <= names, case.id
        assert {fn.__code__.co_qualname for fn in tools} == {"_stand_in.<locals>.call"}
    finally:
        store.close()
