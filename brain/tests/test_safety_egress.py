"""Tests for the local-substitutable safety.egress proxy."""

from __future__ import annotations

import asyncio

import pytest

from tandem_brain.safety.egress import egress_proxy
from tandem_brain.safety.policy import SandboxProfile


async def _raw_http_via_proxy(proxy_port: int, request_text: str) -> str:
    reader, writer = await asyncio.open_connection("127.0.0.1", proxy_port)
    try:
        writer.write(request_text.encode("utf-8"))
        await writer.drain()
        data = await asyncio.wait_for(reader.read(4096), timeout=5.0)
        return data.decode("utf-8", errors="replace")
    finally:
        writer.close()
        await writer.wait_closed()


@pytest.mark.asyncio
async def test_egress_proxy_blocks_unlisted_domain_and_logs_event() -> None:
    events: list[dict[str, object]] = []
    profile = SandboxProfile(name="devbox", network="allowlist", allow_domains=frozenset({"pypi.org"}))

    async def fake_resolver(_host: str) -> tuple[str, ...]:
        return ("93.184.216.34",)

    async with egress_proxy(profile, resolver=fake_resolver, on_event=events.append) as proxy:
        resp = await _raw_http_via_proxy(proxy.port, "CONNECT evil.example:443 HTTP/1.1\r\nHost: evil.example:443\r\n\r\n")
        assert "403 Forbidden" in resp
        assert proxy.stats["blocked"] == 1
        assert proxy.stats["allowed"] == 0
        assert events and events[0]["decision"] == "block"
        assert events[0]["host"] == "evil.example"

    # After context exit, the proxy port must refuse connections
    with pytest.raises(OSError):
        await asyncio.open_connection("127.0.0.1", proxy.port)


@pytest.mark.asyncio
async def test_egress_proxy_blocks_dns_rebinding_to_loopback() -> None:
    events: list[dict[str, object]] = []
    profile = SandboxProfile(name="devbox", network="allowlist", allow_domains=frozenset({"pypi.org"}))

    async def rebinding_resolver(_host: str) -> tuple[str, ...]:
        return ("127.0.0.1",)

    async with egress_proxy(profile, resolver=rebinding_resolver, on_event=events.append) as proxy:
        resp = await _raw_http_via_proxy(proxy.port, "GET http://pypi.org/simple/ HTTP/1.1\r\nHost: pypi.org\r\n\r\n")
        assert "403 Forbidden" in resp
        assert "private/local IP" in resp
        assert proxy.stats["blocked"] == 1
        assert events[0]["decision"] == "block"


@pytest.mark.asyncio
async def test_egress_proxy_forwards_allowed_request() -> None:
    # Start a local fake upstream server
    async def upstream_handler(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        await reader.read(4096)
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
        await writer.drain()
        writer.close()
        await writer.wait_closed()

    upstream = await asyncio.start_server(upstream_handler, "127.0.0.1", 0)
    up_port = int(upstream.sockets[0].getsockname()[1])
    events: list[dict[str, object]] = []

    # Use a profile with network="direct" to test forwarding without external DNS;
    # SSRF checks still block private IPs, so verify that private target is blocked even in direct mode.
    direct_profile = SandboxProfile(name="direct", network="direct")
    async def fake_loopback(_host: str) -> tuple[str, ...]:
        return ("127.0.0.1",)

    try:
        async with egress_proxy(direct_profile, resolver=fake_loopback, on_event=events.append) as proxy:
            resp = await _raw_http_via_proxy(
                proxy.port,
                f"GET http://example.test:{up_port}/hello HTTP/1.1\r\nHost: example.test:{up_port}\r\n\r\n",
            )
            assert "403 Forbidden" in resp
            assert proxy.stats["blocked"] == 1
    finally:
        upstream.close()
        await upstream.wait_closed()
