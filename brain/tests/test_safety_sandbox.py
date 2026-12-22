"""Tests for safety.sandbox adapters (contract + real macOS Seatbelt kernel checks)."""

from __future__ import annotations

import socket
import subprocess
import sys
from pathlib import Path

import pytest

from tandem_brain.safety.policy import PROFILES
from tandem_brain.safety.sandbox import (
    LaunchSpec,
    RecordingAdapter,
    SeatbeltAdapter,
    render_seatbelt_profile,
)


def test_recording_adapter_captures_spec_and_strips_secrets(tmp_path: Path) -> None:
    adapter = RecordingAdapter()
    spec = LaunchSpec(
        argv=("python3", "-V"),
        cwd=tmp_path,
        env={"PATH": "/usr/bin:/bin", "OPENAI_API_KEY": "sk-nope", "CODEX_MCP_TOKEN": "ok"},
        write_roots=(tmp_path,),
        allow_localhost_ports=(54321,),
        keep_env=frozenset({"CODEX_MCP_TOKEN"}),
        profile=PROFILES["workspace"],
    )
    plan = adapter.prepare(spec)
    assert len(adapter.specs) == 1
    assert adapter.specs[0].allow_localhost_ports == (54321,)
    assert "OPENAI_API_KEY" not in plan.env
    assert plan.env["CODEX_MCP_TOKEN"] == "ok"


def test_render_seatbelt_profile_locks_network_to_exact_ports(tmp_path: Path) -> None:
    spec = LaunchSpec(
        argv=("/bin/ls",),
        cwd=tmp_path,
        env={},
        write_roots=(tmp_path,),
        read_only_roots=(tmp_path / "sources",),
        allow_localhost_ports=(41000, 42000),
        profile=PROFILES["devbox"],
        home=tmp_path / "home",
    )
    text = render_seatbelt_profile(spec, tmpdir=tmp_path / "tmp")
    assert "(deny default)" in text
    assert "(deny network-outbound)" in text
    assert 'localhost:41000' in text
    assert 'localhost:42000' in text
    assert "localhost:*" not in text
    assert "127.0.0.1:*" not in text
    assert ".ssh" in text
    assert "(deny file-write*" in text


@pytest.mark.skipif(sys.platform != "darwin" or not Path("/usr/bin/sandbox-exec").is_file(), reason="macOS Seatbelt only")
def test_seatbelt_allows_workspace_write_and_blocks_outside_and_secrets(tmp_path: Path) -> None:
    work = tmp_path / "work"
    outside = tmp_path / "outside"
    fake_home = tmp_path / "home"
    fake_ssh = fake_home / ".ssh"
    for d in (work, outside, fake_ssh):
        d.mkdir(parents=True)
    secret_file = fake_ssh / "id_ed25519"
    secret_file.write_text("TOP_SECRET", encoding="utf-8")

    spec = LaunchSpec(
        argv=(
            sys.executable,
            "-c",
            (
                "from pathlib import Path; "
                f"Path({str(work / 'ok.txt')!r}).write_text('yes')"
            ),
        ),
        cwd=work,
        env={"PATH": "/usr/bin:/bin"},
        write_roots=(work,),
        profile=PROFILES["workspace"],
        home=fake_home,
    )
    plan = SeatbeltAdapter().prepare(spec)
    try:
        res_ok = subprocess.run(plan.argv, cwd=work, env=plan.env, capture_output=True, text=True, timeout=10)
        assert res_ok.returncode == 0, res_ok.stderr
        assert (work / "ok.txt").read_text(encoding="utf-8") == "yes"
    finally:
        plan.cleanup()

    # Writing outside workspace must fail on kernel level
    spec_outside = LaunchSpec(
        argv=(
            sys.executable,
            "-c",
            f"from pathlib import Path; Path({str(outside / 'nope.txt')!r}).write_text('no')",
        ),
        cwd=work,
        env={"PATH": "/usr/bin:/bin"},
        write_roots=(work,),
        profile=PROFILES["workspace"],
        home=fake_home,
    )
    plan_out = SeatbeltAdapter().prepare(spec_outside)
    try:
        res_out = subprocess.run(plan_out.argv, cwd=work, env=plan_out.env, capture_output=True, text=True, timeout=10)
        assert res_out.returncode != 0
        assert not (outside / "nope.txt").exists()
    finally:
        plan_out.cleanup()

    # Reading denied secret path must fail on kernel level
    spec_secret = LaunchSpec(
        argv=(
            sys.executable,
            "-c",
            f"from pathlib import Path; print(Path({str(secret_file)!r}).read_text())",
        ),
        cwd=work,
        env={"PATH": "/usr/bin:/bin"},
        write_roots=(work,),
        profile=PROFILES["workspace"],
        home=fake_home,
    )
    plan_sec = SeatbeltAdapter().prepare(spec_secret)
    try:
        res_sec = subprocess.run(plan_sec.argv, cwd=work, env=plan_sec.env, capture_output=True, text=True, timeout=10)
        assert res_sec.returncode != 0
        assert "TOP_SECRET" not in res_sec.stdout
    finally:
        plan_sec.cleanup()


@pytest.mark.skipif(sys.platform != "darwin" or not Path("/usr/bin/sandbox-exec").is_file(), reason="macOS Seatbelt only")
def test_seatbelt_allows_only_configured_localhost_port(tmp_path: Path) -> None:
    allowed_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    blocked_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    allowed_sock.bind(("127.0.0.1", 0))
    blocked_sock.bind(("127.0.0.1", 0))
    allowed_sock.listen(5)
    blocked_sock.listen(5)
    allowed_port = allowed_sock.getsockname()[1]
    blocked_port = blocked_sock.getsockname()[1]

    try:
        script = (
            "import socket, sys; "
            f"s1 = socket.create_connection(('127.0.0.1', {allowed_port}), timeout=2); s1.close(); "
            "print('ALLOWED_OK'); "
            f"s2 = socket.create_connection(('127.0.0.1', {blocked_port}), timeout=2); s2.close(); "
            "print('BLOCKED_SHOULD_NOT_HAPPEN')"
        )
        spec = LaunchSpec(
            argv=(sys.executable, "-c", script),
            cwd=tmp_path,
            env={"PATH": "/usr/bin:/bin"},
            write_roots=(tmp_path,),
            allow_localhost_ports=(allowed_port,),
            profile=PROFILES["workspace"],
            home=tmp_path,
        )
        plan = SeatbeltAdapter().prepare(spec)
        try:
            res = subprocess.run(plan.argv, cwd=tmp_path, env=plan.env, capture_output=True, text=True, timeout=10)
            assert "ALLOWED_OK" in res.stdout
            assert "BLOCKED_SHOULD_NOT_HAPPEN" not in res.stdout
            assert res.returncode != 0
        finally:
            plan.cleanup()
    finally:
        allowed_sock.close()
        blocked_sock.close()
