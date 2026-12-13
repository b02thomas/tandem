"""A deterministic connector for local tests; it never contacts an external service."""

from __future__ import annotations

from typing import Any

from tandem_brain.errors import CommandError


class Fake:
    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(self, approved_card: dict[str, Any]) -> dict[str, Any]:
        if approved_card.get("approved") is not True:
            raise CommandError("not_approved", "The fake connector sends only an approved card")
        record = {key: value for key, value in approved_card.items() if key != "approved"}
        self.sent.append(record)
        return {"sent": True, "id": record.get("id")}
