"""Scoped file tools for the CLI harnesses (Phase 3 §18, T19.3).

Claude Code, Codex and Gemini CLI run with their own file and shell tools switched off (`--tools ""` and the like) and
reach Tandem only over the brain's /mcp. These three tools are how such an agent reads and writes its folders: every
path goes through the `Scope` its run token was minted with, the same rule deepagents' backend follows, so
`sources/` and `_raw/` stay read-only in every spelling and nothing outside the scope is reached."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

from mcp.server.mcpserver.exceptions import ToolError

from tandem_brain.errors import CommandError
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

FS_TOOLS = ("fs_list", "fs_read", "fs_write")
# What a tool reaches (A2): `local` stays on this Mac inside Tandem's own data, `network` leaves it (mail, connected
# apps, a browser), `terminal` drives other apps or a shell. Every tool source declares it with `reach()`; a tool
# without a declaration is never given to a confined agent.
REACH = ("local", "network", "terminal")
READ_LIMIT = 256 * 1024


def reach(kind: str, tools: Iterable[Any]) -> tuple[Any, ...]:
    """Marks every tool of one source with what it reaches; returns them for the tool tuple."""
    if kind not in REACH:
        raise ValueError(f"reach must be one of {REACH}")
    tools = tuple(tools)
    for tool in tools:
        setattr(tool, "tandem_reach", kind)
    return tools


def run_tool_names(tools: Mapping[str, Any], scope: Any, *, network: bool = False, terminal: bool = False,
                   confined: bool = True) -> tuple[str, ...]:
    """The tool names a run gets under its scope. A confined agent (every agent but main, A2) gets `local` tools,
    `network` ones only with `network`, `terminal` ones only with `terminal`, undeclared ones never. Plus the file
    tools when `scope` (a CLI run's) reaches any folder."""
    granted = {"local": True, "network": network, "terminal": terminal}
    result = {name for name, tool in tools.items()
              if name not in FS_TOOLS and (not confined or granted.get(getattr(tool, "tandem_reach", None), False))}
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
