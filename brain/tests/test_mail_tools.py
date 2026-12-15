"""Mail tools every agent gets: read tools run directly, write tools only inside an approved Approval-Card.

The provider mapping is data (`tools/mail_providers.json`); every entry is checked against the live Composio
schemas pinned in `fixtures/composio_tools.json` — names, required parameters and parameter types.
"""

import json
from pathlib import Path

import pytest

from tandem_brain.errors import CommandError
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.store import Store
from tandem_brain.tools.mail import CTA, PROVIDERS, WRITE_TOOLS, create_tools, describe_ask

ROOT = Path(__file__).resolve().parents[2]
TOOLS = json.loads((Path(__file__).parent / "fixtures" / "composio_tools.json").read_text())
ALLOWLIST = json.loads((ROOT / "senses" / "composio-slugs.json").read_text())
JSON_TYPES = {"string": str, "integer": int, "boolean": bool, "array": list, "object": dict}


class Senses:
    """Stands in for senses: records grants and executes."""

    def __init__(self):
        self.calls, self.grants = [], []

    async def call(self, method, path, body):
        if path == "/composio/grant":
            self.grants.append(body)
            return {"grant": f"g{len(self.grants)}"}
        if path == "/composio/execute":
            self.calls.append(body)
            return {"successful": True, "data": {"slug": body["slug"]}}
        return {}


class Client:
    def __init__(self, senses):
        self.senses = senses

    async def request_grant(self, slug, account, card_id):
        res = await self.senses.call("POST", "/composio/grant", {"slug": slug, "account": account, "card_id": card_id})
        return res["grant"]

    async def execute(self, slug, account, arguments=None, *, grant=None):
        body = {"slug": slug, "account": account, "arguments": arguments or {}}
        if grant:
            body["grant"] = grant
        return await self.senses.call("POST", "/composio/execute", body)


class CardsStub:
    def __init__(self, cards=()):
        self.cards = list(cards)

    def list(self, filter=None):
        return [c for c in self.cards if all(c.get(k) == v for k, v in (filter or {}).items())]


@pytest.fixture
def store(tmp_path):
    db = Store(tmp_path / "t.db")
    db.apply({"entity": "connection", "op": "insert", "data": {"id": "gmail", "access": "read", "accts": [
        {"n": "Privat", "on": True, "connectedAccountId": "ca_g"}]}})
    db.apply({"entity": "connection", "op": "insert", "data": {"id": "outlook", "access": "read", "accts": [
        {"n": "Uni", "on": True, "connectedAccountId": "ca_o"}, {"n": "Old", "on": False, "connectedAccountId": "ca_off"}]}})
    yield db
    db.close()


def tools(store, cards=None):
    senses = Senses()
    made = {fn.__name__: fn for fn in create_tools(store, Client(senses), cards=cards or CardsStub())}
    return made, senses


def check(slug, args):
    assert slug in TOOLS, f"{slug} is not a Composio tool"
    spec = TOOLS[slug]
    assert not set(spec["required"]) - set(args), f"{slug} misses {sorted(set(spec['required']) - set(args))}"
    assert not set(args) - set(spec["params"]), f"{slug} gets unknown {sorted(set(args) - set(spec['params']))}"
    for name, value in args.items():
        expected = JSON_TYPES.get(spec["types"].get(name))
        if expected:
            assert isinstance(value, expected), f"{slug}.{name} must be {spec['types'][name]}, got {type(value).__name__}"


def test_every_provider_slug_is_allowlisted_with_the_right_mode():
    for tool, spec in PROVIDERS.items():
        for app in ("gmail", "outlook"):
            slug = spec[app]["slug"]
            assert slug in ALLOWLIST, f"{tool}/{app}: {slug} missing from senses/composio-slugs.json"
            mode = ALLOWLIST[slug]["mode"]
            assert (mode == "write") == spec["write"], f"{slug} is {mode}, tool {tool} write={spec['write']}"


# One call per tool with every optional parameter filled, so each mapping is type- and name-checked.
FULL = {
    "mail_search": {"query": "from:anna", "limit": 40, "page": "p2"},
    "mail_history": {"after": "2025-12-01T00:00:00Z", "before": "2026-12-01T00:00:00Z", "limit": 100, "page": "p2"},
    "mail_read_thread": {"thread_id": "t1"},
    "mail_list_folders": {},
    "mail_attachments": {"message_id": "m1"},
    "contacts_search": {"query": "Anna"},
    "account_whoami": {},
    "mail_draft": {"to": "a@example.com", "subject": "Hi", "body": "Text", "thread_id": "t1"},
    "mail_send": {"to": "a@example.com", "subject": "Hi", "body": "Text"},
    "mail_reply": {"reply_to": "t1", "body": "Thanks"},
    "mail_forward": {"message_id": "m1", "to": "a@example.com", "note": "FYI"},
    "mail_organize": {"message_ids": ["m1", "m2"], "destination": "Label_7", "archive": True},
    "mail_trash": {"message_id": "m1"},
    "mail_create_folder": {"name": "Bewerbungen"},
}


@pytest.mark.parametrize("account", ["ca_g", "ca_o"])
@pytest.mark.parametrize("tool", sorted(FULL))
async def test_each_tool_call_matches_the_live_schema(store, tool, account):
    assert set(FULL) == set(PROVIDERS), "every tool needs a schema case"
    approved = CardsStub([{"id": "c1", "run": "r1", "tool": tool, "status": "pending"}])
    made, senses = tools(store, approved)
    token = CURRENT_RUN.set("r1")
    try:
        await made[tool](account=account, **FULL[tool])
    finally:
        CURRENT_RUN.reset(token)
    assert senses.calls, f"{tool} made no call"
    for body in senses.calls:
        check(body["slug"], body["arguments"])
        assert body["account"] == account


async def test_read_tools_never_ask_for_a_grant(store):
    made, senses = tools(store)
    await made["mail_search"](query="rechnung", account="ca_g")
    assert senses.calls[0]["slug"] == "GMAIL_FETCH_EMAILS" and "grant" not in senses.calls[0]
    assert senses.grants == []


async def test_search_without_account_covers_every_enabled_mailbox(store):
    made, senses = tools(store)
    out = json.loads(await made["mail_search"](query="rechnung"))
    assert sorted(b["account"] for b in senses.calls) == ["ca_g", "ca_o"]
    assert sorted(r["account"] for r in out["results"]) == ["ca_g", "ca_o"]


async def test_mail_accounts_lists_enabled_accounts_only(store):
    made, _ = tools(store)
    listed = json.loads(await made["mail_accounts"]())
    assert sorted((a["app"], a["account"]) for a in listed) == [("gmail", "ca_g"), ("outlook", "ca_o")]


@pytest.mark.parametrize("account", ["ca_off", "ca_unknown", ""])
async def test_disabled_or_unknown_accounts_are_refused(store, account):
    made, senses = tools(store)
    with pytest.raises(CommandError, match="not_connected|enabled mail account"):
        await made["account_whoami"](account=account)
    assert senses.calls == []


@pytest.mark.parametrize("cards", [
    CardsStub(),
    CardsStub([{"id": "c1", "run": "r1", "tool": "mail_send", "status": "open"}]),
    CardsStub([{"id": "c1", "run": "r1", "tool": "mail_trash", "status": "pending"}]),
    CardsStub([{"id": "c1", "run": "other", "tool": "mail_send", "status": "pending"}]),
])
async def test_write_without_an_approved_card_for_this_run_sends_nothing(store, cards):
    made, senses = tools(store, cards)
    token = CURRENT_RUN.set("r1")
    try:
        with pytest.raises(CommandError, match="Approval-Card"):
            await made["mail_send"](account="ca_o", to="a@example.com", subject="Hi", body="x")
    finally:
        CURRENT_RUN.reset(token)
    assert senses.calls == [] and senses.grants == []


async def test_write_outside_a_run_sends_nothing(store):
    made, senses = tools(store, CardsStub([{"id": "c1", "run": "r1", "tool": "mail_send", "status": "pending"}]))
    with pytest.raises(CommandError, match="Approval-Card"):
        await made["mail_send"](account="ca_o", to="a@example.com", subject="Hi", body="x")
    assert senses.calls == []


async def test_approved_write_uses_a_one_time_grant_bound_to_the_card(store):
    made, senses = tools(store, CardsStub([{"id": "c_7", "run": "r1", "tool": "mail_send", "status": "pending"}]))
    token = CURRENT_RUN.set("r1")
    try:
        await made["mail_send"](account="ca_o", to="a@example.com", subject="Hi", body="x")
    finally:
        CURRENT_RUN.reset(token)
    assert senses.grants == [{"slug": "OUTLOOK_SEND_EMAIL", "account": "ca_o", "card_id": "c_7"}]
    assert senses.calls[0]["grant"] == "g1"


async def test_outlook_organize_moves_in_batches_of_twenty_each_with_its_own_grant(store):
    made, senses = tools(store, CardsStub([{"id": "c1", "run": "r1", "tool": "mail_organize", "status": "pending"}]))
    token = CURRENT_RUN.set("r1")
    try:
        await made["mail_organize"](account="ca_o", message_ids=[f"m{i}" for i in range(45)], destination="f1")
    finally:
        CURRENT_RUN.reset(token)
    assert [len(b["arguments"]["message_ids"]) for b in senses.calls] == [20, 20, 5]
    assert len({b["grant"] for b in senses.calls}) == 3


async def test_gmail_archive_removes_the_inbox_label(store):
    made, senses = tools(store, CardsStub([{"id": "c1", "run": "r1", "tool": "mail_organize", "status": "pending"}]))
    token = CURRENT_RUN.set("r1")
    try:
        await made["mail_organize"](account="ca_g", message_ids=["m1"], destination="Label_7", archive=True)
    finally:
        CURRENT_RUN.reset(token)
    assert senses.calls[0]["arguments"] == {"messageIds": ["m1"], "addLabelIds": ["Label_7"], "removeLabelIds": ["INBOX"]}


def test_write_tools_are_exactly_the_providers_marked_write():
    assert WRITE_TOOLS == {name for name, spec in PROVIDERS.items() if spec["write"]}
    assert "mail_draft" not in WRITE_TOOLS


def test_describe_ask_shows_what_will_leave_the_mac(store):
    card = describe_ask(store, "mail_send", {"account": "ca_o", "to": "a@example.com", "subject": "Hi", "body": "Text"})
    assert card["app"] == "outlook" and card["account"] == "ca_o" and card["to"] == "a@example.com"
    assert card["draft"] == "Text" and card["fields"]["draft_arg"] == "body"
    assert "Hi" in card["title"]
    assert card["cta"] == "Send mail"
    assert set(CTA) == WRITE_TOOLS
    assert describe_ask(store, "create_event", {"title": "x"}) is None
