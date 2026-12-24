"""The brain's client for senses (CONTRACTS §3): sign-ins and keys stay senses' work, so the Bridge's auth.* and
keys.* commands are passed through as they are, and senses' auth events come back as Bridge events. Bodies are never
logged: keys.set carries a key."""

import asyncio
import json
import logging
from collections.abc import AsyncIterator, Sequence
from typing import Any

import httpx

from tandem_brain.config import Config
from tandem_brain.server.app import CommandError, Handler

log = logging.getLogger("tandem_brain.senses")

# Bridge command -> senses route. GET routes take no body.
RELAYED = {
    "settings.assistant": ("POST", "/voice/assistant"),
    "voice.catalog": ("GET", "/voice/catalog"),
    "voice.configure": ("POST", "/voice/configure"),
    "voice.preview": ("POST", "/voice/preview"),
    "harness.claude_profile": ("POST", "/harness/claude-profile"),
    "auth.state": ("GET", "/auth/state"),
    "auth.login": ("POST", "/auth/login"),
    "auth.cancel": ("POST", "/auth/cancel"),
    "auth.code": ("POST", "/auth/code"),
    "auth.logout": ("POST", "/auth/logout"),
    "keys.set": ("POST", "/keys/set"),
    "keys.delete": ("POST", "/keys/delete"),
    "keys.list": ("GET", "/keys/list"),
    "models.local": ("GET", "/models/local"),
    "models.add_local": ("POST", "/models/local"),
}
# A sign-in reports its progress only as events, and senses keeps none for a stream that isn't open yet: while the
# brain reads them, a sign-in is sent only once its stream is open, waiting this many seconds at most.
FOLLOWED = ("/auth/login",)
EVENTS_WAIT = 10.0


class Senses:
    # Short first: the app starts senses and the brain together, and events sent before the stream is open are lost.
    def __init__(self, config: Config, retry_delays: Sequence[float] = (0.25, 0.5, 1, 2, 5)):
        self.config = config
        self.retry_delays = retry_delays
        self.headers = {"Authorization": f"Bearer {config.token}"}
        self.reading_events = False
        self.events_open = asyncio.Event()

    async def call(self, method: str, path: str, body: dict[str, Any]) -> Any:
        """One request; senses' own error {code, message} comes back as a CommandError with that code."""
        if path in FOLLOWED and self.reading_events:
            try:
                await asyncio.wait_for(self.events_open.wait(), EVENTS_WAIT)
            except TimeoutError:
                raise CommandError("senses_unavailable", "Senses' events can't be followed, so the sign-in was not started") from None
        try:
            async with httpx.AsyncClient(base_url=self.config.senses_url, headers=self.headers, timeout=60) as client:
                r = await client.request(method, path, json=body if method != "GET" else None)
        except httpx.HTTPError as e:
            # An approved write that reached senses may have been carried out, even if its answer never came back.
            lost = isinstance(body, dict) and body.get("grant") and not isinstance(e, httpx.ConnectError)
            raise CommandError("outcome_unknown" if lost else "senses_unavailable", f"Senses did not answer ({type(e).__name__})") from None
        try:
            data = r.json()
        except ValueError:
            data = None
        if r.is_success:
            return data
        error = data.get("error") if isinstance(data, dict) else None
        if isinstance(error, dict) and error.get("code"):
            raise CommandError(str(error["code"]), str(error.get("message", "")))
        raise CommandError("senses_error", f"Senses answered {r.status_code}")

    async def auth_events(self) -> AsyncIterator[dict[str, Any]]:
        """Senses' /events as Bridge events, forever: a dropped stream (senses restarting) is opened again after a
        pause that grows to the last of `retry_delays`, and resets once a stream connected."""
        attempt = 0
        self.reading_events = True
        while True:
            try:
                async with httpx.AsyncClient(base_url=self.config.senses_url, headers=self.headers, timeout=httpx.Timeout(10, read=None)) as client:
                    async with client.stream("GET", "/events") as r:
                        r.raise_for_status()
                        attempt = 0
                        self.events_open.set()
                        async for event, data in server_sent(r.aiter_lines()):
                            if event != "auth":
                                continue
                            try:
                                yield {"event": "auth", "data": json.loads(data)}
                            except ValueError:
                                log.warning("events: an auth event that is not JSON was skipped")
            except httpx.HTTPError as e:
                log.info("events: stream from senses lost (%s)", type(e).__name__)
            finally:
                self.events_open.clear()
            await asyncio.sleep(self.retry_delays[min(attempt, len(self.retry_delays) - 1)])
            attempt += 1


async def server_sent(lines: AsyncIterator[str]) -> AsyncIterator[tuple[str | None, str]]:
    """(event, data) for each server-sent event in `lines`; comments (`: ping`) and events without data are skipped."""
    event, data = None, []
    async for line in lines:
        if line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].strip())
        elif not line:
            if data:
                yield event, "\n".join(data)
            event, data = None, []


def relay_commands(senses: Senses) -> dict[str, Handler]:
    def relay(method: str, path: str) -> Handler:
        return lambda args: senses.call(method, path, args)

    return {cmd: relay(method, path) for cmd, (method, path) in RELAYED.items()}
