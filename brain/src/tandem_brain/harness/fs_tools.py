"""Scoped file tools for the CLI harnesses (Phase 3 §18, T19.3).

Claude Code, Codex and Gemini CLI run with their own file and shell tools switched off (`--tools ""` and the like) and
reach Tandem only over the brain's /mcp. These three tools are how such an agent reads and writes its folders: every
path goes through the `Scope` its run token was minted with, the same rule deepagents' backend follows, so
`sources/` and `_raw/` stay read-only in every spelling and nothing outside the scope is reached."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

from tandem_brain.errors import CommandError
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

FS_TOOLS = ("fs_list", "fs_read", "fs_write")
# Tools that reach the network or a shell, by name. Tandem's own registry has none today; the names guard what a
# workspace or a later milestone adds, so `network: false` / `terminal: false` (A2) holds for them too.
NETWORK_TOOLS = frozenset({"fetch", "web_fetch", "web_search", "http_request", "browser"})
TERMINAL_TOOLS = frozenset({"run_command", "shell", "bash", "terminal"})
READ_LIMIT = 256 * 1024


def run_tool_names(names: Iterable[str], scope: Any, *, network: bool = False, terminal: bool = False) -> tuple[str, ...]:
    """The tool names a run gets under its scope: the file tools when `scope` (a CLI run's) reaches any folder, no
    network tool unless `network`, no terminal tool unless `terminal`."""
    result = {name for name in names if name not in FS_TOOLS}
    if not network:
        result -= NETWORK_TOOLS
    if not terminal:
        result -= TERMINAL_TOOLS
    if scope is not None and (scope.read_roots or scope.write_roots):
        result.update(FS_TOOLS)
    return tuple(sorted(result))


def _refusal(error: CommandError) -> ToolError:
    """A refusal the agent reads as the tool's answer (MCP hides other exceptions behind a generic message)."""
    return ToolError(f"{error.code}: {error}")


def create_tools(run_tokens: RunTokens) -> tuple[Callable[..., Any], ...]:
    def scope() -> Any:
        found = run_tokens.scope_for(CURRENT_TOKEN.get())
        if found is None:
            raise _refusal(CommandError("scope_denied", "This run has no folder access"))
        return found

    def target(scoped: Any, path: str) -> Path:
        requested = Path(path).expanduser()
        if requested.is_absolute() or scoped.base is None:
            return requested
        return scoped.base / requested

    async def fs_list(path: str = ".") -> str:
        """List a folder of this agent's project. Relative paths start at the project folder."""
        scoped = scope()
        try:
            return json.dumps(scoped.list(target(scoped, path)), ensure_ascii=False)
        except CommandError as error:
            raise _refusal(error) from None

    async def fs_read(path: str) -> str:
        """Read a text file of this agent's project. Relative paths start at the project folder."""
        scoped = scope()
        try:
            text = scoped.read(target(scoped, path))
        except CommandError as error:
            raise _refusal(error) from None
        return text if len(text) <= READ_LIMIT else text[:READ_LIMIT] + "\n[truncated]"

    async def fs_write(path: str, content: str) -> str:
        """Write a text file where this agent may write (by default its project's research/). sources/ is read-only."""
        scoped = scope()
        try:
            written = scoped.write(target(scoped, path), content)
        except CommandError as error:
            raise _refusal(error) from None
        return f"Wrote {written}"

    return fs_list, fs_read, fs_write
