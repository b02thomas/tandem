"""Nothing is deleted, sent or paid without the owner's yes, in the chat, in a call and for CLI agents (CONTRACTS §6)."""

import asyncio
import re
from types import SimpleNamespace

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage

from tandem_brain.config import Config
from tandem_brain.consent import describe_consent, needs_yes
from tandem_brain.errors import CommandError
from tandem_brain.events import Hub
from tandem_brain.harness import approval_tools
from tandem_brain.main import compose_modules
from tandem_brain.server.mcp import create_mcp
from tandem_brain.store import Store
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates

TAKES_AWAY = re.compile(r"delete|remove|trash|discard|purge|erase|clear|drop|send|reply|forward|pay|invite", re.I)
HARMLESS = {"agent.cancel": "stops a run, everything it made stays", "orca.agent_send": "a message to another agent on this Mac"}


class Model(FakeMessagesListChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


@pytest.fixture
def brain(tmp_path):
    """The composed brain with a scripted model: `say(tool, args)` makes it call that tool once."""
    copy_missing_templates(TEMPLATE_ROOT, tmp_path)
    (tmp_path / "Data").mkdir(exist_ok=True)
    store = Store(tmp_path / "Data" / "tandem.db")

    async def call(_method, _path, _body):
        return {}

    senses = SimpleNamespace(call=call)  # with it the mail tools are there
    modules = compose_modules(Config(token="ab" * 32, home=tmp_path, brain_port=4120, senses_port=0), store, Hub(), senses=senses)
    modules.harness.default_model = lambda _agent: {"model": "test:model", "harness": "deepagents"}

    async def say(tool, args):
        answers = [AIMessage(content="", tool_calls=[{"name": tool, "args": args, "id": "c1", "type": "tool_call"}]), AIMessage(content="Fertig.")]
        modules.harness.models = SimpleNamespace(chat_model=lambda _id: Model(responses=answers))
        run = await modules.harness.start("main", "Los")
        await run._task
        return run

    file = tmp_path / "satzung.md"
    file.write_text("§ 1", encoding="utf-8")
    yield SimpleNamespace(home=tmp_path, store=store, modules=modules, say=say, file=file)
    store.close()


def test_every_tool_that_deletes_sends_or_pays_asks(brain):
    listed = approval_tools(brain.home)
    tools = {fn.__name__ for fn in brain.modules.tools}
    open_ = {name for name in tools if TAKES_AWAY.search(name) and name not in listed | HARMLESS.keys() and not needs_yes(name, {})}
    assert open_ == set()
    assert {"fs_delete", "mail_send", "mail_trash", "calendar.delete"} <= tools, "the search still finds the tools it is about"


@pytest.mark.parametrize("command", ["rm satzung.md", "ls && rm -r Ordner", "find . -name '*.md' -delete", "git push", "python3 aufraeumen.py", "echo $(rm x)", "mv a b", "fd md -x rm", "fd md --exec-batch rm", "rg --pre rm x", "cat <(rm x)", "sort -uo a.md b", "git diff --output=a.md", "gh repo delete x"])
def test_a_command_that_may_change_something_asks(command):
    assert needs_yes("shell.run", {"command": command}) and needs_yes("shell_run", {"command": command})


@pytest.mark.parametrize("command", ["ls -la", "cat satzung.md | wc -l", "git status", "git show HEAD", "rg Hering .", "fd -e md", "sort -u a.md", "git diff --stat", "gh pr list"])
def test_a_command_that_only_reads_does_not(command):
    assert not needs_yes("shell.run", {"command": command})


@pytest.mark.parametrize("yes", [True, False])
@pytest.mark.parametrize("tool", ["shell_run", "delete"])
async def test_the_chat_asks_first(brain, tool, yes):
    args = {"command": f"rm '{brain.file}'"} if tool == "shell_run" else {"file_path": "/files/satzung.md"}
    async with brain.modules.harness:
        run = await brain.say(tool, args)
        assert run.state == "waiting" and brain.file.exists()
        [card] = brain.modules.cards.list({"run": run.id})
        assert "satzung.md" in card["title"] + card["goal"]
        await run.answer(run.ask["askId"], "yes" if yes else "no")
        await run._task
        assert run.state == "done"
    if tool == "shell_run":
        assert brain.file.exists() is not yes


async def test_the_chat_reads_without_asking(brain):
    async with brain.modules.harness:
        run = await brain.say("shell_run", {"command": "ls"})
        assert run.state == "done" and brain.modules.cards.list({"run": run.id}) == []


@pytest.mark.parametrize("tool, args", [("fs_delete", {"path": "satzung.md"}), ("shell.run", {"command": "rm satzung.md"})])
async def test_a_cli_agent_asks_first(brain, tool, args):
    from mcp.shared.exceptions import MCPError

    token = brain.modules.run_tokens.mint([tool], run_id="run_1", agent_id="main")
    asked, ran = [], []

    async def gate(_run, _agent, name, given):
        asked.append((name, given))
        return {"approved": len(asked) > 1}

    async def call(server):
        async def go(ctx):
            ran.append(ctx.params["name"])
            return {}

        ctx = SimpleNamespace(request_id=1, method="tools/call", params={"name": tool, "arguments": dict(args)}, request=SimpleNamespace(headers={"authorization": f"Bearer {token}"}))
        return await server.middleware[-1](ctx, go)

    server = create_mcp(brain.modules.run_tokens, brain.modules.tools, approval_gate=gate)
    with pytest.raises(MCPError):
        await call(server)
    assert asked == [(tool, args)] and ran == []
    await call(server)
    assert ran == [tool]
    with pytest.raises(MCPError, match="approval_required"):
        await call(create_mcp(brain.modules.run_tokens, brain.modules.tools))


async def test_a_call_asks_first(brain):
    voice = brain.modules.voice
    ran = []

    async def shell_run(command: str) -> str:
        ran.append(command)
        return "ok"

    voice._offered["shell_run"], voice._tools["shell.run"] = "shell.run", shell_run
    answer = await voice.execute_tool("shell_run", {"command": "rm satzung.md"})
    assert answer["waitingApproval"] and ran == []
    assert (await voice.execute_tool("shell_run", {"command": "ls"}))["ok"] and ran == ["ls"]
    for task in list(voice._asked):
        task.cancel()
    await asyncio.gather(*voice._asked, return_exceptions=True)


def test_the_card_says_what_happens_in_the_language_of_the_window():
    card = describe_consent("shell.run", {"command": "rm -r Alt"}, "de")
    assert card["title"] == "Befehl ausführen: rm -r Alt" and "löscht" in card["why"]
    assert describe_consent("fs_delete", {"path": "Verein/satzung.md"}, "en")["title"] == "Delete satzung.md"
    assert describe_consent("mail_send", {}, "de") is None


def test_nobody_is_asked_about_a_command_that_is_never_allowed():
    with pytest.raises(CommandError, match="blocked"):
        describe_consent("shell.run", {"command": "rm -rf ~"}, "de")
