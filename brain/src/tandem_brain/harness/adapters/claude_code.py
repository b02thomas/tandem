"""The claude-code harness (CONTRACTS §5, §7): Claude by subscription runs inside Claude Code, headless, and reaches
Tandem's tools over the brain's /mcp with a run token. Where the binary is and which environment makes it use the
app's own sign-in come from senses (`GET /harness/probe?name=claude-code`)."""

import asyncio
import json
import os
import re
import tempfile
from collections.abc import AsyncIterator, Iterable, Mapping
from typing import Any

from tandem_brain.harness import LIVE
from tandem_brain.harness.fs_tools import run_tool_names

SERVER = "tandem"
LINE_LIMIT = 16 * 1024 * 1024  # one stream-json line can carry a whole tool result
# The model APIs accept tool names of letters, digits, _ and - only; a name outside that would never match.
TOOL_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")


class HarnessError(Exception):
    pass


def allowed_tools(tools: Iterable[str]) -> list[str]:
    """Claude Code's names for our MCP tools."""
    names = list(tools)
    bad = [t for t in names if not TOOL_NAME.fullmatch(t)]
    if bad:
        raise ValueError(f"tool names the model APIs would refuse: {bad}")
    return [f"mcp__{SERVER}__{t}" for t in names]


def mcp_config(mcp_url: str, run_token: str) -> dict[str, Any]:
    return {"mcpServers": {SERVER: {"type": "http", "url": mcp_url, "headers": {"Authorization": f"Bearer {run_token}"}}}}


def child_env(base: Mapping[str, str], probe_env: Mapping[str, str]) -> dict[str, str]:
    """The app's own variables (the launch token, ports, home) stay out: Claude Code can run shell commands in other
    setups, and nothing it starts may reach senses or the brain behind the run token's back."""
    return {**{k: v for k, v in base.items() if not k.startswith("TANDEM_")}, **probe_env}


def command(path: str, config_file: str, tools: Iterable[str], model: str | None, scope: Any = None) -> list[str]:
    """The prompt is not in here: it goes on stdin, where nothing in it can be read as one of Claude Code's options.
    With the agent's `scope` (§18) the allowlist gets the scoped file tools and loses network and terminal tools the
    scope does not grant."""
    if scope is not None:
        tools = run_tool_names(tools, scope, network=scope.network, terminal=scope.terminal)
    return [
        path, "-p",
        "--output-format", "stream-json", "--verbose",
        "--mcp-config", config_file, "--strict-mcp-config",
        "--tools", "",  # no built-in tools: no shell, no files, only Tandem's
        "--allowedTools", *allowed_tools(tools),
        "--permission-mode", "dontAsk",
        "--no-session-persistence",
        *(["--model", model] if model else []),
    ]


async def run(
    probe: Mapping[str, Any], *, prompt: str, mcp_url: str, run_token: str, tools: Iterable[str],
    model: str | None = None, cwd: str | None = None, base_env: Mapping[str, str] | None = None, scope: Any = None,
) -> AsyncIterator[dict[str, Any]]:
    """Runs one headless turn and yields Claude Code's stream-json events. Raises HarnessError if it can't start or
    exits with an error."""
    if not probe.get("installed") or not probe.get("path"):
        raise HarnessError("Claude Code is not installed")
    # The run token goes in a file only this user can read, not on the command line where `ps` shows it.
    fd, config_file = tempfile.mkstemp(prefix="tandem-mcp-", suffix=".json")
    LIVE.add_file(config_file)
    proc = None
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(mcp_config(mcp_url, run_token), f)
        proc = await asyncio.create_subprocess_exec(
            *command(probe["path"], config_file, tools, model, scope),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=child_env(os.environ if base_env is None else base_env, probe.get("env") or {}), cwd=cwd, limit=LINE_LIMIT,
        )
        LIVE.add_child(proc.pid)
        proc.stdin.write(prompt.encode())
        await proc.stdin.drain()
        proc.stdin.close()
        stderr = asyncio.create_task(proc.stderr.read())
        async for raw in proc.stdout:
            try:
                event = json.loads(raw)
            except ValueError:
                continue
            if isinstance(event, dict):
                yield event
        code = await proc.wait()
        err = (await stderr).decode(errors="replace").strip()
        if code != 0:
            raise HarnessError(f"Claude Code failed (exit {code}): {err[-500:]}")
    finally:
        # A run that is stopped early (cancelled, or the caller stops reading) takes Claude Code with it.
        if proc is not None:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
            LIVE.drop_child(proc.pid)
        os.unlink(config_file)
        LIVE.drop_file(config_file)
