"""One approval releases exactly one tool call, and that call's outcome goes back to its Approval-Card.

The card waits on an `ApprovedCall`. Whoever starts the tool (ToolGuard for Tandem's agents, /mcp for CLI agents, the
card itself on a second try) runs it inside `running(call)`. A tool that writes to a provider takes the approval with
`claim(tool)`, which also tells a clean failure from an outcome nobody knows."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
import re
from typing import Any

from tandem_brain.errors import CommandError

# The provider may have carried the action out although no answer came back.
UNCLEAR_CODES = frozenset({"outcome_unknown", "partly_done", "uncertain_action"})

OFFERED: ContextVar[ApprovedCall | None] = ContextVar("tandem_offered_approval", default=None)
_RUNNING: ContextVar[ApprovedCall | None] = ContextVar("tandem_running_approval", default=None)


class CallFailed(RuntimeError):
    """`state`: `failed` (nothing was done) or `unclear`. `repeatable`: whether the card itself can run it again.
    `code`: the error's code, so the window can say the reason in the owner's language."""

    def __init__(self, state: str, reason: str, *, repeatable: bool = True, code: str = ""):
        super().__init__(reason)
        self.state, self.repeatable, self.code = state, repeatable, code


def failure_state(error: BaseException) -> str:
    if isinstance(error, CallFailed):
        return error.state
    return "unclear" if isinstance(error, CommandError) and error.code in UNCLEAR_CODES else "failed"


def _same_name(name: Any) -> str:
    """Models see `calendar_update` where the tool is `calendar.update`."""
    return re.sub(r"[^a-zA-Z0-9]", "_", str(name or ""))


class ApprovedCall:
    def __init__(self, card: dict[str, Any], *, repeatable: bool = False, claims: bool | None = None):
        """`claims`: the tool takes its approval with `claim`, so it is known whether it had begun to write."""
        self.card, self.repeatable = card, repeatable
        self.claims = repeatable if claims is None else claims
        self.error: BaseException | None = None  # what the tool itself raised, before anybody turned it into text
        self.taken = self.claimed = False
        self._outcome: tuple[str, str] | None = None
        self._settled = asyncio.Event()

    def take(self, tool: str) -> bool:
        """The one call this approval is for; every later call needs its own."""
        if self.taken or _same_name(tool) != _same_name(self.card.get("tool")):
            return False
        self.taken = True
        return True

    def settle(self, text: str = "", *, failed: bool = False, error: BaseException | None = None) -> str | None:
        """Record how the call ended. Returns what the agent has to know on top of the tool's own answer."""
        if self._outcome is None:
            cause = self.error or error
            if cause is None and not failed:
                self._outcome = ("done", text)
            else:
                stopped = isinstance(error, asyncio.CancelledError)
                began = self.claimed or (self.taken and not self.claims)
                broke = self.error or (error if self.repeatable and not self.claims else None)
                unknown = broke is not None and (not isinstance(broke, CommandError) or broke.code in UNCLEAR_CODES)
                if isinstance(cause, CommandError):
                    reason = str(cause)
                elif stopped:
                    reason = "Der Lauf wurde währenddessen beendet." if began else "Der Lauf endete, bevor die Aktion begann."
                else:
                    reason = text.removeprefix("Error:").strip() or f"Unerwarteter Fehler ({type(cause).__name__})"
                self._outcome = ("unclear" if began and (stopped or unknown) else "failed", reason)
            self._settled.set()
        state = self._outcome[0]
        if state == "done" or not self.repeatable:
            return None
        if state == "unclear":
            return "It is not known whether this was carried out. The Approval-Card now asks the owner. Do not call this again."
        return "Nothing was done. The Approval-Card is open again with this reason, so the owner can retry it there. Do not call this again."

    async def wait(self) -> str:
        await self._settled.wait()
        assert self._outcome is not None
        state, text = self._outcome
        if state != "done":
            raise CallFailed(state, text, repeatable=self.repeatable, code=getattr(self.error, "code", ""))
        return text


@contextmanager
def running(call: ApprovedCall | None, *, pauses: tuple[type[BaseException], ...] = ()) -> Iterator[None]:
    """`pauses`: what a call raises to ask something itself; it goes on later, so it has not ended."""
    token = _RUNNING.set(call)
    try:
        yield
    except BaseException as error:
        if call is not None and isinstance(error, pauses):
            call.taken = False
        elif call is not None:
            call.settle(error=error)
        raise
    finally:
        _RUNNING.reset(token)


def is_approved(tool: str) -> bool:
    """Whether an approval released this very call and nothing has used it yet."""
    call = _RUNNING.get()
    return call is not None and not call.claimed and _same_name(call.card.get("tool")) == _same_name(tool)


@contextmanager
def claim(tool: str) -> Iterator[dict[str, Any]]:
    """The card that released this very call. Without one nothing may be written."""
    call = _RUNNING.get()
    if call is None or not is_approved(tool):
        raise CommandError("not_approved", f"{tool} only runs from an approved Approval-Card")
    call.claimed = True
    try:
        yield call.card
    except BaseException as error:
        call.error = error
        raise
