"""Approval interrupts of agent runs become Approval-Cards.

A tool listed in `config/approvals.md` parks its run with an `ask`. The card created here is that ask made visible
in Ready: Send resumes the run (an edited draft becomes the tool's edited arguments), Dismiss rejects it. The card then
waits for its own tool call, not for the rest of the run.
"""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import logging
from collections.abc import Callable, Mapping
from typing import Any

from tandem_brain.approval import ApprovedCall, CallFailed, running
from tandem_brain.errors import CommandError

log = logging.getLogger(__name__)

Describe = Callable[[str, dict[str, Any], str], dict[str, Any] | None]  # tool, arguments, agent


def card_id_for(run_id: str, ask_id: str) -> str:
    return "c_ask_" + hashlib.sha1(f"{run_id}:{ask_id}".encode()).hexdigest()[:12]


def ask_to_card(cards: Any, describe: Describe | None = None, refuse: Callable[[dict[str, Any], str], Any] | None = None) -> Callable[[dict[str, Any]], None]:
    """`describe` may raise when the call cannot work; then nobody is asked and `refuse(event, reason)` tells the agent."""

    def handle(event: dict[str, Any]) -> None:
        if event.get("kind") != "ask" or not isinstance(event.get("runId"), str):
            return
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        tool = str(data.get("tool") or "")
        args = data.get("args") if isinstance(data.get("args"), dict) else {}
        try:
            extra = (describe(tool, args, str(event.get("agent") or "main")) if describe else None) or {}
        except CommandError as error:
            if refuse is None:
                raise
            refuse(event, str(error))
            return
        card = {
            "id": card_id_for(event["runId"], str(data.get("askId") or "")),
            "run": event["runId"],
            "agent": event.get("agent") or "main",
            "tool": tool,
            "kind": "action",
            "app": "tandem",
            "title": f"Approve {tool}",
            "goal": f"Agent {event.get('agent') or 'main'} wants to run {tool}",
            "why": str(data.get("question") or ""),
            "cta": "Approve",
            **{key: value for key, value in extra.items() if key != "fields"},
        }
        card["fields"] = {**(extra.get("fields") or {}), "ask_id": data.get("askId"), "args": args}
        try:
            cards.prepare(card)
        except CommandError as error:
            if error.code != "already_exists":
                raise

    return handle


async def refuse_ask(harness: Any, event: dict[str, Any], why: str) -> None:
    """Answer an ask without the owner: the call could not have worked."""
    run = harness.runs[event["runId"]]
    if run._task is not None:
        await asyncio.wait({run._task})  # the ask is announced from inside it
    try:
        await run.answer(event["data"]["askId"], {"type": "reject", "message": f"Error: {why}. Nothing was done."})
    except CommandError:
        log.info("run %s no longer waits for this answer", run.id)


async def _parked(harness: Any, card: dict[str, Any]) -> Any:
    run_id = card.get("run")
    if not isinstance(run_id, str) or not run_id:
        raise RuntimeError("The approval card has no parked run id")
    run = harness.runs.get(run_id) or await harness.restore(run_id)
    if not run.ask:
        raise RuntimeError("The parked run has no pending approval")
    return run


def approved_args(card: dict[str, Any]) -> dict[str, Any] | None:
    """The call's arguments with the owner's edits; None for a card that does not hold any. `pinned` is what the card
    showed for something the agent left open, `editable` names the arguments the card lets the owner change. An argument
    sent as null was left open too, as everywhere else in Tandem: a tool that checks its arguments would refuse it."""
    fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
    args, draft_arg = fields.get("args"), fields.get("draft_arg")
    if not isinstance(args, dict):
        return None
    edits = {key: value for key, value in (fields.get("edited_args") or {}).items() if key in (fields.get("editable") or ())}
    draft = {draft_arg: card["draft"]} if draft_arg and isinstance(card.get("draft"), str) else {}
    return _given({**args, **(fields.get("pinned") or {}), **edits, **draft})


def _given(args: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in args.items() if value is not None}


def _decision(card: dict[str, Any]) -> str | dict[str, Any]:
    fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
    if isinstance(fields.get("args"), dict):
        fields = {**fields, "args": _given(fields["args"])}
    args = approved_args(card)
    if args is not None and card.get("tool"):
        return "yes" if args == fields["args"] else {"type": "edit", "edited_action": {"name": card["tool"], "args": args}}
    edited_action = fields.get("edited_action")
    if edited_action is None and isinstance(card.get("draft"), str):
        edited_action = {"draft": card["draft"]}
    return {"type": "edit", "edited_action": edited_action} if edited_action is not None else "yes"


async def _asking(harness: Any, card: dict[str, Any]) -> Any:
    """The run, while it still waits for the answer to this very card."""
    fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
    if fields.get("mcp_approval"):  # asked by a CLI agent over /mcp
        return None
    try:
        run = harness.runs.get(card["run"]) or await harness.restore(card["run"])
    except CommandError as error:
        if error.code in {"not_found", "run_not_waiting"}:
            return None
        raise  # it may still wait: the card has to say why this try failed
    if not run.ask:
        return None
    if fields.get("ask_id") is None:
        return None if fields.get("outcome") else run
    return run if fields["ask_id"] == run.ask.get("askId") else None


async def resume_from_card(harness: Any, card: dict[str, Any], *, retry: Mapping[str, Callable[..., Any]] | None = None) -> str:
    """Send: answer the parked ask and wait for the outcome of the approved call. When the agent has moved on, a tool
    in `retry` runs straight from the card, with the arguments the owner sees there."""
    if not isinstance(card.get("run"), str) or not card["run"]:
        raise RuntimeError("The approval card has no parked run id")
    tool = (retry or {}).get(str(card.get("tool")))
    call = ApprovedCall(card, repeatable=tool is not None)
    run = await _asking(harness, card)
    if run is not None:
        await run.answer(run.ask["askId"], _decision(card), approval=call)
        return await call.wait()
    if tool is None or approved_args(card) is None:
        raise CallFailed("failed", "Der Agent wartet nicht mehr auf diese Freigabe.", repeatable=False)
    return await run_from_card(card, tool, call)


def _not_done(result: Any) -> str:
    """Why a tool that answered did nothing, or "" when it did its job."""
    if not isinstance(result, dict):
        return ""
    if result.get("status") == "not_connected":
        return "not connected"
    if result.get("error") or result.get("ok") is False:
        return str(result.get("error") or "it did not work")
    return ""


async def run_from_card(card: dict[str, Any], tool: Callable[..., Any], call: ApprovedCall | None = None) -> str:
    """Carry the approved call out right here, with the arguments the owner sees on the card."""
    call = call or ApprovedCall(card, repeatable=True)
    call.take(str(card.get("tool")))
    args = approved_args(card) or {}
    try:
        with running(call):
            result = tool(**args)
            result = await result if inspect.isawaitable(result) else result
            why = _not_done(result)
            call.settle(why or str(result), failed=bool(why))
    except Exception:
        pass  # running() has recorded it; wait() tells it the way a first try does
    return await call.wait()


async def reject_from_card(harness: Any, card: dict[str, Any]) -> None:
    """Dismiss: reject the parked ask so the agent continues without the action."""
    try:
        run = await _parked(harness, card)
    except (RuntimeError, CommandError):
        return
    ask_id = (card.get("fields") or {}).get("ask_id") or run.ask.get("askId")
    if run.ask.get("askId") != ask_id:
        return
    await run.answer(ask_id, {"type": "reject", "message": "The owner dismissed the Approval-Card. Nothing was done; do not retry."})
