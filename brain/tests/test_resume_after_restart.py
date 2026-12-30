"""What becomes of a chat run when Tandem ends in the middle of it: go on where that is safe, ask where it is not.

The crash is a copy of the whole workspace, taken while the run hangs: just what a killed Tandem leaves on the disk.
"""

import asyncio
import json
import shutil

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from tandem_brain.chat import Chat
from tandem_brain.harness import Harness
from tandem_brain.harness.adapters.tool_guard import SAFE_AGAIN
from tandem_brain.store import Store
from tandem_brain.tools.mail import WRITE_TOOLS

AGENT = "---\nname: Main\nharness: deep\nmodel: test:model\ntools: [note_down, web_search]\n---\nTest agent.\n"
TASK = "Schreib Hering und Isomatte auf"


class Tandem:
    """One start of the brain on a folder: the real harness, chat and store with a scripted model. `hang` names the
    moment at which this Tandem gets stuck: the number of a model call, or a tool."""

    def __init__(self, root, hang=None):
        self.root, self.hang, self.stuck, self.seen = root, hang, asyncio.Event(), []
        self.store = Store(root / "tandem.db")
        tandem = self

        class Model(FakeMessagesListChatModel):
            def bind_tools(self, tools, **kwargs):
                return self

            async def _agenerate(self, messages, stop=None, run_manager=None, **kwargs):
                tandem.seen.append(messages)
                await tandem.at(len(tandem.seen))
                done = sum(isinstance(message, ToolMessage) for message in messages)
                steps = [("web_search", {"query": "Packliste"}), ("note_down", {"text": "Hering"}), ("note_down", {"text": "Isomatte"})]
                calls = [{"name": steps[done][0], "args": steps[done][1], "id": f"call{done}", "type": "tool_call"}] if done < len(steps) else []
                return ChatResult(generations=[ChatGeneration(message=AIMessage(content="" if calls else "Beides steht auf der Liste.", tool_calls=calls))])

        class Models:
            def chat_model(self, _model_id):
                return Model(responses=[AIMessage(content="")])

        async def note_down(text: str) -> str:
            """Write one line on the list."""
            with (root / "list.txt").open("a", encoding="utf-8") as file:
                file.write(text + "\n")
            await tandem.at(text)
            return "Noted."

        async def web_search(query: str) -> str:
            """Search the web."""
            await tandem.at("web_search")
            return "Hering, Isomatte"

        self.harness = Harness(root, models=Models(), tools=(note_down, web_search), store=self.store)
        self.chat = Chat(self.harness, self.store, lambda *_event: None)
        self.harness.on_event, self.harness.on_restored = self.chat.on_run_event, self.chat.follow

    async def at(self, moment):
        if moment == self.hang:
            self.stuck.set()
            await asyncio.Event().wait()

    async def __aenter__(self):
        await self.harness.open()
        return self

    async def __aexit__(self, *_error):
        for run in self.harness.runs.values():
            await run.cancel()
        await self.harness.close()
        self.store.close()

    async def finished(self, run_id):
        for _ in range(500):
            if self.row(run_id)["status"] not in ("running",):
                return self.row(run_id)["status"]
            await asyncio.sleep(0.01)
        raise AssertionError("the run did not end")

    def row(self, run_id):
        return self.store.read({"entity": "run", "id": run_id})[0]

    def said(self, thread):
        return [row["text"] for row in self.store.read({"entity": "message"}) if row.get("thread_id") == thread and row["who"] != "me"]

    def list(self):
        file = self.root / "list.txt"
        return file.read_text(encoding="utf-8").split() if file.exists() else []


@pytest.fixture
def crash(tmp_path):
    root = tmp_path / "before"
    for folder in ("Agents/main", "Harnesses/deep", "Data"):
        (root / folder).mkdir(parents=True)
    (root / "Agents" / "main" / "AGENT.md").write_text(AGENT, encoding="utf-8")
    (root / "Harnesses" / "deep" / "HARNESS.toml").write_text('name = "Deep"\nadapter = "deepagents"\n', encoding="utf-8")

    async def at(hang, root=root, start=None):
        """Run until `hang`, and return the folder a killed Tandem leaves, with the run and its conversation."""
        async with Tandem(root, hang) as tandem:
            if start is None:
                thread = tandem.chat.thread_create({"agent": "main", "switch": True})["activeThreadId"]
                start = {"thread": thread, "run": (await tandem.chat.send({"agent": "main", "text": TASK, "threadId": thread}))["runId"]}
            else:
                await tandem.harness.recover_interrupted(tandem.store)
            await asyncio.wait_for(tandem.stuck.wait(), 10)
            left = root.with_name(root.name + "+")
            shutil.copytree(root, left)
        return left, start

    return at


@pytest.mark.parametrize("hang", [1, 3, "web_search"])
async def test_a_run_goes_on_where_it_stopped(crash, hang):
    left, start = await crash(hang)
    async with Tandem(left) as tandem:
        assert await tandem.harness.recover_interrupted(tandem.store) == [{"runId": start["run"], "outcome": "resumed"}]
        assert await tandem.finished(start["run"]) == "done"
        assert tandem.list() == ["Hering", "Isomatte"], "every step once"
        assert tandem.said(start["thread"]) == ["Beides steht auf der Liste."]
        asked = [message for message in tandem.seen[-1] if message.type == "human"]
        assert len(asked) == 1, "the task is not asked a second time"


async def test_a_step_that_may_have_happened_is_asked_about_and_not_repeated(crash):
    left, start = await crash("Hering")
    async with Tandem(left) as tandem:
        [recovered] = await tandem.harness.recover_interrupted(tandem.store)
        assert recovered["outcome"] == "blocked" and tandem.row(start["run"])["status"] == "blocked"
        assert tandem.seen == [] and tandem.list() == ["Hering"]
        [question] = tandem.said(start["thread"])
        assert TASK in question and question.endswith("?")
        answer = await tandem.chat.send({"agent": "main", "text": "Ja, mach weiter", "threadId": start["thread"]})
        assert await tandem.finished(answer["runId"]) == "done"
        assert await tandem.harness.recover_interrupted(tandem.store) == [], "it is settled"


def test_nothing_that_leaves_a_trace_is_repeated_without_asking():
    assert SAFE_AGAIN.isdisjoint(WRITE_TOOLS | {"mail_draft", "calendar_create", "calendar_delete", "write_file", "edit_file", "execute", "task"})


async def test_the_question_comes_in_the_language_of_the_window(crash):
    left, start = await crash("Hering")
    async with Tandem(left) as tandem:
        tandem.store.settings_set({"ui.lang": "de"})
        await tandem.harness.recover_interrupted(tandem.store)
        assert tandem.said(start["thread"])[0].startswith("Tandem wurde beendet")


async def test_a_run_that_ends_tandem_again_and_again_is_not_started_for_ever(crash):
    left, start = await crash(3)
    left, _ = await crash(1, left, start)
    async with Tandem(left) as tandem:
        [recovered] = await tandem.harness.recover_interrupted(tandem.store)
        assert recovered["outcome"] == "blocked" and len(tandem.said(start["thread"])) == 1


async def test_a_run_started_since_is_none_of_its_business(crash):
    left, start = await crash("Hering")
    async with Tandem(left, 1) as tandem:
        thread = tandem.chat.thread_create({"agent": "main", "switch": True})["activeThreadId"]
        run = await tandem.chat.send({"agent": "main", "text": "Hallo", "threadId": thread})
        await asyncio.wait_for(tandem.stuck.wait(), 10)
        working = tandem.harness.runs[run["runId"]]
        assert [item["runId"] for item in await tandem.harness.recover_interrupted(tandem.store)] == [start["run"]]
        assert tandem.harness.runs[run["runId"]] is working and working.state == tandem.row(run["runId"])["status"] == "running"


async def test_a_conversation_that_went_on_is_not_taken_back(crash):
    """The owner wrote again before Tandem had tidied up: the old run must not continue inside the new one."""
    left, start = await crash(3)
    async with Tandem(left) as tandem:
        await tandem.finished((await tandem.chat.send({"agent": "main", "text": "Lass gut sein", "threadId": start["thread"]}))["runId"])
        calls = len(tandem.seen)
        [recovered] = await tandem.harness.recover_interrupted(tandem.store)
        assert recovered["outcome"] == "blocked" and len(tandem.seen) == calls


async def test_a_message_sent_a_moment_before_keeps_the_conversation_to_itself(crash):
    """The new run has not saved anything yet, so the conversation on the disk still ends with the old one."""
    left, start = await crash(3)
    async with Tandem(left) as tandem:
        answer = await tandem.chat.send({"agent": "main", "text": "Lass gut sein", "threadId": start["thread"]})
        [recovered] = await tandem.harness.recover_interrupted(tandem.store)
        assert recovered == {"runId": start["run"], "outcome": "blocked", "reason": recovered.get("reason")}
        assert await tandem.finished(answer["runId"]) == "done"


async def test_a_run_outside_a_conversation_ends_as_before(crash):
    """An automation's log already says that it was interrupted, and it may have been started again."""
    left, start = await crash(3)
    [descriptor] = left.glob("Agents/main/runs/*/run.json")
    saved = json.loads(descriptor.read_text(encoding="utf-8"))
    descriptor.write_text(json.dumps({**saved, "overrides": {}}), encoding="utf-8")
    async with Tandem(left) as tandem:
        [recovered] = await tandem.harness.recover_interrupted(tandem.store)
        assert recovered["outcome"] == "blocked" and tandem.said(start["thread"]) == [] and tandem.seen == []


async def test_an_answer_to_a_card_from_before_the_restart_reaches_the_conversation(crash, tmp_path):
    root = tmp_path / "before"
    (root / "config").mkdir()
    (root / "config" / "approvals.md").write_text("- `note_down`\n", encoding="utf-8")
    async with Tandem(root) as tandem:
        thread = tandem.chat.thread_create({"agent": "main", "switch": True})["activeThreadId"]
        run_id = (await tandem.chat.send({"agent": "main", "text": TASK, "threadId": thread}))["runId"]
        assert await tandem.finished(run_id) == "waiting"
        left = tmp_path / "after"
        shutil.copytree(root, left)
    async with Tandem(left) as tandem:
        assert await tandem.harness.recover_interrupted(tandem.store) == []
        for _ in range(2):
            run = await tandem.harness.restore(run_id) if run_id not in tandem.harness.runs else tandem.harness.runs[run_id]
            await run.answer(run.ask["askId"], "yes")
            await run._task
        assert tandem.said(thread) == ["Beides steht auf der Liste."] and tandem.list() == ["Hering", "Isomatte"]
