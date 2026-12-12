"""Per-run tokens for /mcp (CONTRACTS §4). A harness run gets one token for exactly the tools it was given; the token
opens nothing else (not the Bridge, not senses), and ends with the run."""

import secrets
import threading
from collections.abc import Iterable


class RunTokens:
    def __init__(self) -> None:
        self._tools: dict[str, frozenset[str]] = {}
        self._lock = threading.Lock()

    def mint(self, tools: Iterable[str]) -> str:
        token = secrets.token_hex(32)
        with self._lock:
            self._tools[token] = frozenset(tools)
        return token

    def tools_for(self, token: str | None) -> frozenset[str] | None:
        """The run's tools, or None for a token that was never minted or is revoked."""
        with self._lock:
            return self._tools.get(token or "")

    def check(self, token: str | None, tool: str) -> bool:
        allowed = self.tools_for(token)
        return allowed is not None and tool in allowed

    def revoke(self, token: str) -> None:
        with self._lock:
            self._tools.pop(token, None)
