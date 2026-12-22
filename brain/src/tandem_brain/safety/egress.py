"""Localhost HTTP/HTTPS CONNECT egress proxy with domain allowlisting and SSRF defense.

Pairs with the OS kernel sandbox: the sandbox denies all direct outbound sockets except
127.0.0.1:<proxy.port>, and this proxy enforces `policy.evaluate_host()` + audit logging.
"""

from __future__ import annotations

import asyncio
import socket
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from tandem_brain.safety.policy import SandboxProfile, evaluate_host

Resolver = Callable[[str], Awaitable[tuple[str, ...]]]
EventHook = Callable[[dict[str, Any]], Any]


@dataclass(frozen=True)
class EgressHandle:
    port: int
    env: Mapping[str, str]
    stats: dict[str, int]


async def default_dns_resolver(host: str) -> tuple[str, ...]:
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError:
        return ()
    ips: list[str] = []
    for info in infos:
        addr = info[4][0]
        if isinstance(addr, str) and addr not in ips:
            ips.append(addr)
    return tuple(ips)


def _split_host_port(authority: str, default_port: int) -> tuple[str, int]:
    raw = authority.strip()
    if raw.startswith("["):
        end = raw.find("]")
        if end == -1:
            return raw, default_port
        host = raw[1:end]
        rest = raw[end + 1 :]
        if rest.startswith(":") and rest[1:].isdigit():
            return host, int(rest[1:])
        return host, default_port
    if ":" in raw and raw.count(":") == 1:
        host, port_s = raw.rsplit(":", 1)
        if port_s.isdigit():
            return host, int(port_s)
    return raw, default_port


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, stats: dict[str, int], *, count_out: bool = False) -> None:
    try:
        while True:
            chunk = await reader.read(65536)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
            if count_out:
                stats["bytes_out"] += len(chunk)
    except (OSError, asyncio.CancelledError):
        pass
    finally:
        with suppress(OSError):
            if not writer.is_closing():
                writer.close()


async def _send_error(writer: asyncio.StreamWriter, status: int, reason: str, message: str) -> None:
    body = (message + "\n").encode("utf-8", errors="replace")
    header = (
        f"HTTP/1.1 {status} {reason}\r\n"
        f"Content-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(body)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode("ascii")
    with suppress(OSError):
        writer.write(header + body)
        await writer.drain()


async def _read_headers(reader: asyncio.StreamReader, limit: int = 32768) -> bytes:
    buf = b""
    while b"\r\n\r\n" not in buf and len(buf) < limit:
        chunk = await asyncio.wait_for(reader.read(4096), timeout=10.0)
        if not chunk:
            break
        buf += chunk
    return buf


@asynccontextmanager
async def egress_proxy(
    profile: SandboxProfile,
    *,
    resolver: Resolver = default_dns_resolver,
    on_event: EventHook = lambda _e: None,
) -> AsyncIterator[EgressHandle]:
    """Start a scoped HTTP/HTTPS CONNECT proxy bound to 127.0.0.1:0."""
    stats: dict[str, int] = {"allowed": 0, "blocked": 0, "bytes_out": 0}
    active_tasks: set[asyncio.Task[Any]] = set()

    async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        task = asyncio.current_task()
        if task is not None:
            active_tasks.add(task)
        upstream_writer: asyncio.StreamWriter | None = None
        try:
            raw = await _read_headers(reader)
            if not raw:
                return
            head, _, remainder = raw.partition(b"\r\n\r\n")
            lines = head.decode("latin-1", errors="replace").split("\r\n")
            if not lines:
                return
            parts = lines[0].split(" ", 2)
            if len(parts) < 3:
                await _send_error(writer, 400, "Bad Request", "Malformed proxy request")
                return
            method, target, version = parts
            is_connect = method.upper() == "CONNECT"
            if is_connect:
                host, port = _split_host_port(target, 443)
                path = ""
            else:
                parsed = urlsplit(target)
                host = parsed.hostname or ""
                port = parsed.port or (443 if parsed.scheme == "https" else 80)
                path = parsed.path or "/"
                if parsed.query:
                    path += f"?{parsed.query}"

            resolved = await resolver(host)
            verdict = evaluate_host(host, profile=profile, resolved_ips=resolved)
            if verdict.level != "safe":
                stats["blocked"] += 1
                on_event({"kind": "egress", "host": host, "port": port, "decision": verdict.level, "reason": verdict.reason})
                await _send_error(writer, 403, "Forbidden", f"Blocked by Tandem egress proxy: {verdict.reason}")
                return

            connect_host = resolved[0] if resolved else host
            try:
                upstream_reader, upstream_writer = await asyncio.wait_for(
                    asyncio.open_connection(connect_host, port),
                    timeout=10.0,
                )
            except OSError as exc:
                await _send_error(writer, 502, "Bad Gateway", f"Upstream connection failed: {exc}")
                return

            stats["allowed"] += 1
            on_event({"kind": "egress", "host": host, "port": port, "decision": "allow"})

            if is_connect:
                writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                await writer.drain()
                if remainder:
                    upstream_writer.write(remainder)
                    await upstream_writer.drain()
                    stats["bytes_out"] += len(remainder)
            else:
                filtered_headers = [
                    line for line in lines[1:]
                    if not line.lower().startswith(("proxy-connection:", "proxy-authorization:"))
                ]
                rebuilt = f"{method} {path} {version}\r\n" + "\r\n".join(filtered_headers) + "\r\n\r\n"
                payload = rebuilt.encode("latin-1", errors="replace") + remainder
                upstream_writer.write(payload)
                await upstream_writer.drain()
                stats["bytes_out"] += len(payload)

            await asyncio.gather(
                _pipe(reader, upstream_writer, stats, count_out=True),
                _pipe(upstream_reader, writer, stats, count_out=False),
            )
        except (TimeoutError, asyncio.CancelledError, OSError):
            pass
        finally:
            if upstream_writer is not None:
                with suppress(OSError):
                    upstream_writer.close()
                    await upstream_writer.wait_closed()
            with suppress(OSError):
                writer.close()
                await writer.wait_closed()
            if task is not None:
                active_tasks.discard(task)

    server = await asyncio.start_server(handle_client, "127.0.0.1", 0)
    sock = server.sockets[0]
    port = int(sock.getsockname()[1])
    proxy_url = f"http://127.0.0.1:{port}"
    handle = EgressHandle(
        port=port,
        env={
            "HTTP_PROXY": proxy_url,
            "HTTPS_PROXY": proxy_url,
            "ALL_PROXY": proxy_url,
            "http_proxy": proxy_url,
            "https_proxy": proxy_url,
            "NO_PROXY": "localhost,127.0.0.1",
            "no_proxy": "localhost,127.0.0.1",
        },
        stats=stats,
    )
    try:
        yield handle
    finally:
        server.close()
        for task in list(active_tasks):
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
        with suppress(OSError):
            await server.wait_closed()
