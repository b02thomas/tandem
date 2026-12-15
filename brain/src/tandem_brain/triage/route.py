"""Deterministic routing of triaged messages to Finance, Calendar, or a Project folder."""

from __future__ import annotations

from typing import Any

from tandem_brain.triage.score import score_message

FINANCE_KWS = ("rechnung", "invoice", "quittung", "receipt", "zahlung", "mwst", "iban", "fällig")
CALENDAR_KWS = ("termin", "meeting", "einladung", "invite", "calendar", "kalender", "zoom", "meet.google")


def route_message(
    message: dict[str, Any],
    *,
    rules: list[dict[str, Any]] | None = None,
    project_docs: dict[str, str] | None = None,
    thresholds: dict[str, int] | None = None,
) -> dict[str, Any]:
    scored = score_message(message, rules=rules, project_docs=project_docs, thresholds=thresholds)
    text = f"{message.get('subj') or message.get('subject') or ''} {message.get('body') or message.get('snip') or ''}".lower()

    if scored["ruleRoutes"]:
        destination = scored["ruleRoutes"][0]
    elif any(k in text for k in FINANCE_KWS):
        destination = "finance"
    elif any(k in text for k in CALENDAR_KWS):
        destination = "calendar"
    elif scored["project"]:
        destination = f"project:{scored['project']}"
    else:
        destination = "inbox"

    return {**scored, "route": destination}
