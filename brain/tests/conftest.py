"""No test opens a real website for the newspaper: downloads fail unless a test answers them itself."""

import socket
from types import SimpleNamespace

import httpx
import pytest

from tandem_brain import news_stories


@pytest.fixture(autouse=True)
def newspaper_offline(monkeypatch):
    offline = httpx.MockTransport(lambda _request: httpx.Response(503))
    monkeypatch.setattr(news_stories, "httpx", SimpleNamespace(AsyncClient=lambda **kw: httpx.AsyncClient(transport=offline, **kw)))
    monkeypatch.setattr(news_stories, "socket", SimpleNamespace(
        getaddrinfo=lambda host, port: socket.getaddrinfo(host, port, flags=socket.AI_NUMERICHOST)))
