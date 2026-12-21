"""Safe scoped shell and Git tools for Brain agents (Phase 6 M26 · T26.2)."""

from __future__ import annotations

import asyncio
import json
import os
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

GIT_SAFE = {
    "GIT_CONFIG_COUNT": "4",
    "GIT_CONFIG_KEY_0": "core.fsmonitor", "GIT_CONFIG_VALUE_0": "false",
    "GIT_CONFIG_KEY_1": "core.pager", "GIT_CONFIG_VALUE_1": "cat",
    "GIT_CONFIG_KEY_2": "diff.external", "GIT_CONFIG_VALUE_2": "",
    "GIT_CONFIG_KEY_3": "core.hooksPath", "GIT_CONFIG_VALUE_3": "/dev/null",
}

_BLOCKED_PATTERNS = (
    re.compile(r"\bsudo\b", re.IGNORECASE),
    re.compile(r"\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\s+(/|~|\$HOME|\.\.)", re.IGNORECASE),
    re.compile(r"\b(mkfs|dd\s+if=|shutdown|reboot|halt|launchctl\s+unload)\b", re.IGNORECASE),
    re.compile(r"(\.ssh|\.gnupg|\.aws|Keychains|security\s+find-(generic|internet)-password)", re.IGNORECASE),
    re.compile(r"\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh|python)", re.IGNORECASE),
    re.compile(r":\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;"),
)
MAX_OUTPUT = 24_000


def _check_command(command: str) -> None:
    if not isinstance(command, str) or not command.strip():
        raise CommandError("bad_args", "command must be non-empty")
    for pat in _BLOCKED_PATTERNS:
        if pat.search(command):
            raise CommandError("blocked", "Command blocked by Tandem safety policy")


_SECRET_ENV_PREFIXES = ("TANDEM_", "AWS_", "GH_", "GITHUB_", "OPENAI_", "ANTHROPIC_", "GEMINI_", "GOOGLE_", "COMPOSIO_")
_SECRET_ENV_SUFFIXES = ("_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD", "_CREDENTIALS")


def _clean_env() -> dict[str, str]:
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.upper().startswith(_SECRET_ENV_PREFIXES) and not k.upper().endswith(_SECRET_ENV_SUFFIXES)
    }
    env.update(GIT_SAFE)
    return env


def _resolve_cwd(home: Path, run_tokens: RunTokens, harness: Any, cwd: str) -> Path:
    scoped = run_tokens.scope_for(CURRENT_TOKEN.get())
    if scoped is not None:
        base = scoped.base or home
        requested = Path(cwd).expanduser()
        target = (requested if requested.is_absolute() else (base / requested)).resolve()
        return scoped._resolve(target, scoped.read_roots + scoped.write_roots)
    run_id = CURRENT_RUN.get()
    if run_id and harness is not None:
        run = getattr(harness, "runs", {}).get(run_id)
        if run is not None:
            work = run.folder / "work"
            if (work / ".git").exists():
                base = work
            else:
                spec_read = (run.agent.get("scope") or {}).get("read") or []
                first = spec_read[0] if isinstance(spec_read, list) and spec_read else None
                base = Path(first).expanduser().resolve() if first and first != "." and Path(first).expanduser().is_dir() else home
            requested = Path(cwd).expanduser()
            target = (requested if requested.is_absolute() else (base / requested)).resolve()
            if not target.is_dir():
                raise CommandError("bad_args", f"Directory does not exist: {cwd}")
            return target
    requested = Path(cwd or ".").expanduser()
    target = (requested if requested.is_absolute() else (home / requested)).resolve()
    if not target.is_dir():
        raise CommandError("bad_args", f"Directory does not exist: {cwd}")
    return target


async def _exec(argv: list[str], cwd: Path, timeout_sec: int = 60) -> dict[str, Any]:
    cap = max(1, min(120, int(timeout_sec or 60)))
    proc = await asyncio.create_subprocess_exec(
        *argv,
        cwd=str(cwd),
        env=_clean_env(),
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=cap)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        return {"ok": False, "returncode": -1, "timeout": True, "stdout": "", "stderr": f"Timed out after {cap}s"}
    stdout = stdout_b.decode("utf-8", errors="replace")
    stderr = stderr_b.decode("utf-8", errors="replace")
    if len(stdout) > MAX_OUTPUT:
        stdout = stdout[:MAX_OUTPUT] + "\n[truncated]"
    if len(stderr) > MAX_OUTPUT:
        stderr = stderr[:MAX_OUTPUT] + "\n[truncated]"
    return {"ok": proc.returncode == 0, "returncode": proc.returncode, "stdout": stdout, "stderr": stderr}


def create_tools(home: Path, run_tokens: RunTokens, harness: Any = None) -> tuple[tuple[Callable[..., Any], ...], tuple[Callable[..., Any], ...]]:
    """Return `(local_git_tools, terminal_tools)` so reach declarations stay strict."""
    root = Path(home).expanduser().resolve()

    async def git_status(cwd: str = ".") -> str:
        """Show `git status --short --branch` inside the agent's workspace or worktree."""
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        res = await _exec(["git", "status", "--short", "--branch"], directory, timeout_sec=15)
        return json.dumps(res, ensure_ascii=False)

    git_status.__name__ = git_status.__qualname__ = "git.status"

    async def git_diff(cwd: str = ".", staged: bool = False) -> str:
        """Show `git diff` (or `--staged`) inside the agent's workspace or worktree."""
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        argv = ["git", "diff", "--staged"] if staged else ["git", "diff"]
        res = await _exec(argv, directory, timeout_sec=20)
        return json.dumps(res, ensure_ascii=False)

    git_diff.__name__ = git_diff.__qualname__ = "git.diff"

    async def git_commit(message: str, cwd: str = ".", add_all: bool = False) -> str:
        """Create a Git commit in the agent's worktree or allowed repository folder."""
        if not isinstance(message, str) or not message.strip():
            raise CommandError("bad_args", "Commit message is required")
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        if add_all:
            add_res = await _exec(["git", "add", "-A"], directory, timeout_sec=15)
            if not add_res["ok"]:
                return json.dumps(add_res, ensure_ascii=False)
        res = await _exec(["git", "commit", "-m", message.strip()], directory, timeout_sec=20)
        return json.dumps(res, ensure_ascii=False)

    git_commit.__name__ = git_commit.__qualname__ = "git.commit"

    async def shell_run(command: str, cwd: str = ".", timeout_sec: int = 60) -> str:
        """Run a shell command (e.g. pytest, npm test, linters) inside the agent's allowed folder or worktree. Destructive and credential-accessing commands are blocked."""
        _check_command(command)
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        shell = os.environ.get("SHELL") or "/bin/zsh"
        res = await _exec([shell, "-lc", command], directory, timeout_sec=timeout_sec)
        return json.dumps({"cwd": str(directory), **res}, ensure_ascii=False)

    shell_run.__name__ = shell_run.__qualname__ = "shell.run"

    return (git_status, git_diff), (shell_run, git_commit)
