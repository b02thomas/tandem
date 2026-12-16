"""/mcp: Tandem's tools as an MCP server for the CLI harnesses (CONTRACTS §4).

The HTTP layer (BearerAuth in app.py) lets only a known run token through. Here every message is checked against that
token's tool list: tools/list shows only the run's tools, and tools/call for any other tool is refused."""

from collections.abc import Callable, Iterable
from typing import Any

from mcp.server import MCPServer
from mcp.shared.exceptions import MCPError

from tandem_brain import __version__
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens

INVALID_PARAMS = -32602


def bearer(request: Any) -> str | None:
    header = getattr(request, "headers", {}).get("authorization", "")
    return header[7:] if header.startswith("Bearer ") else None


def create_mcp(run_tokens: RunTokens, tools: Iterable[Callable[..., Any]]) -> MCPServer:
    server = MCPServer(name="tandem", version=__version__)
    for fn in tools:
        server.add_tool(fn)

    async def scope_to_run(ctx, call_next):
        if ctx.request_id is None:  # notifications carry no tool
            return await call_next(ctx)
        allowed = run_tokens.tools_for(bearer(ctx.request))
        if allowed is None:
            raise MCPError(INVALID_PARAMS, "This run's token is not valid")
        if ctx.method == "tools/call":
            name = (ctx.params or {}).get("name")
            if name not in allowed:
                raise MCPError(INVALID_PARAMS, f"The tool {name} is not allowed in this run")
        current = CURRENT_TOKEN.set(bearer(ctx.request))
        try:
            result = await call_next(ctx)
        finally:
            CURRENT_TOKEN.reset(current)
        if ctx.method == "tools/list":  # the result is already the wire dict here
            result["tools"] = [t for t in result["tools"] if t["name"] in allowed]
        return result

    server.middleware.append(scope_to_run)
    return server
