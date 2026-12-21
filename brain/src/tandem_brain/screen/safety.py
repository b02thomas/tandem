"""Freefall Safety Gate: Dry-run / Background / Drive modes, Esc×2 emergency stop, user-input pause,
and mandatory Approval-Card gating for send/delete/pay actions."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from typing import Any

VALID_MODES = ("dry_run", "background", "drive")

_RISKY_RE = re.compile(
    r"\b(send|senden|delete|löschen|remove|entfernen|trash|pay|bezahlen|purchase|kaufen|buy|checkout|transfer|überweisen|submit|abschicken|sign\s*out|log\s*out|abmelden|confirm\s+order|place\s+order)\b",
    re.IGNORECASE,
)

_BLOCKED_APPS_RE = re.compile(
    r"\b(1password|keychain\s*access|schlüsselbundverwaltung|passwords|passwörter|bitwarden|keepassxc|dashlane|lastpass)\b",
    re.IGNORECASE,
)


@dataclass
class SafetyDecision:
    allowed: bool
    mode: str
    risk: str
    requires_approval: bool
    dry_run: bool
    reason: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "allowed": self.allowed,
            "mode": self.mode,
            "risk": self.risk,
            "requires_approval": self.requires_approval,
            "dry_run": self.dry_run,
            "reason": self.reason,
        }


@dataclass
class SafetyGate:
    aborted: bool = False
    paused: bool = False
    _last_esc_at: float = 0.0
    _esc_window_sec: float = 1.0
    history: list[dict[str, Any]] = field(default_factory=list)

    def normalize_mode(self, mode: str | None) -> str:
        m = str(mode or "dry_run").strip().lower().replace("-", "_")
        if m == "live":
            return "drive"
        return m if m in VALID_MODES else "dry_run"

    def record_escape(self, now: float | None = None) -> bool:
        """Two Esc presses within 1 second immediately abort all screen actions."""
        ts = time.monotonic() if now is None else now
        if self._last_esc_at and (ts - self._last_esc_at) <= self._esc_window_sec:
            self.aborted = True
            self._last_esc_at = 0.0
            return True
        self._last_esc_at = ts
        return False

    def pause_on_user_input(self) -> None:
        """Touching the mouse or keyboard pauses active screen execution."""
        self.paused = True

    def reset(self) -> None:
        self.aborted = False
        self.paused = False
        self._last_esc_at = 0.0

    def is_risky(self, action: str, target_label: str = "", text: str = "") -> bool:
        combined = f"{action} {target_label} {text}".strip()
        return bool(_RISKY_RE.search(combined))

    def assess(
        self,
        *,
        action: str,
        target: str = "",
        target_label: str = "",
        text: str = "",
        mode: str = "dry_run",
        approved: bool = False,
        secure_field: bool = False,
    ) -> SafetyDecision:
        norm = self.normalize_mode(mode)
        if self.aborted:
            return SafetyDecision(False, norm, "blocked", False, norm == "dry_run", "Aborted by Esc×2 emergency stop.")
        if self.paused:
            return SafetyDecision(False, norm, "paused", False, norm == "dry_run", "Paused because user touched mouse/keyboard.")
        if _BLOCKED_APPS_RE.search(f"{target} {target_label}"):
            return SafetyDecision(False, norm, "blocked", False, norm == "dry_run", "Blocked: password managers and Keychain Access are strictly off-limits.")
        if secure_field and action in {"read", "inspect", "copy"}:
            return SafetyDecision(False, norm, "high", False, norm == "dry_run", "Password/secure fields are never read.")

        risky = self.is_risky(action, target_label, text)
        if risky and not approved:
            return SafetyDecision(
                allowed=False,
                mode=norm,
                risk="high",
                requires_approval=True,
                dry_run=norm == "dry_run",
                reason=f"Action '{action}' on '{target_label or text}' requires an Approval-Card before execution.",
            )
        if norm == "dry_run":
            return SafetyDecision(
                allowed=True,
                mode="dry_run",
                risk="high" if risky else "low",
                requires_approval=False,
                dry_run=True,
                reason="Dry-run mode: target resolved and previewed without clicking or typing.",
            )
        return SafetyDecision(
            allowed=True,
            mode=norm,
            risk="high" if risky else "low",
            requires_approval=False,
            dry_run=False,
            reason=f"Approved for {norm} execution.",
        )
