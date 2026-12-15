"""Approval interrupts of agent runs become Approval-Cards.

A tool listed in `_config/approvals.md` parks its run with an `ask`. The card created here is that ask made visible
in Ready: Send resumes the run (an edited draft becomes the tool's edited arguments), Dismiss rejects it.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from typing import Any

from tandem_brain.errors import CommandError

Describe = Callable[[str, dict[str, Any]], dict[str, Any] | None]


def card_id_for(run_id: str, ask_id: str) -> str:
    return "c_ask_" + hashlib.sha1(f"{run_id}:{ask_id}".encode()).hexdigest()[:12]


def ask_to_card(cards: Any, describe: Describe | None = None) -> Callable[[dict[str, Any]], None]:
    def handle(event: dict[str, Any]) -> None:
        if event.get("kind") != "ask" or not isinstance(event.get("runId"), str):
            return
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        tool = str(data.get("tool") or "")
        args = data.get("args") if isinstance(data.get("args"), dict) else {}
        extra = (describe(tool, args) if describe else None) or {}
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


async def _parked(harness: Any, card: dict[str, Any]) -> Any:
    run_id = card.get("run")
    if not isinstance(run_id, str) or not run_id:
        raise RuntimeError("The approval card has no parked run id")
    run = harness.runs.get(run_id) or await harness.restore(run_id)
    if not run.ask:
        raise RuntimeError("The parked run has no pending approval")
    return run


def _decision(card: dict[str, Any]) -> str | dict[str, Any]:
    fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
    args = fields.get("args")
    if isinstance(args, dict) and card.get("tool"):
        draft_arg = fields.get("draft_arg")
        if draft_arg and isinstance(card.get("draft"), str) and card["draft"] != args.get(draft_arg):
            return {"type": "edit", "edited_action": {"name": card["tool"], "args": {**args, draft_arg: card["draft"]}}}
        return "yes"
    edited_action = fields.get("edited_action")
    if edited_action is None and isinstance(card.get("draft"), str):
        edited_action = {"draft": card["draft"]}
    return {"type": "edit", "edited_action": edited_action} if edited_action is not None else "yes"


async def resume_from_card(harness: Any, card: dict[str, Any]) -> dict[str, Any]:
    """Send: answer the parked ask and wait for the run's result, which becomes the card's outcome."""
    run = await _parked(harness, card)
    await run.answer(run.ask["askId"], _decision(card))
    result = None
    async for event in run.events():
        if event.get("kind") == "result":
            result = event.get("data")
    if isinstance(result, dict) and result.get("status") == "failed":
        raise RuntimeError(result.get("error") or "The approved run failed")
    return result or {"status": run.state}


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
