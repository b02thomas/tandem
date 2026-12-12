"""The claude-code harness adapter (CONTRACTS §5, §7): how it starts Claude Code headless, with a fake `claude` that
reports what it was given as stream-json events."""

import json
import os
import stat
import sys

import pytest

from tandem_brain.harness.adapters import claude_code

FAKE = """#!{python}
import json, os, stat, sys
args = sys.argv[1:]
cfg_path = args[args.index("--mcp-config") + 1]
cfg = json.load(open(cfg_path))
seen = {{"args": args, "stdin": sys.stdin.read(), "cfg": cfg, "cfg_mode": oct(stat.S_IMODE(os.stat(cfg_path).st_mode)),
        "env": {{k: v for k, v in os.environ.items() if k.startswith(("TANDEM_", "CLAUDE_CONFIG_DIR", "DISABLE_AUTOUPDATER"))}}}}
print(json.dumps({{"type": "system", "subtype": "init", "seen": seen, "pid": os.getpid()}}), flush=True)
if os.environ.get("FAKE_HANG"):
    import time; time.sleep(60)
print("not json, ignored", flush=True)
print(json.dumps({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "name": "mcp__tandem__echo", "input": {{"text": "hi"}}}}]}}}}), flush=True)
if os.environ.get("FAKE_FAIL"):
    print("boom: not signed in", file=sys.stderr)
    sys.exit(3)
print(json.dumps({{"type": "result", "subtype": "success", "result": "It returned hi", "is_error": False}}), flush=True)
"""

PROBE_ENV = {"CLAUDE_CONFIG_DIR": "/app/claude-code/config", "DISABLE_AUTOUPDATER": "1"}


@pytest.fixture
def fake_claude(tmp_path):
    path = tmp_path / "claude"
    path.write_text(FAKE.format(python=sys.executable))
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return {"name": "claude-code", "installed": True, "path": str(path), "signedIn": True, "env": PROBE_ENV}


async def collect(probe, **kw):
    return [e async for e in claude_code.run(probe, prompt="Call echo with 'hi'", mcp_url="http://127.0.0.1:4100/mcp", run_token="rt-" + "1" * 61, tools=["echo"], **kw)]


async def test_it_runs_headless_with_only_tandems_tools(fake_claude):
    base = {"PATH": os.environ["PATH"], "HOME": "/home/x", "TANDEM_TOKEN": "launch", "TANDEM_BRAIN_PORT": "1", "TANDEM_HOME": "/h"}
    events = await collect(fake_claude, base_env=base)
    assert [e["type"] for e in events] == ["system", "assistant", "result"], "JSON lines only, in order"
    seen = events[0]["seen"]
    args = seen["args"]
    assert args[0] == "-p" and seen["stdin"] == "Call echo with 'hi'", "the prompt goes on stdin, never in argv"
    assert "Call echo with 'hi'" not in args
    assert args[args.index("--output-format") + 1] == "stream-json" and "--verbose" in args
    assert "--strict-mcp-config" in args, "no MCP servers from the user's own config"
    assert args[args.index("--tools") + 1] == "", "no built-in tools (no shell, no files): only Tandem's"
    assert args[args.index("--allowedTools") + 1] == "mcp__tandem__echo"
    assert args[args.index("--permission-mode") + 1] == "dontAsk", "nothing outside the allowed list runs"
    assert seen["cfg"] == {"mcpServers": {"tandem": {"type": "http", "url": "http://127.0.0.1:4100/mcp", "headers": {"Authorization": "Bearer rt-" + "1" * 61}}}}
    assert seen["cfg_mode"] == "0o600", "the run token sits in a file only the user can read, not in argv"
    assert not any("rt-1111" in a for a in args)
    # The app's sign-in for Claude Code; none of the app's own secrets.
    assert seen["env"] == PROBE_ENV
    assert events[-1]["result"] == "It returned hi"


async def test_the_config_file_is_gone_after_the_run(fake_claude, tmp_path):
    events = await collect(fake_claude, base_env={"PATH": os.environ["PATH"]})
    path = events[0]["seen"]["args"][events[0]["seen"]["args"].index("--mcp-config") + 1]
    assert not os.path.exists(path)


async def test_a_failed_run_raises_with_its_stderr(fake_claude):
    with pytest.raises(claude_code.HarnessError, match="exit 3.*not signed in"):
        await collect(fake_claude, base_env={"PATH": os.environ["PATH"], "FAKE_FAIL": "1"})


async def test_it_refuses_a_harness_that_is_not_installed(fake_claude):
    with pytest.raises(claude_code.HarnessError, match="not installed"):
        await collect({**fake_claude, "installed": False, "path": None})


async def test_stopping_early_ends_claude_code(fake_claude):
    run = claude_code.run(fake_claude, prompt="x", mcp_url="http://x/mcp", run_token="t", tools=["echo"], base_env={"PATH": os.environ["PATH"], "FAKE_HANG": "1"})
    first = await run.__anext__()
    await run.aclose()
    with pytest.raises(ProcessLookupError):
        os.kill(first["pid"], 0)


async def test_a_prompt_that_looks_like_an_option_stays_a_prompt(fake_claude):
    # In argv, "--version" or "- a bullet" would be read as Claude Code's own options.
    for prompt in ("--version", "- summarise my inbox", "--mcp-config {}"):
        events = [e async for e in claude_code.run(fake_claude, prompt=prompt, mcp_url="http://x/mcp", run_token="t", tools=["echo"], base_env={"PATH": os.environ["PATH"]})]
        seen = events[0]["seen"]
        assert seen["stdin"] == prompt and prompt not in seen["args"]
        assert seen["args"].count("--mcp-config") == 1


def test_tool_names_are_claude_codes_mcp_names():
    assert claude_code.allowed_tools(["echo", "cards_prepare"]) == ["mcp__tandem__echo", "mcp__tandem__cards_prepare"]
    # The model APIs take tool names of letters, digits, _ and - only: a dotted one would never match the allow-list.
    with pytest.raises(ValueError):
        claude_code.allowed_tools(["cards.prepare"])
    assert json.dumps(claude_code.mcp_config("http://x/mcp", "t"))  # plain JSON
