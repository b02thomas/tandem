"""macOS Seatbelt (`sandbox-exec`) sandbox helpers for Coding Agents (Phase 8 M36 · T36.3)."""

from __future__ import annotations

from collections.abc import Sequence
import os
from pathlib import Path
import shutil
import sys

SANDBOX_MODES = ("seatbelt", "worktree", "direct")


def sandbox_exec_path() -> str | None:
    if sys.platform != "darwin":
        return None
    return shutil.which("sandbox-exec") or ("/usr/bin/sandbox-exec" if Path("/usr/bin/sandbox-exec").is_file() else None)


def _sbpl_quote(path: Path) -> str:
    return str(path.resolve()).replace("\\", "\\\\").replace('"', '\\"')


def build_seatbelt_profile(
    write_roots: Sequence[str | Path],
    *,
    read_roots: Sequence[str | Path] = (),
    allow_network: bool = False,
) -> str:
    """Build a conservative macOS Seatbelt SBPL profile for agent shell commands.

    - Permits writes ONLY under the allowed folder(s) + `/tmp`, `/private/tmp`, `/dev/null`.
    - Denies reading credential stores (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/Library/Keychains`).
    - Denies outbound network unless `allow_network=True`.
    """
    home = Path.home().resolve()
    allowed_writes = [Path("/tmp"), Path("/private/tmp")]
    for p in write_roots:
        allowed_writes.append(Path(p).expanduser())

    denied_secrets = [
        home / ".ssh",
        home / ".aws",
        home / ".gnupg",
        home / "Library" / "Keychains",
    ]

    lines = [
        "(version 1)",
        "(allow default)",
        "(deny file-write*)",
    ]
    lines.append('(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty"))')
    for root in allowed_writes:
        lines.append(f'(allow file-write* (subpath "{_sbpl_quote(root)}"))')
    for secret in denied_secrets:
        lines.append(f'(deny file-read* (subpath "{_sbpl_quote(secret)}"))')
        lines.append(f'(deny file-write* (subpath "{_sbpl_quote(secret)}"))')
    if read_roots:
        for rr in read_roots:
            lines.append(f'(allow file-read* (subpath "{_sbpl_quote(Path(rr).expanduser())}"))')
    if not allow_network:
        lines.append("(deny network-outbound)")
    return "\n".join(lines) + "\n"


def wrap_command(
    argv: list[str],
    *,
    mode: str = "direct",
    write_roots: Sequence[str | Path] = (),
    read_roots: Sequence[str | Path] = (),
    allow_network: bool = False,
) -> tuple[list[str], str]:
    """Return `(effective_argv, active_mode)`. Falls back to `worktree`/`direct` only when `sandbox-exec` is absent."""
    chosen = mode if mode in SANDBOX_MODES else "direct"
    if chosen != "seatbelt":
        return list(argv), chosen
    exe = sandbox_exec_path()
    if not exe or os.environ.get("TANDEM_DISABLE_SEATBELT") == "1":
        return list(argv), "worktree" if write_roots else "direct"
    profile = build_seatbelt_profile(write_roots, read_roots=read_roots, allow_network=allow_network)
    return [exe, "-p", profile, *argv], "seatbelt"
