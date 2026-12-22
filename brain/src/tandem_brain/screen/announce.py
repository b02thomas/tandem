"""A few spoken words around a screen action: when it starts, when it needs a yes, and how it ended. Never per click."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from typing import Any

from tandem_brain.errors import CommandError


def line(step: dict[str, Any]) -> str | None:
    phase, label = step.get("phase"), step.get("label")
    if phase == "start":
        return "Ich mache das kurz." if step.get("step") == 1 else None
    if phase == "ask":
        return f"Soll ich auf {label} klicken?" if label and step.get("action") in {"click", "click_text"} else "Soll ich weitermachen?"
    if phase == "end":
        return "Fertig."
    if phase == "abort":
        return "Ich habe angehalten."
    if phase == "error":
        return "Dafür fehlt mir die Freigabe für Bedienungshilfen." if step.get("error") == "accessibility" else "Das hat nicht geklappt."
    return None


def announced(source: Callable[[], AsyncIterator[dict[str, Any]]], senses: Any) -> Callable[[], AsyncIterator[dict[str, Any]]]:
    """The same events; senses says the lines above, in a live call or with the reading voice, if either is on."""
    async def say(text: str) -> None:
        try:
            await senses.call("POST", "/voice/announce", {"text": text})
        except CommandError:
            pass  # nothing to say it with

    async def stream() -> AsyncIterator[dict[str, Any]]:
        saying: set[asyncio.Task[None]] = set()
        async for frame in source():
            text = line(frame.get("data") or {}) if frame.get("event") == "screen.step" else None
            if text:
                task = asyncio.create_task(say(text))
                saying.add(task)
                task.add_done_callback(saying.discard)
            yield frame

    return stream
