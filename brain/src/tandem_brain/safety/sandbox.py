"""OS sandbox port and adapters (macOS Seatbelt, Direct opt-in, Recording test fake).

Every adapter returns a pure LaunchPlan (wrapped argv, sanitized env, cleanup callback).
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from tandem_brain.safety.policy import PROFILES, SandboxProfile, sanitize_env

_MACOS_SYSTEM_READ_ROOTS = (
    "/usr",
    "/bin",
    "/sbin",
    "/System",
    "/Applications",
    "/Library/Frameworks",
    "/Library/Developer",
    "/opt/homebrew",
    "/usr/local",
    "/private/etc",
    "/etc",
    "/private/var/select",
    "/private/var/db/dyld",
    "/dev",
)

_USER_CLI_READ_SUBPATHS = (
    ".local",
    ".cargo/bin",
    ".bun",
    ".volta",
    ".nvm",
    "bin",
)

_HOME_SECRET_SUBPATHS = (
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".docker/config.json",
    ".netrc",
    ".npmrc",
    ".pypirc",
    ".git-credentials",
    ".config/gh",
    ".config/gcloud",
    ".gg/auth.json",
    ".tauri",
    "Library/Keychains",
    "Library/Cookies",
    "Tandem/Data/secrets.json",
)


@dataclass(frozen=True)
class LaunchSpec:
    argv: tuple[str, ...]
    cwd: Path
    env: Mapping[str, str]
    write_roots: tuple[Path, ...]
    read_roots: tuple[Path, ...] = ()
    read_only_roots: tuple[Path, ...] = ()
    allow_localhost_ports: tuple[int, ...] = ()
    keep_env: frozenset[str] = frozenset()
    profile: SandboxProfile = PROFILES["workspace"]
    home: Path | None = None
    deny_read_paths: tuple[Path, ...] = ()
    allow_secrets: frozenset[str] = frozenset()


@dataclass
class LaunchPlan:
    argv: tuple[str, ...]
    env: dict[str, str]
    cleanup: Callable[[], None] = lambda: None
    backend: str = "direct"


class SandboxAdapter(Protocol):
    name: str

    def prepare(self, spec: LaunchSpec) -> LaunchPlan: ...


def _sb_quote(path: str) -> str:
    return '"' + path.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _both_real(path: Path | str) -> tuple[str, ...]:
    raw = str(path)
    try:
        real = os.path.realpath(raw)
    except OSError:
        return (raw,)
    return (raw,) if real == raw else (raw, real)


def render_seatbelt_profile(spec: LaunchSpec, *, tmpdir: Path) -> str:
    """Render a minimal macOS Seatbelt (.sb) profile for `spec`."""
    home = Path(spec.home).expanduser() if spec.home is not None else Path.home()
    lines: list[str] = [
        "(version 1)",
        "(deny default)",
        "(allow process-exec)",
        "(allow process-fork)",
        "(allow signal (target self))",
        "(allow sysctl-read)",
        "(allow file-read-metadata)",
        "(allow ipc-posix-sem)",
        "(allow file-read* (literal \"/\"))",
    ]

    # System libraries & binaries (read-only)
    for root in _MACOS_SYSTEM_READ_ROOTS:
        lines.append(f"(allow file-read* (subpath {_sb_quote(root)}))")
    lines.append("(allow file-write* (literal \"/dev/null\") (literal \"/dev/tty\") (literal \"/dev/dtracehelper\"))")

    # Allow reading the runtime prefix of the executed binary (e.g. uv python, .venv, nvm node)
    if spec.argv:
        exe = spec.argv[0]
        exe_paths: list[Path] = []
        for candidate in (Path(exe),):
            if candidate.is_absolute():
                exe_paths.append(candidate)
                resolved = candidate.resolve()
                if resolved != candidate:
                    exe_paths.append(resolved)
        for ep in exe_paths:
            # Grant read-only access to the prefix root (e.g. .../bin/python3.13 -> .../ )
            parent = ep.parent
            prefix = parent.parent if parent.name in ("bin", "sbin") else parent
            if prefix != home and prefix != Path("/"):
                for p in _both_real(prefix):
                    lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")

    # Isolated per-run temp directory
    for p in _both_real(tmpdir):
        lines.append(f"(allow file-read* file-write* (subpath {_sb_quote(p)}))")

    # User CLI toolchains (read-only) so installed user CLIs work inside Seatbelt
    for rel in _USER_CLI_READ_SUBPATHS:
        cli_dir = home / rel
        if cli_dir.exists():
            for p in _both_real(cli_dir):
                lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")

    # Explicit readable roots granted by agent scope (secrets are still denied below)
    for root in spec.read_roots:
        for p in _both_real(root):
            lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")

    # Workspace / write roots
    for root in spec.write_roots:
        for p in _both_real(root):
            if spec.profile.allow_writes:
                lines.append(f"(allow file-read* file-write* (subpath {_sb_quote(p)}))")
            else:
                lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")

    # Allow reading cwd even if not in write_roots
    for p in _both_real(spec.cwd):
        lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")

    # Explicit deny overrides for read-only second-brain evidence (sources/, _raw/) unless explicitly opted in
    if "sources" not in spec.allow_secrets:
        for ro in spec.read_only_roots:
            for p in _both_real(ro):
                lines.append(f"(deny file-write* (subpath {_sb_quote(p)}))")

    # Explicit kernel-level deny overrides for credentials & secret paths (skipping only explicitly approved categories)
    _cat_map = {".ssh": "ssh", ".aws": "aws", "Library/Keychains": "keychains"}
    for rel in _HOME_SECRET_SUBPATHS:
        cat = _cat_map.get(rel)
        if cat and cat in spec.allow_secrets:
            target = home / rel
            if target.exists():
                for p in _both_real(target):
                    lines.append(f"(allow file-read* (subpath {_sb_quote(p)}))")
            continue
        target = home / rel
        for p in _both_real(target):
            lines.append(f"(deny file-read* file-write* (subpath {_sb_quote(p)}))")
    for extra in spec.deny_read_paths:
        for p in _both_real(extra):
            lines.append(f"(deny file-read* file-write* (subpath {_sb_quote(p)}))")

    # Network: deny all outbound traffic except exact allowlisted loopback ports (proxy + optional /mcp)
    if spec.profile.network == "direct":
        lines.append("(allow network-outbound)")
    else:
        lines.append("(deny network-outbound)")
        for port in spec.allow_localhost_ports:
            if isinstance(port, int) and 0 < port < 65536:
                lines.append(f'(allow network-outbound (remote ip "localhost:{port}"))')

    return "\n".join(lines) + "\n"


class DirectAdapter:
    """Explicit opt-in adapter with no OS kernel confinement (still sanitizes env)."""

    name = "direct"

    def prepare(self, spec: LaunchSpec) -> LaunchPlan:
        return LaunchPlan(
            argv=tuple(spec.argv),
            env=sanitize_env(spec.env, keep=spec.keep_env),
            cleanup=lambda: None,
            backend=self.name,
        )


class SeatbeltAdapter:
    """macOS kernel sandbox adapter backed by /usr/bin/sandbox-exec."""

    name = "seatbelt"

    def __init__(self, sandbox_exec_path: str = "/usr/bin/sandbox-exec") -> None:
        self.sandbox_exec_path = sandbox_exec_path

    def prepare(self, spec: LaunchSpec) -> LaunchPlan:
        tmpdir = Path(tempfile.mkdtemp(prefix="tandem-sb-tmp-"))
        fd, sb_path_str = tempfile.mkstemp(prefix="tandem-sb-", suffix=".sb")
        os.fchmod(fd, 0o600)
        profile_text = render_seatbelt_profile(spec, tmpdir=tmpdir)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(profile_text)

        env = sanitize_env(spec.env, keep=spec.keep_env)
        env["TMPDIR"] = str(tmpdir)

        def _cleanup() -> None:
            try:
                os.unlink(sb_path_str)
            except FileNotFoundError:
                pass
            shutil.rmtree(tmpdir, ignore_errors=True)

        return LaunchPlan(
            argv=(self.sandbox_exec_path, "-f", sb_path_str, *spec.argv),
            env=env,
            cleanup=_cleanup,
            backend=self.name,
        )


@dataclass
class RecordingAdapter:
    """Test adapter that captures every LaunchSpec without calling the OS kernel."""

    name: str = "recording"
    specs: list[LaunchSpec] = field(default_factory=list)

    def prepare(self, spec: LaunchSpec) -> LaunchPlan:
        self.specs.append(spec)
        return LaunchPlan(
            argv=tuple(spec.argv),
            env=sanitize_env(spec.env, keep=spec.keep_env),
            cleanup=lambda: None,
            backend=self.name,
        )


def default_sandbox_adapter(profile: SandboxProfile) -> SandboxAdapter:
    """Pick the default adapter for the requested profile and current OS."""
    if profile.name == "direct":
        return DirectAdapter()
    if sys.platform == "darwin" and Path("/usr/bin/sandbox-exec").is_file():
        return SeatbeltAdapter()
    return DirectAdapter()
