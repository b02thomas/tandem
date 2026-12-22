"""One stream of Bridge events for the server (CONTRACTS §2): what the brain's own modules publish (the Store's
`changed`, later cards and runs) plus any outside sources (senses' `auth` events), merged."""

import asyncio
from collections.abc import AsyncIterator, Callable
from typing import Any

Frame = dict[str, Any]
Source = Callable[[], AsyncIterator[Frame]]


class Hub:
    def __init__(self, *sources: Source):
        self._queues: set[asyncio.Queue[Frame]] = set()
        self._sources = sources
        self._loop: asyncio.AbstractEventLoop | None = None

    def publish(self, event: str, data: dict[str, Any]) -> None:
        """Never blocks. From another thread (tools run in one) the frame is handed to the loop, or its readers would
        only wake up with the next thing that happens there."""
        loop = self._loop
        if loop is not None and loop.is_running():
            try:
                here = asyncio.get_running_loop()
            except RuntimeError:
                here = None
            if here is not loop:
                loop.call_soon_threadsafe(self._send, event, data)
                return
        self._send(event, data)

    def _send(self, event: str, data: dict[str, Any]) -> None:
        for q in list(self._queues):
            q.put_nowait({"event": event, "data": data})

    async def stream(self) -> AsyncIterator[Frame]:
        """Every frame published from now on, and every frame of the outside sources, for as long as it is read."""
        self._loop = asyncio.get_running_loop()
        q: asyncio.Queue[Frame] = asyncio.Queue()
        self._queues.add(q)

        async def pump(source: Source) -> None:
            async for frame in source():
                q.put_nowait(frame)

        pumps = [asyncio.create_task(pump(s)) for s in self._sources]
        try:
            while True:
                yield await q.get()
        finally:
            self._queues.discard(q)
            for p in pumps:
                p.cancel()
            await asyncio.gather(*pumps, return_exceptions=True)
