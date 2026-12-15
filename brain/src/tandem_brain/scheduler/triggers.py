"""Event Triggers (Phase 2 M16 T16.6): route incoming mail/invoice/calendar events to ICM CONTEXT.md routes."""

from __future__ import annotations

from collections.abc import Callable
import inspect
from typing import Any

DEFAULT_ROUTES: dict[str, str] = {
    "mail.new": "inbox-triage",
    "invoice.new": "invoice-capture",
    "calendar.changed": "calendar-prep",
    "morning.brief": "daily-brief",
    "fitness.weekly": "weekly-fitness-review",
}


class EventTriggers:
    def __init__(self, routes: dict[str, str] | None = None):
        self.routes = {**DEFAULT_ROUTES, **(routes or {})}
        self._listeners: dict[str, list[Callable[[dict[str, Any]], Any]]] = {}

    def on(self, event_name: str, handler: Callable[[dict[str, Any]], Any]) -> None:
        self._listeners.setdefault(event_name, []).append(handler)

    def workflow_for(self, event_name: str) -> str | None:
        return self.routes.get(event_name)

    async def emit(self, event_name: str, payload: dict[str, Any]) -> dict[str, Any]:
        workflow = self.workflow_for(event_name)
        results = []
        for fn in self._listeners.get(event_name, ()):
            res = fn(payload)
            if inspect.isawaitable(res):
                res = await res
            results.append(res)
        return {"event": event_name, "workflow": workflow, "handled": len(results), "results": results}
