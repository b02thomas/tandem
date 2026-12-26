"""/mcp: Tandem's tools as an MCP server for the CLI harnesses (CONTRACTS §4 + Phase 6 M27 T27.4 CLI approvals).

The HTTP layer (BearerAuth in app.py) lets only a known run token through. Here every message is checked against that
token's tool list: tools/list shows only the run's tools, and tools/call for any other tool is refused.
When an `approval_gate` is wired and a called tool is in the token's approval set, the call pauses for an
Approval-Card decision before executing."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Container, Iterable
from typing import Any

from tandem_brain import __version__
from tandem_brain.approval import ApprovedCall, running
from tandem_brain.cards.ask_bridge import approved_args
from tandem_brain.errors import CommandError
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens
from tandem_brain.tools.agents_tools import SPAWN_APPROVED, SPAWN_TOOL_NAMES, as_bool, spawn_needs_approval
from tandem_brain.tools.arguments import required_fields, without_nulls

INVALID_PARAMS = -32602
ApprovalGate = Callable[[str, str, str, dict[str, Any]], Awaitable[dict[str, Any]]]


VOICE_RUN = "voice"  # the run on cards of a live call; an agent cannot name a run on a card it prepares


class CliApprovalHub:
    """Bridges blocking MCP approval waits to Tandem's Approval-Cards (T27.4)."""

    def __init__(self, cards: Any, describe: Callable[[str, dict[str, Any], str], dict[str, Any] | None] | None = None, *,
                 timeout: float = 600.0, repeatable: Container[str] = ()):
        self.cards = cards
        self.repeatable = repeatable  # tools a card can run again by itself
        self.describe = describe
        self.timeout = timeout
        self._waiters: dict[str, tuple[asyncio.Event, dict[str, Any]]] = {}

    async def request(self, run_id: str, agent_id: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        asking = CURRENT_RUN.set(run_id)
        try:
            extra = (self.describe(tool, args, agent_id) if self.describe else None) or {}
        except CommandError as error:  # it could not work, so nobody is asked
            return {"approved": False, "reason": str(error)}
        finally:
            CURRENT_RUN.reset(asking)
        card_spec: dict[str, Any] = {
            "run": run_id,
            "agent": agent_id or "cli",
            "tool": tool,
            "kind": "action",
            "app": "tandem",
            "title": f"Approve {tool}",
            "goal": f"Agent {agent_id or 'cli'} wants to run {tool}",
            "why": f"Approval required before {tool} runs.",
            "cta": "Approve",
            **{k: v for k, v in extra.items() if k != "fields"},
        }
        card_spec["fields"] = {**(extra.get("fields") or {}), "mcp_approval": True, "args": args}
        card_id = self._left_open(run_id, tool, args) or self.cards.prepare(card_spec)
        event = asyncio.Event()
        box: dict[str, Any] = {"approved": False, "card_id": card_id}
        self._waiters[card_id] = (event, box)
        try:
            await asyncio.wait_for(event.wait(), timeout=self.timeout)
        except asyncio.TimeoutError:
            if not box["approved"]:
                return {"approved": False, "reason": "Nobody has decided yet. The Approval-Card is still open and the owner can approve it there. Do not call this again."}
        except asyncio.CancelledError as error:  # the CLI went away, maybe just as the owner approved
            if box.get("call"):
                box["call"].settle(error=error)
            raise
        finally:
            self._waiters.pop(card_id, None)
        return box

    def _left_open(self, run_id: str, tool: str, args: dict[str, Any]) -> str | None:
        """The card of the same call that the CLI stopped waiting for, so the owner never sees one action twice."""
        for card in self.cards.list({"status": "open", "run": run_id, "tool": tool}):
            fields = card.get("fields") or {}
            if card["id"] not in self._waiters and fields.get("mcp_approval") and fields.get("args") == args and not fields.get("outcome"):
                return card["id"]
        return None

    def call_for(self, card: dict[str, Any]) -> ApprovedCall:
        """No agent goes on after a live call, so there a card can always run its tool again."""
        own = card.get("tool") in self.repeatable
        return ApprovedCall(card, repeatable=own or card.get("run") == VOICE_RUN, claims=own)

    def approve(self, card: dict[str, Any]) -> Awaitable[str] | None:
        """Release the waiting call; the result is that call's outcome. None when no CLI waits for this card."""
        entry = self._waiters.get(str(card.get("id") or ""))
        if entry is None:
            return None
        call = entry[1]["call"] = self.call_for(card)
        self.resolve(card, approved=True)
        return call.wait()

    def resolve(self, card: dict[str, Any], *, approved: bool) -> bool:
        card_id = str(card.get("id") or "")
        entry = self._waiters.pop(card_id, None)
        if entry is None:
            return False
        event, box = entry
        box["approved"] = approved
        box["card"] = card
        event.set()
        return True


def _shown(result: Any) -> tuple[str, bool]:
    """`(text, whether it failed)` of a tools/call answer, which is already the wire dict here."""
    parts = result.get("content") if isinstance(result, dict) else getattr(result, "content", None)
    text = "\n".join(str(part.get("text") if isinstance(part, dict) else getattr(part, "text", "")) for part in parts or [])
    return text, bool(result.get("isError") if isinstance(result, dict) else getattr(result, "isError", False))


def bearer(request: Any) -> str | None:
    header = getattr(request, "headers", {}).get("authorization", "")
    return header[7:] if header.startswith("Bearer ") else None


def create_mcp(
    run_tokens: RunTokens,
    tools: Iterable[Callable[..., Any]],
    *,
    approval_gate: ApprovalGate | None = None,
) -> Any:
    from mcp.server import MCPServer
    from mcp.shared.exceptions import MCPError

    server = MCPServer(name="tandem", version=__version__)
    required = {}
    for fn in tools:
        server.add_tool(fn)
        required[fn.__name__] = required_fields(fn)

    async def scope_to_run(ctx, call_next):
        if ctx.request_id is None:  # notifications carry no tool
            return await call_next(ctx)
        token = bearer(ctx.request)
        allowed = run_tokens.tools_for(token)
        if allowed is None:
            raise MCPError(INVALID_PARAMS, "This run's token is not valid")
        spawn_approved = None
        verdict: dict[str, Any] = {}
        if ctx.method == "tools/call":
            params = ctx.params or {}
            name = params.get("name")
            if name not in allowed:
                raise MCPError(INVALID_PARAMS, f"The tool {name} is not allowed in this run")
            if params.get("arguments"):
                params["arguments"] = without_nulls(params["arguments"], required.get(name, frozenset()))
            args = dict(params.get("arguments") or {})
            meta = run_tokens.meta_for(token)
            if name in SPAWN_TOOL_NAMES and spawn_needs_approval(args):
                agent_id = meta.get("agent_id", "")
                if agent_id != "main":
                    token_scope = run_tokens.scope_for(token)
                    if as_bool(args.get("network")) and not getattr(token_scope, "network", False):
                        raise MCPError(INVALID_PARAMS, "scope_denied: Cannot create an agent with network access because this agent does not have network access")
                    if as_bool(args.get("terminal")) and not getattr(token_scope, "terminal", False):
                        raise MCPError(INVALID_PARAMS, "scope_denied: Cannot create an agent with terminal access because this agent does not have terminal access")
                if approval_gate is None:
                    raise MCPError(INVALID_PARAMS, "approval_required: Creating an agent with network or terminal access requires owner approval")
                verdict = await approval_gate(meta.get("run_id", ""), agent_id, str(name), args)
                if not verdict.get("approved"):
                    raise MCPError(INVALID_PARAMS, verdict.get("reason") or "The owner dismissed the Approval-Card. Nothing was done.")
                card_fields = ((verdict.get("card") or {}).get("fields") or {})
                if isinstance(card_fields, dict):
                    token_scope = run_tokens.scope_for(token) if agent_id != "main" else None
                    for key in ("network", "terminal", "worktree"):
                        if key in card_fields:
                            val = as_bool(card_fields[key])
                            if agent_id != "main" and key in ("network", "terminal") and val and not getattr(token_scope, key, False):
                                continue
                            params.setdefault("arguments", {})[key] = val
                spawn_approved = SPAWN_APPROVED.set(True)
            elif approval_gate is not None and name in run_tokens.approvals_for(token):
                verdict = await approval_gate(
                    meta.get("run_id", ""),
                    meta.get("agent_id", ""),
                    str(name),
                    args,
                )
                if not verdict.get("approved"):
                    raise MCPError(INVALID_PARAMS, verdict.get("reason") or "The owner dismissed the Approval-Card. Nothing was done.")
                if name in SPAWN_TOOL_NAMES:
                    spawn_approved = SPAWN_APPROVED.set(True)
        approval: ApprovedCall | None = verdict.get("call")
        if approval is not None:
            approval.take(str(approval.card.get("tool")))
            edited = approved_args(approval.card)
            if edited is not None:
                params["arguments"] = edited
        current = CURRENT_TOKEN.set(token)
        run_id = run_tokens.meta_for(token).get("run_id")
        current_run = CURRENT_RUN.set(run_id) if run_id else None
        try:
            with running(approval):
                result = await call_next(ctx)
            if approval is not None:
                text, failed = _shown(result)
                note = approval.settle(text, failed=failed)
                if note and isinstance(result, dict):
                    result = {**result, "content": [*(result.get("content") or []), {"type": "text", "text": note}]}
        finally:
            if spawn_approved is not None:
                SPAWN_APPROVED.reset(spawn_approved)
            CURRENT_TOKEN.reset(current)
            if current_run is not None:
                CURRENT_RUN.reset(current_run)
        if ctx.method == "tools/list":  # the result is already the wire dict here
            result["tools"] = [t for t in result["tools"] if t["name"] in allowed]
        return result

    server.middleware.append(scope_to_run)
    return server
