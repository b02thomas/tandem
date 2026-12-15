"""Every Composio call Tandem makes must match the live tool schemas.

`fixtures/composio_tools.json` is pinned from GET /api/v3.1/tools/{slug} (15.12.2026): version, required and known
parameters per slug. Tandem had invented slugs (OUTLOOK_CREATE_EVENT, ONEDRIVE_*) and argument names
(Outlook reply `body`, Gmail reply `body`) that Composio does not have, so sends and calendar writes failed upstream.
"""

import json
from pathlib import Path

import pytest

from tandem_brain.connectors.composio import CalendarConnector, DriveConnector, Gmail, Outlook, SensesComposioClient
from tandem_brain.store import Store

ROOT = Path(__file__).resolve().parents[2]
TOOLS = json.loads((Path(__file__).parent / "fixtures" / "composio_tools.json").read_text())
ALLOWLIST = json.loads((ROOT / "senses" / "composio-slugs.json").read_text())


@pytest.fixture
def store(tmp_path):
    db = Store(tmp_path / "test.db")
    yield db
    db.close()


class Recorder:
    """Stands in for senses: records every execute payload and answers with an empty success."""

    def __init__(self):
        self.calls = []

    async def call(self, method, path, body):
        if path == "/composio/grant":
            return {"grant": "g1"}
        if path == "/composio/execute":
            self.calls.append((body["slug"], body["arguments"]))
            return {"items": [], "messages": [], "files": []}
        return {}


def check(slug, args):
    assert slug in TOOLS, f"{slug} is not a Composio tool"
    spec = TOOLS[slug]
    missing = set(spec["required"]) - set(args)
    unknown = set(args) - set(spec["params"])
    assert not missing, f"{slug} misses required {sorted(missing)}"
    assert not unknown, f"{slug} gets unknown {sorted(unknown)}"


def test_allowlist_slugs_exist_with_live_versions():
    for slug, entry in ALLOWLIST.items():
        assert slug in TOOLS, f"{slug} is not a Composio tool"
        version = entry if isinstance(entry, str) else entry["version"]
        assert version == TOOLS[slug]["version"], f"{slug} pins {version}, Composio has {TOOLS[slug]['version']}"


APPROVED = {"approved": True, "account": "ca_1", "id": "card_1"}


@pytest.mark.asyncio
@pytest.mark.parametrize("card", [
    {**APPROVED, "to": "a@b.de", "title": "Hi", "draft": "Body"},
    {**APPROVED, "to": "a@b.de", "title": "Re: Hi", "draft": "Body", "thread": "AAMk-msg"},
])
async def test_outlook_send_and_reply_match_schema(store, card):
    rec = Recorder()
    await Outlook(store, SensesComposioClient(store, rec)).send(card)
    check(*rec.calls[-1])


@pytest.mark.asyncio
@pytest.mark.parametrize("card", [
    {**APPROVED, "to": "a@b.de", "title": "Hi", "draft": "Body"},
    {**APPROVED, "to": "a@b.de", "title": "Re: Hi", "draft": "Body", "thread": "18c2f"},
])
async def test_gmail_send_and_reply_match_schema(store, card):
    rec = Recorder()
    await Gmail(store, SensesComposioClient(store, rec)).send(card)
    check(*rec.calls[-1])
    slug, args = rec.calls[-1]
    assert (args.get("body") or args.get("message_body")) == "Body"


@pytest.mark.asyncio
@pytest.mark.parametrize("toolkit", ["outlookcalendar", "googlecalendar"])
async def test_calendar_create_and_list_match_schema(store, toolkit):
    rec = Recorder()
    client = SensesComposioClient(store, rec)
    card = {**APPROVED, "title": "Sync", "fields": {
        "start": "2026-12-16T10:00:00", "end": "2026-12-16T10:30:00", "time_zone": "Europe/Berlin", "location": "Room 1",
    }}
    await CalendarConnector(store, client, toolkit).create_event(card)
    await client.calendar_events(toolkit, "ca_1", "2026-12-16T00:00:00Z")
    for call in rec.calls:
        check(*call)


@pytest.mark.asyncio
@pytest.mark.parametrize("toolkit", ["one_drive", "googledrive"])
async def test_drive_search_and_read_match_schema(store, toolkit):
    rec = Recorder()
    client = SensesComposioClient(store, rec)
    await client.drive_search(toolkit, "ca_1", "invoice")
    await client.drive_read(toolkit, "ca_1", "file_1")
    for call in rec.calls:
        check(*call)


@pytest.mark.asyncio
async def test_inbox_paging_matches_schema(store):
    rec = Recorder()
    client = SensesComposioClient(store, rec)
    await client.inbox("ca_1", None)
    await client.inbox("ca_1", "p2")
    await client.outlook_inbox("ca_1", None)
    await client.outlook_inbox("ca_1", "p2")
    for call in rec.calls:
        check(*call)
