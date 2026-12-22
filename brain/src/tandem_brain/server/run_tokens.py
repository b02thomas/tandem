"""Per-run tokens for /mcp (CONTRACTS §4 + Phase 6 M27 T27.4 CLI approval metadata).

A harness run gets one token for exactly the tools it was given; the token opens nothing else (not the Bridge,
not senses), and ends with the run."""

import secrets
import threading
from collections.abc import Iterable
from contextvars import ContextVar
from typing import Any

# The run token of the /mcp call being served, set by the MCP layer, so a tool can find its run's scope (§18).
CURRENT_TOKEN: ContextVar[str | None] = ContextVar("tandem_current_token", default=None)


class RunTokens:
    def __init__(self) -> None:
        self._tools: dict[str, frozenset[str]] = {}
        self._scopes: dict[str, Any] = {}
        self._approvals: dict[str, frozenset[str]] = {}
        self._meta: dict[str, dict[str, str]] = {}
        self._profiles: dict[str, Any] = {}
        self._lock = threading.Lock()

    def mint(
        self,
        tools: Iterable[str],
        scope: Any = None,
        *,
        run_id: str = "",
        agent_id: str = "",
        approval_tools: Iterable[str] = (),
        profile: Any = None,
    ) -> str:
        token = secrets.token_hex(32)
        with self._lock:
            self._tools[token] = frozenset(tools)
            if scope is not None:
                self._scopes[token] = scope
            if approval_tools:
                self._approvals[token] = frozenset(approval_tools)
            if run_id or agent_id:
                self._meta[token] = {"run_id": run_id, "agent_id": agent_id}
            if profile is not None:
                self._profiles[token] = profile
        return token

    def profile_for(self, token: str | None) -> Any:
        """The agent's SandboxProfile the token was minted with, or None."""
        with self._lock:
            return self._profiles.get(token or "")

    def scope_for(self, token: str | None) -> Any:
        """The agent's file scope the token was minted with, or None (no scope, unknown or revoked token)."""
        with self._lock:
            return self._scopes.get(token or "")

    def tools_for(self, token: str | None) -> frozenset[str] | None:
        """The run's tools, or None for a token that was never minted or is revoked."""
        with self._lock:
            return self._tools.get(token or "")

    def approvals_for(self, token: str | None) -> frozenset[str]:
        with self._lock:
            return self._approvals.get(token or "", frozenset())

    def meta_for(self, token: str | None) -> dict[str, str]:
        with self._lock:
            return dict(self._meta.get(token or "", {}))

    def check(self, token: str | None, tool: str) -> bool:
        allowed = self.tools_for(token)
        return allowed is not None and tool in allowed

    def revoke(self, token: str) -> None:
        with self._lock:
            self._tools.pop(token, None)
            self._scopes.pop(token, None)
            self._approvals.pop(token, None)
            self._meta.pop(token, None)
