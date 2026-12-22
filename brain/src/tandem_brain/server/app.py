"""The brain's HTTP and WebSocket server (CONTRACTS §1, §2).

HTTP: every request carries `Authorization: Bearer <token>`, else 401. `/mcp` takes a per-run token instead
(CONTRACTS §4): the launch token is not accepted there.
WebSocket `/bridge`: the first message is `{"token": ...}`; anything else closes the socket with 4401. After that,
`{id, cmd, args}` frames are answered with `{id, ok, result}` or `{id, ok: false, error: {code, message}}`, and
`{"event": ..., "data": ...}` frames from `events` go to every signed-in socket.
"""

import asyncio
import hmac
import inspect
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable, Mapping
from contextlib import asynccontextmanager
from typing import Any

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route, WebSocketRoute
from starlette.types import ASGIApp, Receive, Scope, Send
from starlette.websockets import WebSocket, WebSocketDisconnect

from tandem_brain import __version__
from tandem_brain.config import Config
from tandem_brain.errors import CommandError  # re-exported: commands raise it, _answer turns it into a reply
from tandem_brain.server.mcp import create_mcp
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.workspace import create_agent, load as load_workspace, watch as watch_workspace
from tandem_brain.workspace.onboarding import load_profile

log = logging.getLogger("tandem_brain.server")

Handler = Callable[[dict[str, Any]], Any | Awaitable[Any]]
EventSource = Callable[[], AsyncIterator[dict[str, Any]]]
UNAUTHORIZED = 4401
FIRST_MESSAGE_WAIT = 5.0  # seconds a new socket has to send the token before it is closed


def bearer_ok(header: str | None, token: str) -> bool:
    if not header or not header.startswith("Bearer "):
        return False
    return hmac.compare_digest(header[7:].encode(), token.encode())


MCP_PATHS = ("/mcp", "/mcp/")


class BearerAuth:
    """ASGI middleware: HTTP requests without the launch token get 401, and /mcp without a known run token. WebSockets
    check the launch token themselves (first message)."""

    def __init__(self, app: ASGIApp, token: str, run_tokens: RunTokens):
        self.app, self.token, self.run_tokens = app, token, run_tokens

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = dict(scope["headers"])
            auth = headers.get(b"authorization", b"").decode("latin-1") or None
            if scope["path"] in MCP_PATHS:
                ok = auth is not None and auth.startswith("Bearer ") and self.run_tokens.tools_for(auth[7:]) is not None
            else:
                ok = bearer_ok(auth, self.token)
            if not ok:
                await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                return
        await self.app(scope, receive, send)


async def _run(handler: Handler, args: dict[str, Any]) -> Any:
    result = handler(args)
    return await result if inspect.isawaitable(result) else result


def create_app(
    config: Config,
    commands: Mapping[str, Handler] | None = None,
    run_tokens: RunTokens | None = None,
    events: EventSource | None = None,
    publish_event: Callable[[str, dict[str, Any]], None] | None = None,
    tool_functions: Iterable[Callable[..., Any]] | None = None,
    harness: Any = None,
    scheduler: Any = None,
    memory: Any = None,
    voice: Any = None,
    approval_gate: Any = None,
) -> ASGIApp:
    """`events`, when given, is read for the app's lifetime; each event it yields goes to every signed-in socket."""
    run_tokens = run_tokens if run_tokens is not None else RunTokens()
    tool_list = tuple(tool_functions or ())
    mcp_state: dict[str, Any] = {
        "app": None,
        "requested": asyncio.Event(),
        "ready": asyncio.Event(),
        "error": None,
    }

    async def ensure_mcp_app() -> ASGIApp:
        if mcp_state["app"] is not None:
            return mcp_state["app"]
        mcp_state["requested"].set()
        await mcp_state["ready"].wait()
        if mcp_state["error"] is not None:
            raise mcp_state["error"]
        return mcp_state["app"]

    class _LazyMcpEndpoint:
        async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
            sub_app = await ensure_mcp_app()
            await sub_app(scope, receive, send)

    lazy_mcp = _LazyMcpEndpoint()

    table: dict[str, Handler] = dict(commands or {})
    # The brain's agents module registers the v2 commands (§18); these are the fallback without it.
    table.setdefault("agents.create", lambda args: create_agent(config.home, args))
    table.setdefault("agents.list", lambda _args: {"agents": load_workspace(config.home).agents})
    table["hello"] = lambda _args: {
        "version": __version__,
        "commands": sorted(table),
        "profile": table["workspace.profile"]({}) if "workspace.profile" in table else load_profile(config.home),
    }
    # Signed-in sockets, each with a lock so an event and a command's answer are never written at the same time.
    sockets: dict[WebSocket, asyncio.Lock] = {}

    async def send(ws: WebSocket, frame: dict[str, Any]) -> None:
        async with sockets[ws]:
            await ws.send_json(frame)

    async def broadcast(source: EventSource) -> None:
        try:
            async for event in source():
                for ws in list(sockets):
                    try:
                        await send(ws, event)
                    except Exception:  # a socket that closed meanwhile; its own loop removes it
                        log.debug("event not delivered to a closing socket")
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("events: the event source stopped")

    async def health(_request: Request) -> JSONResponse:
        return JSONResponse({"ok": True, "version": __version__})

    async def workspace_snapshot(_request: Request) -> JSONResponse:
        return JSONResponse(load_workspace(config.home).as_dict())

    async def memory_note(request: Request) -> JSONResponse:
        if memory is None:
            return JSONResponse({"error": "memory unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            ident = memory.note(body.get("text", ""), body.get("source", ""))
            return JSONResponse({"id": ident})
        except (ValueError, TypeError, CommandError) as error:
            return JSONResponse({"error": str(error) or "expected {text, source}"}, status_code=400)

    async def memory_recall(request: Request) -> JSONResponse:
        if memory is None:
            return JSONResponse({"error": "memory unavailable"}, status_code=503)
        query = request.query_params.get("q", "")
        scope = request.query_params.get("scope")
        try:
            return JSONResponse({"results": memory.recall(query, scope)})
        except CommandError as error:
            return JSONResponse({"error": str(error)}, status_code=400)

    async def voice_context(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        page = request.query_params.get("page")
        return JSONResponse(voice.context(active_page=page))

    async def voice_tool(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            result = await voice.execute_tool(body.get("name", ""), body.get("args"))
            return JSONResponse(result)
        except (ValueError, TypeError, CommandError) as error:
            code = 404 if isinstance(error, CommandError) and error.code == "unknown_tool" else 400
            return JSONResponse({"ok": False, "error": str(error) or "expected {name, args}"}, status_code=code)

    async def voice_turn(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            result = voice.record_turn(
                user=str(body.get("user") or ""),
                assistant=str(body.get("assistant") or ""),
                via=str(body.get("via") or "gemini-live"),
                session_id=str(body.get("sessionId") or "").strip() or None,
            )
            return JSONResponse(result)
        except (ValueError, TypeError, CommandError) as error:
            return JSONResponse({"ok": False, "error": str(error) or "expected {user, assistant}"}, status_code=400)

    async def voice_session_end(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            tasks = body.get("tasks")
            result = voice.end_session(
                session_id=str(body.get("sessionId") or ""),
                summary=str(body.get("summary") or "").strip() or None,
                tasks=[str(t) for t in tasks] if isinstance(tasks, list) else None,
                via=str(body.get("via") or "gemini-live"),
            )
            return JSONResponse(result)
        except (ValueError, TypeError, CommandError) as error:
            return JSONResponse({"ok": False, "error": str(error) or "expected {sessionId}"}, status_code=400)

    async def voice_chat(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            voice.on_owner()
            result = await voice.chat_turn(
                agent=str(body.get("agent") or "main"),
                text=str(body.get("text") or ""),
                via=str(body.get("via") or "voice"),
            )
            return JSONResponse(result)
        except (ValueError, TypeError, CommandError) as error:
            return JSONResponse({"ok": False, "error": str(error) or "expected {text}"}, status_code=400)

    async def voice_state_endpoint(request: Request) -> JSONResponse:
        if voice is None:
            return JSONResponse({"error": "voice bridge unavailable"}, status_code=503)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                raise ValueError
            state = str(body.get("state") or "")
            extra = {k: v for k, v in body.items() if k != "state"}
            return JSONResponse(voice.set_state(state, **extra))
        except (ValueError, TypeError, CommandError) as error:
            return JSONResponse({"ok": False, "error": str(error) or "expected {state}"}, status_code=400)

    async def bridge(ws: WebSocket) -> None:
        await ws.accept()
        try:
            try:
                first = await asyncio.wait_for(ws.receive_text(), FIRST_MESSAGE_WAIT)
                given = json.loads(first).get("token", "")
            except (TimeoutError, ValueError, AttributeError, KeyError):  # silent, not text, not JSON, not an object
                given = ""
            if not isinstance(given, str) or not hmac.compare_digest(given.encode(), config.token.encode()):
                await ws.close(code=UNAUTHORIZED)
                return
            sockets[ws] = asyncio.Lock()
            while True:
                try:
                    frame = json.loads(await ws.receive_text())
                except ValueError:
                    frame = None
                await send(ws, await _answer(frame))
        except WebSocketDisconnect:
            return
        finally:
            sockets.pop(ws, None)

    async def _answer(frame: Any) -> dict[str, Any]:
        # A frame that isn't {id, cmd, args} with args an object gets an error reply; the socket stays open.
        is_object = isinstance(frame, dict)
        rid = frame.get("id") if is_object else None
        if not is_object or not isinstance(frame.get("args"), dict | None):
            return {"id": rid, "ok": False, "error": {"code": "bad_frame", "message": "A frame is {id, cmd, args} with args an object"}}
        cmd, args = frame.get("cmd"), frame.get("args")
        handler = table.get(cmd) if isinstance(cmd, str) else None
        if handler is None:
            return {"id": rid, "ok": False, "error": {"code": "unknown_command", "message": f"No command {cmd}"}}
        try:
            return {"id": rid, "ok": True, "result": await _run(handler, args or {})}
        except CommandError as e:
            return {"id": rid, "ok": False, "error": {**e.data, "code": e.code, "message": str(e)}}
        except Exception as e:  # a command's bug is the caller's error reply, not a dropped connection
            log.exception("command %s failed", cmd)
            return {"id": rid, "ok": False, "error": {"code": "internal", "message": str(e)}}

    @asynccontextmanager
    async def lifespan(_app):
        pump = asyncio.create_task(broadcast(events)) if events else None
        watcher = None
        loop = asyncio.get_running_loop()
        if publish_event:
            watcher = watch_workspace(
                config.home,
                lambda snapshot: loop.call_soon_threadsafe(
                    publish_event, "workspace", {"agents": snapshot.agents, "harnesses": snapshot.harnesses}
                ),
            )
        warmup_task: asyncio.Task[None] | None = None
        mcp_runner_task: asyncio.Task[None] | None = None
        mcp_stop = asyncio.Event()

        async def _warmup_harness() -> None:
            if harness:
                try:
                    # Yield briefly so the first /health and /bridge handshake aren't blocked by langgraph imports.
                    await asyncio.sleep(0.05)
                    await harness.open()
                    if hasattr(harness, "recover_interrupted"):
                        await harness.recover_interrupted(getattr(voice, "store", None))
                except asyncio.CancelledError:
                    raise
                except Exception:
                    log.exception("harness: background open failed")

        async def _mcp_host() -> None:
            try:
                await mcp_state["requested"].wait()
                if mcp_stop.is_set():
                    return
                mcp_server = create_mcp(run_tokens, tool_list, approval_gate=approval_gate)
                sub_app = mcp_server.streamable_http_app(streamable_http_path="/mcp")
                async with mcp_server.session_manager.run():
                    mcp_state["app"] = sub_app
                    mcp_state["ready"].set()
                    await mcp_stop.wait()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                mcp_state["error"] = exc
                mcp_state["ready"].set()

        try:
            mcp_state["app"] = None
            mcp_state["error"] = None
            mcp_state["requested"] = asyncio.Event()
            mcp_state["ready"] = asyncio.Event()
            if memory:
                memory.import_legacy()
            if scheduler:
                scheduler.import_legacy_jobs()
                scheduler.bind_loop(loop)
                scheduler.start()
            mcp_runner_task = asyncio.create_task(_mcp_host())
            if harness:
                warmup_task = asyncio.create_task(_warmup_harness())
            yield
        finally:
            mcp_stop.set()
            mcp_state["requested"].set()
            if mcp_runner_task is not None:
                await asyncio.gather(mcp_runner_task, return_exceptions=True)
            if warmup_task is not None:
                warmup_task.cancel()
                await asyncio.gather(warmup_task, return_exceptions=True)
            mcp_state["app"] = None
            if scheduler:
                scheduler.stop()
            if watcher:
                watcher.stop()
            if pump:
                pump.cancel()
                await asyncio.gather(pump, return_exceptions=True)
            if harness:
                await harness.close()

    async def jobs_list(_request: Request) -> JSONResponse:
        store_ref = getattr(voice, "store", None)
        if store_ref is not None:
            runs = store_ref.read({"entity": "run"})
        elif "store.read" in table:
            runs = await _run(table["store.read"], {"entity": "run"})
        else:
            runs = []
        return JSONResponse({"ok": True, "jobs": runs})

    async def cards_list(_request: Request) -> JSONResponse:
        store_ref = getattr(voice, "store", None)
        if store_ref is not None:
            cards_rows = store_ref.read({"entity": "card"})
        elif "store.read" in table:
            cards_rows = await _run(table["store.read"], {"entity": "card"})
        else:
            cards_rows = []
        return JSONResponse({"ok": True, "cards": cards_rows})

    routes = [
        Route("/health", health),
        Route("/jobs", jobs_list),
        Route("/cards", cards_list),
        Route("/workspace/snapshot", workspace_snapshot),
        Route("/memory/note", memory_note, methods=["POST"]),
        Route("/memory/recall", memory_recall),
        Route("/voice/context", voice_context),
        Route("/voice/tool", voice_tool, methods=["POST"]),
        Route("/voice/turn", voice_turn, methods=["POST"]),
        Route("/voice/session/end", voice_session_end, methods=["POST"]),
        Route("/voice/chat", voice_chat, methods=["POST"]),
        Route("/voice/state", voice_state_endpoint, methods=["POST"]),
        WebSocketRoute("/bridge", bridge),
        Route("/mcp", lazy_mcp),
        Route("/mcp/", lazy_mcp),
    ]
    return BearerAuth(Starlette(routes=routes, lifespan=lifespan), config.token, run_tokens)
