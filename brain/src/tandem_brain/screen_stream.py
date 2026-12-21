"""P5.07 Live Host-Screen safety seam (Watch-Only default, Human Takeover gated on unlocked host)."""

from __future__ import annotations

from collections.abc import Callable
import subprocess
import time
from typing import Any

from tandem_brain.errors import CommandError

STALE_INPUT_MAX_AGE_S = 2.0
VALID_MODES = frozenset({"watch_only", "takeover"})


def check_macos_unlocked() -> bool:
    """Best-effort check whether the macOS GUI session is unlocked. Fails closed (False)."""
    try:
        proc = subprocess.run(
            ["/usr/sbin/ioreg", "-n", "Root", "-d1", "-a"],
            capture_output=True,
            text=False,
            timeout=3,
            check=False,
        )
        if proc.returncode != 0:
            return False
        import plistlib
        data = plistlib.loads(proc.stdout)
        # ioreg returns dict or list of dicts; look for IOConsoleLocked in IOConsoleUsers.
        nodes = data if isinstance(data, list) else [data]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            users = node.get("IOConsoleUsers") or []
            for user in users:
                if isinstance(user, dict) and user.get("kCGSSessionOnConsoleKey"):
                    return not bool(user.get("CGSSessionScreenIsLocked", False))
        return False
    except Exception:
        return False


class HostScreenSession:
    """State machine enforcing Watch-Only default and no stale/locked remote input."""

    def __init__(
        self,
        *,
        enabled: bool = False,
        is_unlocked: Callable[[], bool] = check_macos_unlocked,
        clock: Callable[[], float] = time.time,
    ):
        self.enabled = bool(enabled)
        self.is_unlocked = is_unlocked
        self.clock = clock
        self.mode = "watch_only"
        self.controller_device: str | None = None
        self.last_input_at: float | None = None

    def set_enabled(self, enabled: bool) -> dict[str, Any]:
        self.enabled = bool(enabled)
        if not self.enabled:
            self.drop_takeover()
        return self.status()

    def set_mode(self, mode: str, *, device_id: str | None = None) -> dict[str, Any]:
        norm = str(mode or "").strip().lower()
        if norm not in VALID_MODES:
            raise CommandError("bad_args", f"Screen mode must be one of {sorted(VALID_MODES)}.")
        if norm == "watch_only":
            self.drop_takeover()
            return self.status()
        if not self.enabled:
            raise CommandError("screen_disabled", "Live Host-Screen is disabled in Host Settings.")
        if not self.is_unlocked():
            self.drop_takeover()
            raise CommandError("host_locked", "Human Takeover blocked: host screen is locked.")
        self.mode = "takeover"
        self.controller_device = device_id
        return self.status()

    def drop_takeover(self) -> None:
        self.mode = "watch_only"
        self.controller_device = None

    def validate_input(self, *, device_id: str | None, event_ts: float) -> dict[str, Any]:
        """Reject any input when disabled, watch-only, locked, wrong device, or stale."""
        if not self.enabled:
            raise CommandError("screen_disabled", "Live Host-Screen is disabled.")
        if self.mode != "takeover":
            raise CommandError("watch_only", "Screen is in Watch-Only mode; request takeover first.")
        if self.controller_device and device_id != self.controller_device:
            raise CommandError("forbidden", "Another device currently holds Human Takeover.")
        if not self.is_unlocked():
            self.drop_takeover()
            raise CommandError("host_locked", "Host screen locked; Human Takeover dropped.")
        age = self.clock() - float(event_ts)
        if age > STALE_INPUT_MAX_AGE_S or age < -1.0:
            raise CommandError("stale_input", "Dropped stale remote input event.")
        self.last_input_at = self.clock()
        return {"ok": True, "acceptedAt": self.last_input_at}

    def status(self) -> dict[str, Any]:
        unlocked = False
        try:
            unlocked = bool(self.is_unlocked())
        except Exception:
            unlocked = False
        if not unlocked and self.mode == "takeover":
            self.drop_takeover()
        return {
            "enabled": self.enabled,
            "mode": self.mode,
            "hostUnlocked": unlocked,
            "controllerDevice": self.controller_device,
            "transport": "tailnet-private",
        }
