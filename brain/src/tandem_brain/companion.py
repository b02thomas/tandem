"""Opt-in local companion for a dedicated Mac host. Does not publish any ports outside loopback."""
import argparse
import asyncio
from contextlib import ExitStack
import hmac
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import tempfile
import time
from typing import Any
from urllib.parse import urlparse

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from starlette.routing import Route, WebSocketRoute
from starlette.websockets import WebSocket, WebSocketDisconnect
import websockets

from tandem_brain.errors import CommandError
from tandem_brain.remote_host import DEFAULT_REMOTE_PORT, RemoteDevices, assert_loopback
from tandem_brain.screen_stream import HostScreenSession

SESSION_COOKIE = "tandem_session"
UNAUTHORIZED_WS = 4401
REMOTE_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "connect-src 'self' ws: wss:; "
    "frame-ancestors 'none'; "
    "base-uri 'none'"
)
COMPANION_CSP = (
    "default-src 'none'; "
    "script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'none'"
)


def _is_https(request_or_ws: Any) -> bool:
    proto = request_or_ws.headers.get("x-forwarded-proto", "").lower()
    if proto == "https":
        return True
    return getattr(request_or_ws.url, "scheme", "") in ("https", "wss")


def _extract_bearer(headers: Any) -> str:
    auth = headers.get("authorization", "")
    if auth.startswith("Bearer "):
        return auth[7:].strip()
    return ""


def _resolve_ui_dir(app_path: Path | None = None, explicit: Path | None = None) -> Path | None:
    candidates: list[Path] = []
    if explicit:
        candidates.append(explicit)
    if app_path:
        candidates.append(app_path / "Contents" / "Resources" / "ui")
    # Dev checkout fallback: brain/src/tandem_brain/companion.py -> repo/ui
    candidates.append(Path(__file__).resolve().parents[3] / "ui")
    for path in candidates:
        if (path / "index.html").is_file() and (path / "main.js").is_file():
            return path.resolve()
    return None


def _brain_ws_url(brain_http: str) -> str:
    parsed = urlparse(brain_http)
    scheme = "wss" if parsed.scheme == "https" else "ws"
    return f"{scheme}://{parsed.netloc}/bridge"


def gateway(
    brain: str,
    token: str,
    pairing: str,
    *,
    workers_ready=lambda: True,
    devices: RemoteDevices | None = None,
    ui_dir: Path | None = None,
    hostname: str | None = None,
    screen: HostScreenSession | None = None,
    upstream_resolver=None,
):
    def current_upstream() -> tuple[str, str]:
        if upstream_resolver is not None:
            try:
                resolved = upstream_resolver()
                if resolved and resolved[0] and resolved[1]:
                    return resolved
            except Exception:
                pass
        return brain, token

    start = time.monotonic()
    busy = asyncio.Lock()
    idempotent_results: dict[str, dict] = {}
    active_sockets: dict[str, set[WebSocket]] = {}
    host_label = hostname or socket.gethostname()
    resolved_ui = ui_dir.resolve() if ui_dir and ui_dir.is_dir() else None
    screen_session = screen if screen is not None else HostScreenSession(enabled=False)

    def check_auth(conn: Any) -> tuple[bool, dict[str, Any] | None]:
        """Accept either a valid per-device session cookie or the legacy Bearer pairing code."""
        cookie = conn.cookies.get(SESSION_COOKIE, "")
        if devices is not None and cookie:
            dev = devices.verify_session(cookie)
            if dev is not None:
                return True, dev
        bearer = _extract_bearer(conn.headers)
        if bearer:
            if devices is not None:
                dev = devices.verify_session(bearer)
                if dev is not None:
                    return True, dev
            if hmac.compare_digest(bearer.encode(), pairing.encode()):
                return True, {"id": "legacy-bearer", "label": "Bearer client"}
            if devices is not None and devices.verify_pairing_bearer(bearer):
                return True, {"id": "pairing-bearer", "label": "Pairing client"}
        return False, None

    async def disconnect_device(device_id: str) -> int:
        socks = list(active_sockets.pop(device_id, ()))
        for ws in socks:
            try:
                await ws.close(code=UNAUTHORIZED_WS, reason="Device revoked")
            except Exception:
                pass
        return len(socks)

    async def page(request):
        return HTMLResponse(
            Path(__file__).with_name("companion.html").read_text(encoding="utf-8"),
            headers={
                "Cache-Control": "no-store",
                "X-Frame-Options": "DENY",
                "Content-Security-Policy": COMPANION_CSP,
            },
        )

    async def ui_redirect(_request):
        return RedirectResponse(url="/app/", status_code=302)

    async def ui_asset(request):
        if resolved_ui is None:
            return await page(request)
        rel = request.path_params.get("path", "").lstrip("/")
        target = (resolved_ui / (rel or "index.html")).resolve()
        if not target.is_relative_to(resolved_ui) or not target.is_file():
            return JSONResponse({"error": "Not found"}, 404)
        if target.name == "index.html":
            html = target.read_text(encoding="utf-8")
            marker = '<meta name="tandem-remote" content="1">'
            if "tandem-remote" not in html:
                html = html.replace("<head>", f"<head>\n  {marker}", 1)
            return HTMLResponse(
                html,
                headers={
                    "Cache-Control": "no-store",
                    "X-Frame-Options": "DENY",
                    "Content-Security-Policy": REMOTE_CSP,
                },
            )
        return FileResponse(target, headers={"Cache-Control": "no-cache"})

    async def auth_pair(request):
        if devices is None:
            return JSONResponse({"error": "Persistent pairing unavailable"}, 503)
        try:
            body = await request.json()
        except ValueError:
            return JSONResponse({"error": "Invalid JSON"}, 400)
        code = str((body or {}).get("code") or "").strip()
        label = str((body or {}).get("label") or "").strip() or "Browser"
        ua = request.headers.get("user-agent", "")
        try:
            dev, raw_session = devices.pair(code, label=label, user_agent=ua)
        except CommandError as exc:
            return JSONResponse({"error": str(exc)}, 401)
        resp = JSONResponse(
            {"ok": True, "device": dev, "host": host_label, "sessionToken": raw_session},
            headers={"Cache-Control": "no-store"},
        )
        resp.set_cookie(
            SESSION_COOKIE,
            raw_session,
            httponly=True,
            secure=_is_https(request),
            samesite="strict",
            max_age=60 * 60 * 24 * 30,
            path="/",
        )
        return resp

    async def auth_logout(request):
        cookie = request.cookies.get(SESSION_COOKIE, "")
        token_val = cookie or _extract_bearer(request.headers)
        if devices is not None and token_val:
            dev = devices.verify_session(token_val)
            if dev and dev.get("id"):
                devices.revoke(dev["id"])
                await disconnect_device(dev["id"])
        resp = JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})
        resp.delete_cookie(SESSION_COOKIE, path="/")
        return resp

    async def auth_me(request):
        ok, dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        return JSONResponse(
            {
                "ok": True,
                "device": dev,
                "host": host_label,
                "uptime": int(time.monotonic() - start),
                "busy": busy.locked(),
                "tailscaleUser": request.headers.get("tailscale-user-login", ""),
            },
            headers={"Cache-Control": "no-store"},
        )

    async def remote_monitor(request):
        ok, _dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        ready = bool(workers_ready())
        brain_ok = False
        if ready:
            up_brain, up_token = current_upstream()
            async with httpx.AsyncClient(base_url=up_brain, headers={"Authorization": "Bearer " + up_token}, trust_env=False, timeout=3) as client:
                try:
                    res = await client.get("/health", timeout=2)
                    brain_ok = res.status_code == 200
                except (httpx.HTTPError, ValueError):
                    brain_ok = False
        return JSONResponse(
            {
                "ok": ready and brain_ok,
                "workersReady": ready,
                "brainHealthy": brain_ok,
                "uptime": int(time.monotonic() - start),
                "busy": busy.locked(),
                "activeWebSockets": sum(len(s) for s in active_sockets.values()),
                "pairedDevices": len([d for d in (devices.list_devices() if devices else []) if not d.get("revoked")]),
                "host": host_label,
            },
            status_code=200 if (ready and brain_ok) else 503,
            headers={"Cache-Control": "no-store"},
        )

    async def screen_status(request):
        ok, _dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        return JSONResponse(screen_session.status(), headers={"Cache-Control": "no-store"})

    async def screen_mode(request):
        ok, dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        try:
            body = await request.json()
        except ValueError:
            return JSONResponse({"error": "Invalid JSON"}, 400)
        try:
            st = screen_session.set_mode(str((body or {}).get("mode") or ""), device_id=(dev or {}).get("id"))
        except CommandError as exc:
            status_code = 423 if exc.code == "host_locked" else 403 if exc.code == "screen_disabled" else 400
            return JSONResponse({"error": str(exc), "code": exc.code}, status_code=status_code)
        return JSONResponse(st, headers={"Cache-Control": "no-store"})

    async def auth_revoke(request):
        ok, _dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        if devices is None:
            return JSONResponse({"error": "Persistent pairing unavailable"}, 503)
        device_id = request.path_params.get("device_id", "")
        try:
            revoked = devices.revoke(device_id)
        except CommandError as exc:
            return JSONResponse({"error": str(exc)}, 404)
        closed = await disconnect_device(device_id)
        return JSONResponse({"ok": True, "device": revoked, "closedSockets": closed}, headers={"Cache-Control": "no-store"})

    async def bridge_proxy(ws: WebSocket):
        ok, dev = check_auth(ws)
        if not ok:
            await ws.close(code=UNAUTHORIZED_WS, reason="Login required")
            return
        device_id = str((dev or {}).get("id") or "anon")
        await ws.accept()
        bucket = active_sockets.setdefault(device_id, set())
        bucket.add(ws)
        up_brain, up_token = current_upstream()
        upstream_url = _brain_ws_url(up_brain)
        try:
            async with websockets.connect(upstream_url, open_timeout=5, max_size=16 * 1024 * 1024) as upstream:
                await upstream.send(json.dumps({"token": up_token}))

                async def client_to_upstream():
                    while True:
                        msg = await ws.receive_text()
                        # Re-check revocation on every client frame so revoked devices stop instantly.
                        still_ok, _ = check_auth(ws)
                        if not still_ok:
                            await ws.close(code=UNAUTHORIZED_WS, reason="Device revoked")
                            break
                        await upstream.send(msg)

                async def upstream_to_client():
                    async for msg in upstream:
                        if isinstance(msg, bytes):
                            await ws.send_bytes(msg)
                        else:
                            await ws.send_text(msg)

                tasks = [
                    asyncio.create_task(client_to_upstream()),
                    asyncio.create_task(upstream_to_client()),
                ]
                done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in pending:
                    task.cancel()
                for task in done:
                    try:
                        task.result()
                    except (WebSocketDisconnect, websockets.ConnectionClosed, asyncio.CancelledError):
                        pass
        except (OSError, websockets.WebSocketException, WebSocketDisconnect):
            try:
                await ws.close(code=1011, reason="Upstream unavailable")
            except Exception:
                pass
        finally:
            bucket.discard(ws)
            if not bucket:
                active_sockets.pop(device_id, None)

    async def dispatch(request):
        ok, _dev = check_auth(request)
        if not ok:
            return JSONResponse({"error": "Login required"}, 401)
        if not workers_ready():
            return JSONResponse({"error": "Service is restarting"}, 503)
        up_brain, up_token = current_upstream()
        async with httpx.AsyncClient(base_url=up_brain, headers={"Authorization": "Bearer " + up_token}, trust_env=False, timeout=120) as client:
            try:
                if request.method == "GET":
                    if request.url.path == "/jobs":
                        response = await client.get("/jobs", timeout=5)
                        response.raise_for_status()
                        return JSONResponse(response.json(), headers={"Cache-Control": "no-store"})
                    if request.url.path == "/cards":
                        response = await client.get("/cards", timeout=5)
                        response.raise_for_status()
                        return JSONResponse(response.json(), headers={"Cache-Control": "no-store"})
                    response = await client.get("/health", timeout=3)
                    response.raise_for_status()
                    return JSONResponse(
                        {"ok": True, "uptime": int(time.monotonic() - start), "busy": busy.locked(), "host": host_label},
                        headers={"Cache-Control": "no-store"},
                    )
                idem_key = request.headers.get("idempotency-key", "").strip()
                if idem_key and idem_key in idempotent_results:
                    return JSONResponse(idempotent_results[idem_key], headers={"Cache-Control": "no-store"})
                if busy.locked():
                    return JSONResponse({"error": "Auftrag läuft bereits"}, 409)
                async with busy:
                    if idem_key and idem_key in idempotent_results:
                        return JSONResponse(idempotent_results[idem_key], headers={"Cache-Control": "no-store"})
                    data = bytearray()
                    async for chunk in request.stream():
                        if len(data) + len(chunk) > 8192:
                            return JSONResponse({"error": "Nachricht zu lang"}, 413)
                        data.extend(chunk)
                    text = data.decode().strip()
                    if not text:
                        return JSONResponse({"error": "Leere Nachricht"}, 400)
                    reply = await client.post("/voice/chat", json={"text": text, "via": "remote", "agent": "main"})
                    reply.raise_for_status()
                    result = reply.json()
                    if not result.get("ok"):
                        return JSONResponse({"error": "Auftrag fehlgeschlagen. Verlauf prüfen."}, 502)
                    payload = {"text": result.get("text"), "runId": result.get("runId")}
                    if idem_key:
                        if len(idempotent_results) >= 128:
                            idempotent_results.pop(next(iter(idempotent_results)))
                        idempotent_results[idem_key] = payload
                    return JSONResponse(payload, headers={"Cache-Control": "no-store"})
            except (httpx.HTTPError, ValueError):
                return JSONResponse({"error": "Dienst oder Modell nicht erreichbar. Vor Wiederholung Verlauf prüfen."}, 503)

    routes = [
        Route("/", page),
        Route("/companion", page),
        Route("/auth/pair", auth_pair, methods=["POST"]),
        Route("/auth/logout", auth_logout, methods=["POST"]),
        Route("/auth/me", auth_me, methods=["GET"]),
        Route("/remote/host-info", auth_me, methods=["GET"]),
        Route("/remote/monitor", remote_monitor, methods=["GET"]),
        Route("/remote/screen/status", screen_status, methods=["GET"]),
        Route("/remote/screen/mode", screen_mode, methods=["POST"]),
        Route("/remote/devices/{device_id}/revoke", auth_revoke, methods=["POST"]),
        Route("/status", dispatch),
        Route("/jobs", dispatch),
        Route("/cards", dispatch),
        Route("/talk", dispatch, methods=["POST"]),
        WebSocketRoute("/bridge", bridge_proxy),
    ]
    if resolved_ui is not None:
        routes.append(Route("/app", ui_redirect))
        routes.append(Route("/app/", ui_asset))
        routes.append(Route("/app/{path:path}", ui_asset))

    return Starlette(routes=routes)


def local_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=Path("/Applications/Tandem.app"))
    parser.add_argument("--home", required=True, type=Path)
    parser.add_argument("--attach-home", type=Path, default=None, help="Attach to an already running Tandem Brain (Single Source of Truth live sync)")
    parser.add_argument("--chat", help="Initial role for a new service workspace, e.g. codex")
    parser.add_argument("--port", type=int, default=DEFAULT_REMOTE_PORT)
    parser.add_argument("--ui-dir", type=Path, default=None, help="Optional directory containing the built Tandem web UI")
    args = parser.parse_args()
    assert_loopback("127.0.0.1")
    if not 1024 <= args.port <= 65535:
        parser.error("Choose a local port between 1024 and 65535")
    with socket.socket() as test:
        test.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        test.bind(("127.0.0.1", args.port))
    home = args.home.expanduser().resolve()
    attach_home = args.attach_home.expanduser().resolve() if args.attach_home else None
    if attach_home is None and home == (Path.home() / "Tandem").resolve():
        parser.error("Use a separate service workspace (or pass --attach-home to live-sync with the running Desktop Brain)")
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    import fcntl
    lock = (home / ".service.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    devices = RemoteDevices(home)
    pair = devices.ensure_pairing_code()
    ui_dir = _resolve_ui_dir(args.app.resolve(), args.ui_dir)

    # Live-sync attach mode: proxy directly to the already running Desktop Brain (re-reads bridge.json dynamically).
    if attach_home is not None:
        bridge_file = attach_home / "Data" / "bridge.json"

        def resolve_attach_upstream() -> tuple[str, str]:
            meta = json.loads(bridge_file.read_text(encoding="utf-8"))
            return f"http://127.0.0.1:{int(meta['port'])}", str(meta["token"])

        init_brain, init_token = ("http://127.0.0.1:0", "")
        if bridge_file.is_file():
            try:
                init_brain, init_token = resolve_attach_upstream()
            except Exception:
                pass
        print(f"Local companion (LIVE SYNC -> {attach_home}) http://127.0.0.1:{args.port} · pairing file {devices.code_path}", flush=True)
        app = gateway(
            init_brain,
            init_token,
            pair,
            workers_ready=lambda: bridge_file.is_file(),
            devices=devices,
            ui_dir=ui_dir,
            upstream_resolver=resolve_attach_upstream,
        )
        uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False)
        return
    if args.chat:
        from tandem_brain.models_settings import ModelSettings
        settings = ModelSettings(home)
        if settings.path.exists() and settings.roles().get("chat") != args.chat:
            parser.error("Choose an empty workspace or adjust its chat role separately")
        if not settings.path.exists():
            if args.chat not in ("codex", "claude-code", "gemini-cli") and ":" not in args.chat:
                parser.error("Expected CLI or provider:model")
            settings.set_role("chat", args.chat, [args.chat])
    root = args.app.resolve() / "Contents"
    brain, senses = local_port(), local_port()
    while senses == brain:
        senses = local_port()
    token = secrets.token_hex(32)
    env = dict(
        os.environ,
        TANDEM_HOME=str(home),
        TANDEM_BRAIN_PORT=str(brain),
        TANDEM_SENSES_PORT=str(senses),
        TANDEM_TOKEN=token,
        PATH=os.environ.get("PATH", "") + ":" + str(Path.home() / ".local/bin") + ":/opt/homebrew/bin:/usr/local/bin",
    )
    env.pop("TANDEM_HANDS", None)
    env.pop("TANDEM_HANDS_BIN", None)
    commands = [
        [root / "MacOS/tandem-node", root / "Resources/sidecar/sidekick.mjs"],
        [root / "Resources/brain/bin/python3.13", "-IB", "-m", "tandem_brain.main"],
    ]
    with ExitStack() as stack:
        private = stack.enter_context(tempfile.TemporaryDirectory(prefix="tandem-service-"))
        pairing = Path(private) / "pairing"
        children = []

        def start_worker(command):
            return subprocess.Popen(
                command, env=env, cwd=home, stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )

        def shutdown():
            for child in children:
                if child.poll() is None:
                    child.stdin.close()
                    try:
                        child.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        child.kill()
                        child.wait()

        stack.callback(shutdown)
        for command in commands:
            children.append(start_worker(command))
        with os.fdopen(os.open(pairing, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
            file.write(pair)
        print(f"Local companion http://127.0.0.1:{args.port} · pairing file {devices.code_path}", flush=True)
        app = gateway(
            f"http://127.0.0.1:{brain}",
            token,
            pair,
            workers_ready=lambda: all(child.poll() is None for child in children),
            devices=devices,
            ui_dir=ui_dir,
        )
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=args.port, access_log=False))

        async def watch():
            serving = asyncio.create_task(server.serve())
            started = [time.monotonic()] * len(commands)
            retry_at = [None] * len(commands)
            delay = [1] * len(commands)
            while not serving.done() and not server.should_exit:
                now = time.monotonic()
                for index, child in enumerate(children):
                    if child.poll() is None:
                        continue
                    if retry_at[index] is None:
                        if now - started[index] >= 60:
                            delay[index] = 1
                        retry_at[index] = now + delay[index]
                        delay[index] = min(30, delay[index] * 2)
                        continue
                    if now < retry_at[index]:
                        continue
                    try:
                        children[index] = start_worker(commands[index])
                    except OSError:
                        retry_at[index] = now + delay[index]
                        delay[index] = min(30, delay[index] * 2)
                        continue
                    started[index], retry_at[index] = now, None
                    print(f"Restarted service worker {commands[index][0].name}", flush=True)
                await asyncio.sleep(0.5)
            await serving

        # Uvicorn re-raises SIGTERM after shutdown. Unwind the stack to close children and delete the pairing file.
        def terminate(_signal, _frame):
            server.should_exit = True

        previous = signal.signal(signal.SIGTERM, terminate)
        try:
            asyncio.run(watch())
        finally:
            signal.signal(signal.SIGTERM, previous)


if __name__ == "__main__":
    main()
