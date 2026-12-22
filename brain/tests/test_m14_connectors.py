"""Phase 2 M14 tests: Outlook & Gmail multi-account sync + approval-gated send, Calendar, Drive, Apple Calendar & Local Files."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from tandem_brain.connectors.composio import CalendarConnector, DriveConnector, Gmail, Outlook
from tandem_brain.connectors.local_files import AppleCalendarConnector, LocalFilesConnector
from tandem_brain.errors import CommandError
from tandem_brain.store import Store


class FakeComposioClient:
    def __init__(self):
        self.grants: list[tuple[str, str, str]] = []
        self.executed: list[tuple[str, str, dict[str, Any], str | None]] = []
        self.outlook_pages: dict[str, list[dict[str, Any]]] = {
            "ca_uni": [{"id": "om1", "conversationId": "oc1", "subject": "Prüfung", "from": {"emailAddress": {"address": "prof@uni.de"}}, "body": {"content": "Termin am Montag 10:00"}, "isRead": False}],
            "ca_work": [{"id": "om2", "conversationId": "oc2", "subject": "Budget", "from": {"emailAddress": {"address": "ceo@work.de"}}, "body": {"content": "Bitte prüfen"}, "isRead": True}],
        }
        self.gmail_pages: dict[str, list[dict[str, Any]]] = {
            "ca_g1": [{"id": "gm1", "threadId": "gt1", "sender": "vorstand@verein.de", "subject": "Satzung", "snippet": "Entwurf", "messageText": "Vollständiger Text zur Satzung.", "labelIds": ["UNREAD"]}],
            "ca_g2": [{"id": "gm2", "threadId": "gt2", "sender": "bank@example.de", "subject": "Abrechnung", "snippet": "PDF", "messageText": "Kontoauszug Dezember.", "labelIds": []}],
        }

    async def outlook_inbox(self, account: str, _page: str | None) -> dict[str, Any]:
        return {"value": self.outlook_pages.get(account, [])}

    async def inbox(self, account: str, _page: str | None) -> dict[str, Any]:
        return {"messages": self.gmail_pages.get(account, [])}

    async def calendar_events(self, _toolkit: str, _account: str, *_window: Any) -> dict[str, Any]:
        return {"items": [{"id": "ev1", "summary": "Vorstandssitzung", "start": {"dateTime": "2026-12-16T18:00:00+01:00"}, "hangoutLink": "https://meet.google.com/abc", "attendees": [{"email": "a@b.de"}]}]}

    async def drive_search(self, _toolkit: str, _account: str, query: str) -> dict[str, Any]:
        return {"files": [{"id": "f1", "name": f"{query}-notes.md"}]}

    async def drive_read(self, _toolkit: str, _account: str, file_id: str) -> dict[str, Any]:
        return {"id": file_id, "content": "Drive file body"}

    async def request_grant(self, slug: str, account: str, card_id: str) -> str:
        self.grants.append((slug, account, card_id))
        return f"grant_{slug}_{card_id}"

    async def execute(self, slug: str, account: str, arguments: dict[str, Any], *, grant: str | None = None) -> dict[str, Any]:
        self.executed.append((slug, account, arguments, grant))
        return {"sent": True, "slug": slug}


@pytest.mark.asyncio
async def test_outlook_and_gmail_multi_account_sync_and_approval_gated_send(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    client = FakeComposioClient()
    try:
        # Prio 1a: Outlook 2 accounts, idempotent sync, full body
        outlook = Outlook(store, client)
        assert len(await outlook.sync("ca_uni")) == 1
        assert len(await outlook.sync("ca_work")) == 1
        assert len(await outlook.sync("ca_uni")) == 0  # idempotent watermark

        threads = store.read({"entity": "thread"})
        uni = next(t for t in threads if t["id"] == "outlook:ca_uni:oc1")
        assert uni["src"] == "outlook" and uni["acct"] == "ca_uni"
        assert "Termin am Montag 10:00" in uni["body"]

        # Unapproved send raises not_approved
        with pytest.raises(CommandError, match="Approval-Card"):
            await outlook.send({"id": "c1", "account": "ca_uni", "to": "prof@uni.de", "draft": "Danke"})
        assert client.executed == []

        # Approved send requests one-time grant and executes OUTLOOK_SEND_EMAIL
        res = await outlook.send({"id": "c1", "approved": True, "account": "ca_uni", "to": "prof@uni.de", "title": "Re: Prüfung", "draft": "Danke!"})
        assert res["sent"] is True
        assert client.grants[-1] == ("OUTLOOK_SEND_EMAIL", "ca_uni", "c1")

        # Prio 1b: Gmail 2 accounts, full body, approval-gated send
        gmail = Gmail(store, client)
        assert len(await gmail.sync("ca_g1")) == 1
        assert len(await gmail.sync("ca_g2")) == 1
        assert len(await gmail.sync("ca_g1")) == 0
        g_row = store.read({"entity": "thread", "id": "gmail:ca_g1:gt1"})[0]
        assert g_row["body"] == "Vollständiger Text zur Satzung."

        with pytest.raises(CommandError, match="approval"):
            gmail.send({"id": "c2", "account": "ca_g1", "to": "vorstand@verein.de"})
        res_g = await gmail.send({"id": "c2", "approved": True, "account": "ca_g1", "to": "vorstand@verein.de", "title": "Satzung", "draft": "Passt."})
        assert res_g["sent"] is True
        assert client.grants[-1] == ("GMAIL_SEND_EMAIL", "ca_g1", "c2")
    finally:
        store.close()


@pytest.mark.asyncio
async def test_calendar_drive_apple_calendar_and_local_files_raw_readonly(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    client = FakeComposioClient()
    try:
        # Prio 2: Calendar sync + approval-gated create
        cal = CalendarConnector(store, client, "googlecalendar")
        assert len(await cal.sync("ca_cal")) == 1
        ev = store.read({"entity": "event", "id": "googlecalendar:ca_cal:ev1"})[0]
        assert ev["title"] == "Vorstandssitzung"
        assert ev["hopTo"] == ["https://meet.google.com/abc"]
        with pytest.raises(CommandError, match="Approval-Card"):
            await cal.create_event({"id": "c3", "account": "ca_cal", "title": "Neuer Termin"})
        created = await cal.create_event({"id": "c3", "approved": True, "account": "ca_cal", "title": "Neuer Termin"})
        assert created["slug"] == "GOOGLECALENDAR_CREATE_EVENT"

        # Prio 2: Drive search + read + share guard
        drive = DriveConnector(client, "googledrive")
        assert (await drive.search("ca_drv", "satzung"))[0]["name"] == "satzung-notes.md"
        assert (await drive.read("ca_drv", "f1"))["content"] == "Drive file body"
        with pytest.raises(CommandError, match="Approval-Card"):
            await drive.share({"id": "c4", "account": "ca_drv"})

        # Prio 3: Apple Calendar (EventKit)
        acal = AppleCalendarConnector(store, runner=lambda: [{"id": "mac1", "title": "Zahnarzt", "day": 2, "start": 14.0, "dur": 45}])
        assert len(acal.sync()) == 1
        assert store.read({"entity": "event", "id": "apple_calendar:mac1"})[0]["title"] == "Zahnarzt"

        # Prio 3: Local Second Brain files (_raw/ strictly read-only)
        sb = tmp_path / "Projekte"
        (sb / "Verein" / "_raw").mkdir(parents=True)
        (sb / "Verein" / "_context").mkdir(parents=True)
        (sb / "Verein" / "_raw" / "satzung.md").write_text("Mitgliedsbeitrag 36 EUR", encoding="utf-8")
        lf = LocalFilesConnector(sb)
        hits = lf.search("Mitgliedsbeitrag")
        assert len(hits) == 1 and hits[0]["read_only"] is True
        assert "36 EUR" in lf.read("Verein/_raw/satzung.md")["content"]
        with pytest.raises(CommandError, match="read-only"):
            lf.write("Verein/_raw/satzung.md", "tampered")
        lf.write("Verein/_context/summary.md", "Zusammenfassung")
        assert (sb / "Verein" / "_context" / "summary.md").read_text(encoding="utf-8") == "Zusammenfassung"
    finally:
        store.close()
