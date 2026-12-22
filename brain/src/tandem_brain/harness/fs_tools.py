"""Scoped file tools for the CLI harnesses and Brain agents (Phase 3 §18 + Phase 6 M26 T26.1).

Claude Code, Codex and Gemini CLI run with their own file and shell tools switched off and reach Tandem only over
the brain's /mcp. Every path goes through the `Scope` its run token was minted with, so `sources/` and `_raw/`
stay read-only in every spelling and nothing outside the scope is reached."""

from __future__ import annotations

import fnmatch
import json
import re
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

FS_TOOLS = ("fs_delete", "fs_edit", "fs_glob", "fs_list", "fs_read", "fs_search", "fs_write")
# What a tool reaches (A2): `local` stays on this Mac inside Tandem's own data, `network` leaves it (mail, connected
# apps, a browser), `terminal` drives other apps or a shell. Every tool source declares it with `reach()`; a tool
# without a declaration is never given to a confined agent.
REACH = ("local", "network", "terminal")
READ_LIMIT = 256 * 1024
_SKIP_DIRS = frozenset({".git", "node_modules", ".venv", "__pycache__", "target", ".pytest_cache"})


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


def _refusal(error: CommandError) -> Exception:
    """A refusal the agent reads as the tool's answer (MCP hides other exceptions behind a generic message)."""
    from mcp.server.mcpserver.exceptions import ToolError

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

    async def fs_glob(pattern: str, path: str = ".", limit: int = 100) -> str:
        """Find files matching a glob pattern (e.g. '*.md', '**/*.py') inside this agent's readable scope."""
        scoped = scope()
        try:
            root = scoped._resolve(target(scoped, path), scoped.read_roots + scoped.write_roots)
        except CommandError as error:
            raise _refusal(error) from None
        if not root.is_dir():
            raise _refusal(CommandError("bad_args", f"Not a directory: {path}"))
        cap = max(1, min(200, int(limit or 100)))
        matches: list[str] = []
        for candidate in sorted(root.rglob("*")):
            if len(matches) >= cap:
                break
            rel_parts = candidate.relative_to(root).parts
            if any(part in _SKIP_DIRS for part in rel_parts):
                continue
            rel = "/".join(rel_parts)
            if fnmatch.fnmatch(rel, pattern) or fnmatch.fnmatch(candidate.name, pattern):
                try:
                    scoped._resolve(candidate, scoped.read_roots + scoped.write_roots)
                except CommandError:
                    continue
                matches.append(rel)
        return json.dumps({"root": str(root), "count": len(matches), "matches": matches}, ensure_ascii=False)

    async def fs_search(query: str, path: str = ".", regex: bool = False, max_results: int = 50) -> str:
        """Search text files inside this agent's readable scope for a string or regex, returning file paths and line numbers."""
        scoped = scope()
        if not query:
            raise _refusal(CommandError("bad_args", "query is required"))
        try:
            root = scoped._resolve(target(scoped, path), scoped.read_roots + scoped.write_roots)
        except CommandError as error:
            raise _refusal(error) from None
        try:
            matcher = re.compile(query, re.IGNORECASE) if regex else None
        except re.error as exc:
            raise _refusal(CommandError("bad_args", f"Invalid regex: {exc}")) from None
        cap = max(1, min(200, int(max_results or 50)))
        hits: list[dict[str, Any]] = []
        needle = query.casefold()
        candidates = [root] if root.is_file() else sorted(root.rglob("*"))
        for file in candidates:
            if len(hits) >= cap:
                break
            if not file.is_file():
                continue
            rel = file.name if root.is_file() else "/".join(file.relative_to(root).parts)
            if not root.is_file() and any(part in _SKIP_DIRS for part in file.relative_to(root).parts):
                continue
            try:
                scoped._resolve(file, scoped.read_roots + scoped.write_roots)
                if file.stat().st_size > 1_000_000:
                    continue
                text = file.read_text(encoding="utf-8")
            except (CommandError, OSError, UnicodeError):
                continue
            for lineno, line in enumerate(text.splitlines(), 1):
                matched = bool(matcher.search(line)) if matcher else (needle in line.casefold())
                if matched:
                    hits.append({"file": rel, "line": lineno, "text": line[:240]})
                    if len(hits) >= cap:
                        break
        return json.dumps({"query": query, "count": len(hits), "matches": hits}, ensure_ascii=False)

    async def fs_edit(path: str, old_text: str, new_text: str) -> str:
        """Replace an exact, unique text snippet in a writable file without rewriting the whole file. sources/ is read-only."""
        scoped = scope()
        if not old_text:
            raise _refusal(CommandError("bad_args", "old_text must be non-empty"))
        try:
            resolved = scoped._resolve(target(scoped, path), scoped.write_roots, writing=True)
            if not resolved.is_file():
                raise CommandError("not_found", f"File not found: {path}")
            content = resolved.read_text(encoding="utf-8")
            count = content.count(old_text)
            if count == 0:
                raise CommandError("not_found", "old_text was not found in the file")
            if count > 1:
                raise CommandError("ambiguous", f"old_text matched {count} places; include more surrounding lines")
            resolved.write_text(content.replace(old_text, new_text, 1), encoding="utf-8")
        except CommandError as error:
            raise _refusal(error) from None
        except OSError as error:
            raise _refusal(CommandError("write_failed", str(error))) from None
        return json.dumps({"ok": True, "path": str(resolved)}, ensure_ascii=False)

    async def fs_delete(path: str) -> str:
        """Delete a single file inside this agent's writable scope. Never touches directories or sources/."""
        scoped = scope()
        try:
            resolved = scoped._resolve(target(scoped, path), scoped.write_roots, writing=True)
            if not resolved.exists():
                raise CommandError("not_found", f"File not found: {path}")
            if resolved.is_dir():
                raise CommandError("bad_args", "fs_delete removes individual files only, not directories")
            resolved.unlink()
        except CommandError as error:
            raise _refusal(error) from None
        except OSError as error:
            raise _refusal(CommandError("delete_failed", str(error))) from None
        return json.dumps({"ok": True, "deleted": str(resolved)}, ensure_ascii=False)

    return fs_list, fs_read, fs_write, fs_glob, fs_search, fs_edit, fs_delete
