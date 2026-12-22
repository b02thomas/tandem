"""Integration tests at the protection_shell external seam."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.safety.policy import PROFILES, Verdict
from tandem_brain.safety.sandbox import RecordingAdapter
from tandem_brain.safety.shell import GuardedRequest, open_guarded, run_guarded


@pytest.mark.asyncio
async def test_run_guarded_blocks_tier3_without_spawning(tmp_path: Path) -> None:
    recorder = RecordingAdapter()
    events: list[dict[str, object]] = []
    req = GuardedRequest(
        argv=(sys.executable, "-c", "print('should not run')"),
        cwd=tmp_path,
        home=tmp_path,
        profile=PROFILES["workspace"],
        write_roots=(tmp_path,),
        command_text="sudo ls",
    )
    with pytest.raises(CommandError) as exc_info:
        await run_guarded(req, sandbox=recorder, on_event=events.append)
    assert exc_info.value.code == "blocked"
    assert recorder.specs == []
    assert events and events[0]["decision"] == "block"


@pytest.mark.asyncio
async def test_run_guarded_tier2_approval_gate(tmp_path: Path) -> None:
    recorder = RecordingAdapter()
    req = GuardedRequest(
        argv=(sys.executable, "-c", "print('approved_ok')"),
        cwd=tmp_path,
        home=tmp_path,
        profile=PROFILES["workspace"],
        write_roots=(tmp_path,),
        command_text="brew install ripgrep",
    )

    # No approver -> approval_required
    with pytest.raises(CommandError) as exc_info:
        await run_guarded(req, sandbox=recorder)
    assert exc_info.value.code == "approval_required"
    assert recorder.specs == []

    # Rejected -> blocked
    async def reject(_v: Verdict, _r: GuardedRequest) -> bool:
        return False

    with pytest.raises(CommandError) as exc_info:
        await run_guarded(req, sandbox=recorder, approve=reject)
    assert exc_info.value.code == "blocked"

    # Approved -> runs
    async def approve(_v: Verdict, _r: GuardedRequest) -> bool:
        return True

    res = await run_guarded(req, sandbox=recorder, approve=approve)
    assert res.ok is True
    assert "approved_ok" in res.stdout
    assert len(recorder.specs) == 1


@pytest.mark.asyncio
async def test_open_guarded_injects_proxy_port_and_strips_secrets(tmp_path: Path) -> None:
    recorder = RecordingAdapter()
    req = GuardedRequest(
        argv=(sys.executable, "-c", "import os; print(os.environ.get('OPENAI_API_KEY', 'MISSING'))"),
        cwd=tmp_path,
        home=tmp_path,
        profile=PROFILES["devbox"],
        write_roots=(tmp_path,),
        env={"PATH": "/usr/bin:/bin", "OPENAI_API_KEY": "sk-secret", "CODEX_MCP_TOKEN": "tok"},
        keep_env=frozenset({"CODEX_MCP_TOKEN"}),
        allow_localhost_ports=(45123,),
        stdin=None,
    )
    async with open_guarded(req, sandbox=recorder) as (proc, backend, _stats):
        stdout_b, _ = await proc.communicate()
        assert backend == "recording"
        assert stdout_b.decode().strip() == "MISSING"
    spec = recorder.specs[0]
    # Must contain both the caller's mcp port and the dynamically assigned egress proxy port
    assert 45123 in spec.allow_localhost_ports
    assert len(spec.allow_localhost_ports) == 2
