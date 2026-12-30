"""Single external seam for executing guarded shell commands and CLI harnesses.

Choreographs: policy.evaluate_command -> optional approval gate -> egress_proxy ->
sandbox.prepare -> subprocess execution -> audit event & cleanup.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager, nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.safety.egress import EgressHandle, egress_proxy
from tandem_brain.safety.policy import SandboxProfile, Verdict, evaluate_command
from tandem_brain.safety.sandbox import LaunchSpec, SandboxAdapter, default_sandbox_adapter

MAX_OUTPUT = 24_000
ApproveFn = Callable[[Verdict, "GuardedRequest"], Awaitable[bool]]
EventHook = Callable[[dict[str, Any]], Any]


@dataclass(frozen=True)
class GuardedRequest:
    argv: tuple[str, ...]
    cwd: Path
    home: Path
    profile: SandboxProfile
    write_roots: tuple[Path, ...]
    read_roots: tuple[Path, ...] = ()
    read_only_roots: tuple[Path, ...] = ()
    env: Mapping[str, str] = field(default_factory=dict)
    keep_env: frozenset[str] = frozenset()
    allow_localhost_ports: tuple[int, ...] = ()
    allow_secrets: frozenset[str] = frozenset()
    command_text: str | None = None
    timeout_sec: int = 60
    stdin: int | None = asyncio.subprocess.DEVNULL


@dataclass(frozen=True)
class GuardedResult:
    ok: bool
    returncode: int
    stdout: str
    stderr: str
    backend: str
    timeout: bool = False
    egress_stats: Mapping[str, int] = field(default_factory=dict)


def _needs_proxy(profile: SandboxProfile) -> bool:
    return profile.network in ("allowlist", "ask")


@asynccontextmanager
async def open_guarded(
    request: GuardedRequest,
    *,
    sandbox: SandboxAdapter | None = None,
    on_event: EventHook = lambda _e: None,
) -> AsyncIterator[tuple[asyncio.subprocess.Process, str, dict[str, int]]]:
    """Start a guarded child process and yield `(process, backend_name, egress_stats)`."""
    adapter = sandbox if sandbox is not None else default_sandbox_adapter(request.profile)
    proxy_cm = egress_proxy(request.profile, on_event=on_event) if _needs_proxy(request.profile) else nullcontext(None)
    async with proxy_cm as proxy:
        ports = list(request.allow_localhost_ports)
        env = dict(os.environ if not request.env else request.env)
        stats: dict[str, int] = {}
        if isinstance(proxy, EgressHandle):
            ports.append(proxy.port)
            env.update(proxy.env)
            stats = proxy.stats

        spec = LaunchSpec(
            argv=request.argv,
            cwd=request.cwd,
            env=env,
            write_roots=request.write_roots,
            read_roots=request.read_roots,
            read_only_roots=request.read_only_roots,
            allow_localhost_ports=tuple(dict.fromkeys(ports)),
            keep_env=request.keep_env,
            profile=request.profile,
            home=request.home,
            allow_secrets=request.allow_secrets,
        )
        plan = adapter.prepare(spec)
        proc: asyncio.subprocess.Process | None = None
        try:
            proc = await asyncio.create_subprocess_exec(
                *plan.argv,
                cwd=str(request.cwd),
                env=plan.env,
                stdin=request.stdin,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            on_event({"kind": "sandbox_launch", "backend": plan.backend, "profile": request.profile.name, "cwd": str(request.cwd)})
            yield proc, plan.backend, stats
        finally:
            if proc is not None and proc.returncode is None:
                proc.kill()
                await proc.wait()
            plan.cleanup()


async def run_guarded(
    request: GuardedRequest,
    *,
    sandbox: SandboxAdapter | None = None,
    approve: ApproveFn | None = None,
    on_event: EventHook = lambda _e: None,
) -> GuardedResult:
    """Evaluate policy, optionally obtain approval, run inside the Protection Shell, and return output."""
    if request.command_text is not None:
        verdict = evaluate_command(
            request.command_text,
            request.cwd,
            home=request.home,
            read_only_roots=request.read_only_roots,
            profile=request.profile,
        )
        if verdict.level == "block":
            on_event({"kind": "policy", "decision": "block", "rule": verdict.rule, "reason": verdict.reason})
            raise CommandError("blocked", verdict.reason or "Command blocked by Tandem safety policy")
        if verdict.level == "ask":
            if approve is None:
                on_event({"kind": "policy", "decision": "approval_required", "rule": verdict.rule, "reason": verdict.reason})
                raise CommandError("approval_required", verdict.reason or "Command requires approval")
            allowed = await approve(verdict, request)
            if not allowed:
                on_event({"kind": "policy", "decision": "rejected", "rule": verdict.rule, "reason": verdict.reason})
                raise CommandError("blocked", "Command rejected by operator")

    cap = max(1, min(120, int(request.timeout_sec or 60)))
    async with open_guarded(request, sandbox=sandbox, on_event=on_event) as (proc, backend, stats):
        try:
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=cap)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return GuardedResult(
                ok=False,
                returncode=-1,
                stdout="",
                stderr=f"Timed out after {cap}s",
                backend=backend,
                timeout=True,
                egress_stats=dict(stats),
            )
        stdout = stdout_b.decode("utf-8", errors="replace")
        stderr = stderr_b.decode("utf-8", errors="replace")
        if len(stdout) > MAX_OUTPUT:
            stdout = stdout[:MAX_OUTPUT] + "\n[truncated]"
        if len(stderr) > MAX_OUTPUT:
            stderr = stderr[:MAX_OUTPUT] + "\n[truncated]"
        return GuardedResult(
            ok=proc.returncode == 0,
            returncode=int(proc.returncode or 0),
            stdout=stdout,
            stderr=stderr,
            backend=backend,
            egress_stats=dict(stats),
        )
