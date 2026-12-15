"""Context & Presence Middleware (Phase 2 M16 T16.6):
- ContextMiddleware injects the active workspace view & selection into agent prompts.
- PresenceMiddleware enforces Active / Focus / Away / DND notification and proactive-run gating."""

from __future__ import annotations

from typing import Any

PRESENCE_MODES = frozenset({"active", "focus", "away", "dnd"})


class ContextMiddleware:
    def __init__(self):
        self.active_view: str = "home"
        self.selection: str | None = None

    def update(self, *, active_view: str | None = None, selection: str | None = None) -> dict[str, Any]:
        if isinstance(active_view, str) and active_view.strip():
            self.active_view = active_view.strip()
        self.selection = selection.strip() if isinstance(selection, str) and selection.strip() else None
        return {"activeView": self.active_view, "selection": self.selection}

    def inject(self, prompt: str) -> str:
        ctx = f"[Workspace Context: view={self.active_view}" + (f", selection={self.selection}" if self.selection else "") + "]"
        return f"{ctx}\n{prompt}"


class PresenceMiddleware:
    def __init__(self, mode: str = "active"):
        self.mode = mode if mode in PRESENCE_MODES else "active"

    def set_mode(self, mode: str) -> str:
        norm = str(mode or "active").strip().lower()
        if norm in PRESENCE_MODES:
            self.mode = norm
        return self.mode

    def allow_notification(self, *, urgent: bool = False) -> bool:
        if self.mode == "dnd":
            return False
        if self.mode == "focus":
            return urgent
        return True

    def allow_proactive(self) -> bool:
        return self.mode in {"active", "away"}
