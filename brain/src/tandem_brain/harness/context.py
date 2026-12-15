"""The run whose tools are executing right now, so a tool can find the Approval-Card that released it."""

from contextvars import ContextVar

CURRENT_RUN: ContextVar[str | None] = ContextVar("tandem_current_run", default=None)
