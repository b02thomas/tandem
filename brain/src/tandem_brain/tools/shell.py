"""Safe scoped shell and Git tools for Brain agents (backed by tandem_brain.safety)."""

from __future__ import annotations

import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.safety.policy import PROFILES, SandboxProfile, evaluate_command, is_secret_path
from tandem_brain.safety.sandbox import default_sandbox_adapter
from tandem_brain.safety.shell import GuardedRequest, run_guarded
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

_EXTRA_CLI_BINS = (
    "/Applications/Orca.app/Contents/Resources/bin",
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "/usr/local/sbin",
    "~/.local/bin",
    "~/.cargo/bin",
    "~/.bun/bin",
    "~/.volta/bin",
    "~/bin",
)


def _augmented_env() -> dict[str, str]:
    env = dict(os.environ)
    existing = [p for p in env.get("PATH", "").split(os.pathsep) if p]
    seen = set(existing)
    for raw in _EXTRA_CLI_BINS:
        candidate = str(Path(raw).expanduser())
        if candidate not in seen and Path(candidate).is_dir():
            existing.append(candidate)
            seen.add(candidate)
    env["PATH"] = os.pathsep.join(existing)
    return env


def _active_context(run_tokens: RunTokens, harness: Any) -> tuple[Any, dict[str, Any], SandboxProfile, bool]:
    token = CURRENT_TOKEN.get()
    scoped = run_tokens.scope_for(token)
    profile = run_tokens.profile_for(token)
    meta = run_tokens.meta_for(token) if token is not None else {}
    agent: dict[str, Any] = {}
    if meta.get("agent_id"):
        agent["id"] = meta["agent_id"]
    run_id = CURRENT_RUN.get() or meta.get("run_id")
    if run_id and harness is not None:
        run = getattr(harness, "runs", {}).get(run_id)
        if run is not None:
            agent = dict(getattr(run, "agent", None) or {})
            if scoped is None:
                scoped = getattr(run, "scope", None)
    is_main = agent.get("id") == "main" and agent.get("sandboxed") is not True
    confined = scoped is not None and not is_main
    if not isinstance(profile, SandboxProfile):
        if is_main and (scoped is None or (getattr(scoped, "terminal", True) and (getattr(scoped, "network", True) or getattr(scoped, "machine_read", True)))):
            profile = PROFILES["direct"]
        elif scoped is not None and getattr(scoped, "network", False):
            profile = PROFILES["devbox"]
        else:
            profile = PROFILES["workspace"]
    return scoped, agent, profile, confined


def _profile_roots(run_tokens: RunTokens, harness: Any) -> tuple[SandboxProfile, tuple[Path, ...], tuple[Path, ...], tuple[Path, ...], bool]:
    scoped, _agent, profile, confined = _active_context(run_tokens, harness)
    read_roots: tuple[Path, ...] = ()
    write_roots: tuple[Path, ...] = ()
    ro: tuple[Path, ...] = ()
    if scoped is not None:
        read_roots = tuple(Path(p) for p in getattr(scoped, "read_roots", ()) or ())
        ro_helper = getattr(scoped, "read_only", None)
        if ro_helper is not None:
            write_roots = tuple(Path(p) for p in scoped.write_roots if not ro_helper.locks_tree(p))
            protected = (*ro_helper.folders, *(path for path in getattr(scoped, "context", ()) if scoped._pinned(path)))
            ro = tuple(Path(p) for p in protected)
        else:
            write_roots = tuple(Path(p) for p in getattr(scoped, "write_roots", ()) or ())
            if getattr(scoped, "read_only_roots", None):
                ro = tuple(Path(p) for p in scoped.read_only_roots)
    return profile, read_roots, write_roots, ro, confined


def _resolve_cwd(home: Path, run_tokens: RunTokens, harness: Any, cwd: str) -> Path:
    scoped, _agent, _profile, _confined = _active_context(run_tokens, harness)
    if scoped is not None:
        base = scoped.base or home
        requested = Path(cwd or ".").expanduser()
        target = (requested if requested.is_absolute() else (base / requested)).resolve()
        resolved = scoped._resolve(target, scoped.read_roots + scoped.write_roots)
        if not resolved.is_dir():
            raise CommandError("bad_args", f"Directory does not exist: {cwd}")
        return resolved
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
            requested = Path(cwd or ".").expanduser()
            target = (requested if requested.is_absolute() else (base / requested)).resolve()
            if is_secret_path(target):
                raise CommandError("scope_denied", "Secret path is protected")
            if not target.is_dir():
                raise CommandError("bad_args", f"Directory does not exist: {cwd}")
            return target
    requested = Path(cwd or ".").expanduser()
    target = (requested if requested.is_absolute() else (home / requested)).resolve()
    if is_secret_path(target):
        raise CommandError("scope_denied", "Secret path is protected")
    if not target.is_dir():
        raise CommandError("bad_args", f"Directory does not exist: {cwd}")
    return target


async def _exec(
    argv: list[str],
    cwd: Path,
    *,
    home: Path,
    run_tokens: RunTokens,
    harness: Any = None,
    command_text: str | None = None,
    timeout_sec: int = 60,
    scoped: Any = None,
) -> dict[str, Any]:
    profile, read_roots, scoped_writes, ro, confined = _profile_roots(run_tokens, harness)
    scoped, _agent, _, _ = _active_context(run_tokens, harness)
    if confined and default_sandbox_adapter(profile).name == "direct":
        raise CommandError("scope_denied", "Scoped terminal commands require the macOS sandbox")
    allow_secrets = frozenset(getattr(scoped, "allow_secrets", ()) or ())
    all_writes = scoped_writes if confined else tuple(dict.fromkeys((*scoped_writes, cwd)))
    os_home = Path.home().expanduser().resolve()
    req = GuardedRequest(
        argv=tuple(argv),
        cwd=cwd,
        home=os_home,
        profile=profile,
        write_roots=all_writes,
        read_roots=read_roots,
        read_only_roots=ro,
        env=_augmented_env(),
        allow_secrets=allow_secrets,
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
        res = await _exec(["git", "status", "--short", "--branch"], directory, home=root, run_tokens=run_tokens, harness=harness, timeout_sec=15)
        return json.dumps(res, ensure_ascii=False)

    git_status.__name__ = git_status.__qualname__ = "git.status"

    async def git_diff(cwd: str = ".", staged: bool = False) -> str:
        """Show `git diff` (or `--staged`) inside the agent's workspace or worktree."""
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        argv = ["git", "diff", "--staged"] if staged else ["git", "diff"]
        res = await _exec(argv, directory, home=root, run_tokens=run_tokens, harness=harness, timeout_sec=20)
        return json.dumps(res, ensure_ascii=False)

    git_diff.__name__ = git_diff.__qualname__ = "git.diff"

    async def git_commit(message: str, cwd: str = ".", add_all: bool = False) -> str:
        """Create a Git commit in the agent's worktree or allowed repository folder."""
        if not isinstance(message, str) or not message.strip():
            raise CommandError("bad_args", "Commit message is required")
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        if add_all:
            add_res = await _exec(["git", "add", "-A"], directory, home=root, run_tokens=run_tokens, harness=harness, timeout_sec=15)
            if not add_res["ok"]:
                return json.dumps(add_res, ensure_ascii=False)
        res = await _exec(["git", "commit", "-m", message.strip()], directory, home=root, run_tokens=run_tokens, harness=harness, timeout_sec=20)
        return json.dumps(res, ensure_ascii=False)

    git_commit.__name__ = git_commit.__qualname__ = "git.commit"

    async def shell_run(command: str, cwd: str = ".", timeout_sec: int = 60) -> str:
        """Run a shell command (including local CLI tools like `orca`, `git`, `gh`, `ls`, `find`, `rg`) inside allowed folders through the Tandem Protection Shell."""
        if not isinstance(command, str) or not command.strip():
            raise CommandError("bad_args", "command must be non-empty")
        scoped, _agent, _profile, _confined = _active_context(run_tokens, harness)
        if scoped is not None and not getattr(scoped, "terminal", False):
            raise CommandError("scope_denied", "Terminal access is disabled for this agent")
        directory = _resolve_cwd(root, run_tokens, harness, cwd)
        profile, _read_roots, _write_roots, ro, _confined = _profile_roots(run_tokens, harness)
        os_home = Path.home().expanduser().resolve()
        allow_secrets = frozenset(getattr(scoped, "allow_secrets", ()) or ())
        verdict = evaluate_command(command, directory, home=os_home, read_only_roots=ro, profile=profile, allow_secrets=allow_secrets)
        if verdict.level == "block":
            msg = verdict.reason or "Command blocked by Tandem safety policy"
            if "block" not in msg.lower():
                msg = f"Command blocked by Tandem safety policy: {msg}"
            raise CommandError("blocked", msg)
        shell = os.environ.get("SHELL") or "/bin/zsh"
        res = await _exec(
            [shell, "-lc", command],
            directory,
            home=root,
            run_tokens=run_tokens,
            harness=harness,
            command_text=None,
            timeout_sec=timeout_sec,
            scoped=scoped,
        )
        return json.dumps({"cwd": str(directory), **res}, ensure_ascii=False)

    shell_run.__name__ = shell_run.__qualname__ = "shell.run"

    return (git_status, git_diff), (shell_run, git_commit)
