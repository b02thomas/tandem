"""The calendar's week number: event rows store `wk` as whole weeks since Monday 7 December 2026, the week the UI
counts from (ui/pages/week.js weekOf). Every producer of `event` rows uses it, so the calendar page shows them."""

from __future__ import annotations

from datetime import date

WEEK_ZERO = date(2026, 12, 7)


def calendar_week(day: date) -> int:
    return (day - WEEK_ZERO).days // 7
