"""What stands between the model and every tool call of a Deep Agents run (Phase 10, T41.2): approvals, fields sent as
null, repeated calls, retries and errors. The main agent and its built-in helper get the same list."""

from __future__ import annotations

import json
import logging
from collections.abc import Mapping, Sequence
from typing import Any

import httpx
from langchain.agents.middleware import AgentMiddleware, HumanInTheLoopMiddleware, ToolErrorMiddleware, ToolRetryMiddleware
from langchain_core.messages import ToolMessage
from langgraph.errors import GraphBubbleUp

from tandem_brain.approval import OFFERED, running
from tandem_brain.consent import COMMANDS, DELETES, needs_yes
from tandem_brain.errors import CommandError
from tandem_brain.tools.agents_tools import SPAWN_APPROVED, SPAWN_TOOL_NAMES, can_request_spawn, spawn_needs_approval
from tandem_brain.tools.arguments import without_nulls
from tandem_brain.tools.mail import PROVIDERS, WRITE_TOOLS

log = logging.getLogger(__name__)

TRANSIENT = (httpx.TransportError, ConnectionError, TimeoutError)
RETRY_DELAY = 0.5
# Only calls that change nothing may run again by themselves. A tool missing here is never retried.
RETRY_READS = frozenset({"mail_accounts", "web_fetch", "web_search"} | (PROVIDERS.keys() - WRITE_TOOLS))
# These read something that changes by itself, so asking again is not a loop.
LIVE_READS = frozenset({"agent_status", "agent_read_output", "browser_read_page", "screen_find", "screen_check", "screen_windows"})
SAME_RESULT_LIMIT = 2
# A crash may have cut these short, and doing them again changes nothing. Any other call is asked about first, also
# mail_draft: it sends nothing, but a second time it leaves a second draft in the mailbox.
SAFE_AGAIN = (RETRY_READS - {"mail_draft"}) | LIVE_READS | {
    "calendar_free", "calendar_read", "doc_read", "glob", "grep", "ls", "read_file", "tasks_list",
    "workspace_list_cards", "workspace_list_projects", "workspace_list_runs", "workspace_list_updates", "workspace_search_files",
}


def _key(call: Mapping[str, Any]) -> str:
    args = {name: value for name, value in (call.get("args") or {}).items() if value is not None}
    return json.dumps([call.get("name"), args], sort_keys=True, default=str)


def _failed(message: ToolMessage) -> bool:
    return message.status == "error" or str(message.content).startswith("Error")


def _repeat(call: Mapping[str, Any], messages: Sequence[Any]) -> str | None:
    """Why this call would only repeat an earlier one since the user's last message; None when it may run. Another call
    that worked in between may have changed something, so counting starts again there."""
    results = {message.tool_call_id: message for message in messages if isinstance(message, ToolMessage)}
    key, same = _key(call), []
    for message in reversed(messages):
        if getattr(message, "type", None) == "human":
            break
        for earlier in reversed(getattr(message, "tool_calls", None) or ()):
            result = results.get(earlier.get("id"))
            if result is None:
                continue
            if _key(earlier) == key:
                same.append(result)
            elif not _failed(result):
                return _verdict(call, same)
    return _verdict(call, same)


def _verdict(call: Mapping[str, Any], same: Sequence[ToolMessage]) -> str | None:
    if same and _failed(same[0]):
        return "This exact call already failed, so it was not run again. Correct the input or use a different tool."
    if call["name"] not in LIVE_READS and len(same) >= SAME_RESULT_LIMIT and len({str(result.content) for result in same}) == 1:
        return "This exact call already gave the same result, so it was not run again. Use that result or take a different step."
    return None


class ToolGuard(AgentMiddleware):
    def __init__(
        self,
        approved: Sequence[str] = (),
        *,
        scope: Any = None,
        confined: bool = False,
    ):
        super().__init__()
        self._approved = frozenset(approved)  # the user decides about each of these calls, also about a repeated one
        self._scope = scope
        self._confined = confined

    async def awrap_tool_call(self, request: Any, handler: Any) -> Any:
        call = request.tool_call
        name = call["name"]
        args = call.get("args") or {}
        spawn_gated = name in SPAWN_TOOL_NAMES and (
            name in self._approved or can_request_spawn(args, scope=self._scope, confined=self._confined)
        )
        asked = name in self._approved or spawn_gated or needs_yes(name, args)
        if not asked and (reason := _repeat(call, request.state.get("messages", ()))):
            return ToolMessage(content=reason, name=name, tool_call_id=call["id"], status="error")
        if request.tool is not None:
            required = request.tool.get_input_schema().model_json_schema().get("required", ())
            request = request.override(tool_call={**call, "args": without_nulls(args, required)})
        # HumanInTheLoopMiddleware runs strictly outside ToolGuard, so reaching here on a gated spawn call means
        # the owner explicitly approved it. Mark this single invocation approved for agent.spawn's own check.
        grant_token = SPAWN_APPROVED.set(True) if (spawn_gated and spawn_needs_approval(args)) else None
        offered = OFFERED.get()
        approval = offered if asked and offered is not None and offered.take(name) else None
        try:
            with running(approval, pauses=(GraphBubbleUp,)):
                result = await handler(request)
            if approval is not None and isinstance(result, ToolMessage):
                note = approval.settle(str(result.content), failed=_failed(result))
                if note:
                    result = result.model_copy(update={"content": f"{result.content}\n{note}"})
            elif approval is not None:
                approval.settle("Completed.")
            return result
        finally:
            if grant_token is not None:
                SPAWN_APPROVED.reset(grant_token)


def _explain(error: Exception, request: Any) -> str | None:
    if isinstance(error, GraphBubbleUp):
        return None  # an approval question, not a failure
    if isinstance(error, CommandError):
        return f"Error: {error}"
    name = request.tool_call["name"]
    log.warning("Tool %s failed: %s", name, type(error).__name__)  # the text may hold private data
    if name in RETRY_READS:
        return "Error: the service could not be reached. Nothing was read; this is not an empty result."
    return "Error: the tool stopped unexpectedly. It may have already done part of the work: check the current state before trying again."


def tool_middleware(approved: Sequence[str], *, scope: Any = None, confined: bool = False) -> list[AgentMiddleware]:
    """A fresh list per agent, outermost first."""
    interrupt_on: dict[str, Any] = dict.fromkeys(approved, True)
    # T42.5: spawning an agent with network or terminal always needs owner approval (unless refused for escalation).
    spawn_config = {
        "allowed_decisions": ["approve", "reject"],
        "when": lambda req: can_request_spawn(req.tool_call.get("args"), scope=scope, confined=confined),
    }
    for spawn_name in SPAWN_TOOL_NAMES:
        interrupt_on.setdefault(spawn_name, spawn_config)
    consent_config = {"allowed_decisions": ["approve", "reject"], "when": lambda req: needs_yes(req.tool_call["name"], req.tool_call.get("args"))}
    for consent_name in COMMANDS | DELETES.keys():
        interrupt_on.setdefault(consent_name, consent_config)
    return [
        HumanInTheLoopMiddleware(interrupt_on=interrupt_on, interrupt_mode="per_call"),
        ToolGuard(approved, scope=scope, confined=confined),
        ToolErrorMiddleware(_explain),
        ToolRetryMiddleware(tools=sorted(RETRY_READS), max_retries=2, retry_on=TRANSIENT, on_failure="error", initial_delay=RETRY_DELAY),
    ]
