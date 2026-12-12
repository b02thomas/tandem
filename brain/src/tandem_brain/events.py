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

    def publish(self, event: str, data: dict[str, Any]) -> None:
        """Called from the event loop's thread (commands run there); never blocks."""
        for q in list(self._queues):
            q.put_nowait({"event": event, "data": data})

    async def stream(self) -> AsyncIterator[Frame]:
        """Every frame published from now on, and every frame of the outside sources, for as long as it is read."""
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
