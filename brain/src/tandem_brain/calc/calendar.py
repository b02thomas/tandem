"""The calendar's week number: event rows store `wk` as whole weeks since Monday 7 December 2026, the week the UI
counts from (ui/pages/week.js weekOf). Every producer of `event` rows uses it, so the calendar page shows them."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

WEEK_ZERO = date(2026, 12, 7)


def event_date(row: dict[str, Any]) -> date:
    return WEEK_ZERO + timedelta(weeks=int(row["wk"]), days=int(row["day"]))


def calendar_week(day: date) -> int:
    return (day - WEEK_ZERO).days // 7
