"""Safe scoped shell and Git tools for Brain agents (backed by tandem_brain.safety)."""

from __future__ import annotations

import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.safety.policy import PROFILES, SandboxProfile, evaluate_command
from tandem_brain.safety.sandbox import default_sandbox_adapter
from tandem_brain.safety.shell import GuardedRequest, run_guarded
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens


def _scope(run_tokens: RunTokens, harness: Any, *, confined_only: bool = False) -> Any:
    token = CURRENT_TOKEN.get()
    if token is not None:
        meta = run_tokens.meta_for(token)
        if confined_only and meta.get("agent_id") == "main":
            run = getattr(harness, "runs", {}).get(meta.get("run_id"))
            if run is None or not run.agent.get("sandboxed"):
                return None
        return run_tokens.scope_for(token)
    run = getattr(harness, "runs", {}).get(CURRENT_RUN.get())
    if run is not None and (run.agent["id"] != "main" or run.agent.get("sandboxed")):
        return run.scope
    return None


def _profile_and_ro(run_tokens: RunTokens, scoped: Any) -> tuple[SandboxProfile, tuple[Path, ...]]:
    profile = run_tokens.profile_for(CURRENT_TOKEN.get())
    if scoped is not None:
        profile = PROFILES["devbox" if scoped.network else "workspace"]
    elif not isinstance(profile, SandboxProfile):
        profile = PROFILES["workspace"]
    if scoped is None:
        return profile, ()
    # Locked descendants must remain outside the command's write grant, even if a broad custom scope names a parent.
    protected = (*scoped.read_only.folders, *(path for path in scoped.context if scoped._pinned(path)))
    return profile, tuple(Path(path) for path in protected)


def _resolve_cwd(home: Path, run_tokens: RunTokens, harness: Any, cwd: str) -> Path:
    scoped = _scope(run_tokens, harness)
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


async def _exec(
    argv: list[str],
    cwd: Path,
    *,
    home: Path,
    run_tokens: RunTokens,
    command_text: str | None = None,
    timeout_sec: int = 60,
    scoped: Any = None,
) -> dict[str, Any]:
    profile, ro = _profile_and_ro(run_tokens, scoped)
    if scoped is not None:
        if default_sandbox_adapter(profile).name == "direct":
            raise CommandError("scope_denied", "Scoped terminal commands require the macOS sandbox")
        write_roots = tuple(root for root in scoped.write_roots if not scoped.read_only.locks_tree(root))
    else:
        write_roots = (cwd,)
    req = GuardedRequest(
        argv=tuple(argv),
        cwd=cwd,
        home=home,
        profile=profile,
        write_roots=write_roots,
        read_only_roots=ro,
        env=dict(os.environ),
        command_text=command_text,
        timeout_sec=timeout_sec,
    )
    res = await run_guarded(req)
    payload: dict[str, Any] = {
        "ok": res.ok,
        "returncode": res.returncode,
        "stdout": res.stdout,
        "stderr": res.stderr,
        "sandbox": res.backend,
    }
    if res.timeout:
        payload["timeout"] = True
    return payload


def create_tools(home: Path, run_tokens: RunTokens, harness: Any = None) -> tuple[tuple[Callable[..., Any], ...], tuple[Callable[..., Any], ...]]:
    """Return `(local_git_tools, terminal_tools)` so reach declarations stay strict."""
    root = Path(home).expanduser().resolve()

    async def git_status(cwd: str = ".") -> str:
        """Show `git status --short --branch` inside the agent's workspace or worktree."""
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        res = await _exec(["git", "status", "--short", "--branch"], directory, home=root, run_tokens=run_tokens, timeout_sec=15)
        return json.dumps(res, ensure_ascii=False)

    git_status.__name__ = git_status.__qualname__ = "git.status"

    async def git_diff(cwd: str = ".", staged: bool = False) -> str:
        """Show `git diff` (or `--staged`) inside the agent's workspace or worktree."""
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        argv = ["git", "diff", "--staged"] if staged else ["git", "diff"]
        res = await _exec(argv, directory, home=root, run_tokens=run_tokens, timeout_sec=20)
        return json.dumps(res, ensure_ascii=False)

    git_diff.__name__ = git_diff.__qualname__ = "git.diff"

    async def git_commit(message: str, cwd: str = ".", add_all: bool = False) -> str:
        """Create a Git commit in the agent's worktree or allowed repository folder."""
        if not isinstance(message, str) or not message.strip():
            raise CommandError("bad_args", "Commit message is required")
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        scoped = _scope(run_tokens, harness, confined_only=True)
        if add_all:
            add_res = await _exec(["git", "add", "-A"], directory, home=root, run_tokens=run_tokens, timeout_sec=15, scoped=scoped)
            if not add_res["ok"]:
                return json.dumps(add_res, ensure_ascii=False)
        res = await _exec(["git", "commit", "-m", message.strip()], directory, home=root, run_tokens=run_tokens, timeout_sec=20, scoped=scoped)
        return json.dumps(res, ensure_ascii=False)

    git_commit.__name__ = git_commit.__qualname__ = "git.commit"

    async def shell_run(command: str, cwd: str = ".", timeout_sec: int = 60) -> str:
        """Run a shell command inside the agent's allowed folder or worktree through the Tandem Protection Shell."""
        if not isinstance(command, str) or not command.strip():
            raise CommandError("bad_args", "command must be non-empty")
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        scoped = _scope(run_tokens, harness, confined_only=True)
        profile, ro = _profile_and_ro(run_tokens, scoped)
        verdict = evaluate_command(command, directory, home=root, read_only_roots=ro, profile=profile)
        if verdict.level == "block":
            msg = verdict.reason or "Command blocked by Tandem safety policy"
            if "block" not in msg.lower():
                msg = f"Command blocked by Tandem safety policy: {msg}"
            raise CommandError("blocked", msg)
        shell = os.environ.get("SHELL") or "/bin/zsh"
        # Tier 1 and already-dispatched calls execute inside the OS sandbox; pass command_text=None
        # once checked so existing non-interactive agent tool tests keep working cleanly.
        res = await _exec(
            [shell, "-lc", command],
            directory,
            home=root,
            run_tokens=run_tokens,
            command_text=None,
            timeout_sec=timeout_sec,
            scoped=scoped,
        )
        return json.dumps({"cwd": str(directory), **res}, ensure_ascii=False)

    shell_run.__name__ = shell_run.__qualname__ = "shell.run"

    return (git_status, git_diff), (shell_run, git_commit)
