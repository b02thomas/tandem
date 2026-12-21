"""Tests for Gmail & Outlook idempotent trash, batch delete, and mail.cleanup_propose."""

from __future__ import annotations

import asyncio

from tandem_brain.connectors.composio import connector_commands
from tandem_brain.store import Store


class FakeSenses:
    def __init__(self, fail_by_mid: dict[str, Exception] | None = None):
        self.fail_by_mid = fail_by_mid or {}
        self.calls: list[tuple[str, str, dict]] = []

    async def call(self, method: str, path: str, body: dict | None = None):
        self.calls.append((method, path, body or {}))
        if path == "/composio/grant":
            return {"grant": "grant_ok"}
        if path == "/composio/execute":
            mid = ((body or {}).get("arguments") or {}).get("message_id", "")
            if mid in self.fail_by_mid:
                raise self.fail_by_mid[mid]
            return {"ok": True}
        raise AssertionError(f"unexpected call {method} {path}")


def _seed(store: Store):
    store.settings_set({
        "mailMsgId.gmail:ca_g:1": "gm_1",
        "mailMsgId.outlook:ca_o:2": "om_2",
        "mailMsgId.gmail:ca_g:3": "gm_3",
        "mailMsgId.gmail:ca_g:4": "gm_4",
    })
    base = {"unread": True, "time": "2026-12-20T09:00:00Z", "snip": "", "body": "", "why": []}
    store.apply({"entity": "thread", "op": "insert", "data": {
        **base, "id": "gmail:ca_g:1", "src": "gmail", "acct": "ca_g",
        "from": "Indeed <donotreply@match.indeed.com>", "subj": "Job Alert München", "score": 55,
    }})
    store.apply({"entity": "thread", "op": "insert", "data": {
        **base, "id": "outlook:ca_o:2", "src": "outlook", "acct": "ca_o",
        "from": "Newsletter <news@example.com>", "subj": "Weekly Sale Promo", "score": -10,
    }})
    store.apply({"entity": "thread", "op": "insert", "data": {
        **base, "id": "gmail:ca_g:3", "src": "gmail", "acct": "ca_g",
        "from": "TradingView", "subj": "Ihr Kaufbeleg #123", "score": 45,
    }})
    store.apply({"entity": "thread", "op": "insert", "data": {
        **base, "id": "gmail:ca_g:4", "src": "gmail", "acct": "ca_g",
        "from": "AlphaTheta", "subj": "Please confirm you'd like to keep your account", "score": 70,
    }})


def test_trash_mail_idempotent_gmail_and_outlook():
    store = Store(":memory:")
    try:
        _seed(store)
        senses = FakeSenses({
            "gm_1": RuntimeError("Message with ID gm_1 is already in trash. Cannot move a message that is already trashed."),
            "om_2": RuntimeError("ErrorItemNotFound: The specified object was not found in the store."),
        })
        cmds = connector_commands(store, senses)
        r1 = asyncio.run(cmds["connectors.trash_mail"]({"id": "gmail:ca_g:1", "confirmed": True}))
        r2 = asyncio.run(cmds["connectors.trash_mail"]({"id": "outlook:ca_o:2", "confirmed": True}))
        assert r1["ok"] is True and r1["alreadyTrashed"] is True
        assert r2["ok"] is True and r2["alreadyTrashed"] is True
        assert not store.read({"entity": "thread", "id": "gmail:ca_g:1"})
        assert not store.read({"entity": "thread", "id": "outlook:ca_o:2"})
    finally:
        store.close()


def test_trash_mail_batch_uses_native_batch_endpoints_for_35_mails():
    store = Store(":memory:")
    try:
        base = {"unread": True, "time": "2026-12-20T09:00:00Z", "snip": "", "body": "", "why": [], "score": -5}
        msg_map = {}
        ids = []
        for i in range(15):
            tid = f"gmail:ca_g:g{i}"
            msg_map[f"mailMsgId.{tid}"] = f"gm_{i}"
            ids.append(tid)
            store.apply({"entity": "thread", "op": "insert", "data": {**base, "id": tid, "src": "gmail", "acct": "ca_g", "from": "news", "subj": f"G{i}"}})
        for i in range(25):
            tid = f"outlook:ca_o:o{i}"
            msg_map[f"mailMsgId.{tid}"] = f"om_{i}"
            ids.append(tid)
            store.apply({"entity": "thread", "op": "insert", "data": {**base, "id": tid, "src": "outlook", "acct": "ca_o", "from": "news", "subj": f"O{i}"}})
        store.settings_set(msg_map)
        senses = FakeSenses()
        cmds = connector_commands(store, senses)
        res = asyncio.run(cmds["connectors.trash_mail_batch"]({"ids": ids, "confirmed": True}))
        assert res["ok"] is True and res["total"] == 40 and res["trashed"] == 40
        exec_calls = [b for _, p, b in senses.calls if p == "/composio/execute"]
        slugs = [b["slug"] for b in exec_calls]
        # 1 Gmail batch (15 mails) + 2 Outlook batches (20 + 5 mails) = 3 total HTTP calls instead of 40!
        assert slugs == ["GMAIL_BATCH_MODIFY_MESSAGES", "OUTLOOK_BATCH_MOVE_MESSAGES", "OUTLOOK_BATCH_MOVE_MESSAGES"]
        assert store.read({"entity": "thread"}) == []
    finally:
        store.close()


def test_trash_mail_batch_partial_failure_resilience():
    store = Store(":memory:")
    try:
        _seed(store)
        senses = FakeSenses({
            "gm_1": RuntimeError("already in trash"),
            "gm_3": RuntimeError("HTTP 429 rate limit exceeded"),
        })

        orig_call = senses.call

        async def _call(method: str, path: str, body: dict | None = None):
            if path == "/composio/execute" and (body or {}).get("slug") == "GMAIL_BATCH_MODIFY_MESSAGES":
                raise RuntimeError("batch failed due to stale id")
            return await orig_call(method, path, body)

        senses.call = _call
        cmds = connector_commands(store, senses)
        res = asyncio.run(cmds["connectors.trash_mail_batch"]({
            "ids": ["gmail:ca_g:1", "outlook:ca_o:2", "gmail:ca_g:3"],
            "confirmed": True,
        }))
        assert res["total"] == 3
        assert res["alreadyTrashed"] == 1
        assert res["trashed"] == 1
        assert len(res["failed"]) == 1 and res["failed"][0]["id"] == "gmail:ca_g:3"
        assert store.read({"entity": "thread", "id": "gmail:ca_g:3"})
    finally:
        store.close()


def test_cleanup_propose_keeps_receipts_and_priority_unchecked():
    store = Store(":memory:")
    try:
        _seed(store)
        cmds = connector_commands(store, FakeSenses())
        res = cmds["mail.cleanup_propose"]({"src": "all", "postToChat": True, "agent": "main"})
        by_id = {x["id"]: x for x in res["card"]["items"]}
        assert by_id["gmail:ca_g:1"]["suggested"] is True
        assert by_id["outlook:ca_o:2"]["suggested"] is True
        assert by_id["gmail:ca_g:3"]["suggested"] is False
        assert by_id["gmail:ca_g:4"]["suggested"] is False
        msgs = store.read({"entity": "message"})
        assert any((m.get("card") or {}).get("kind") == "mail_cleanup" for m in msgs)
    finally:
        store.close()


def test_outlook_resolves_conversation_id_to_message_id():
    store = Store(":memory:")
    try:
        store.apply({"entity": "thread", "op": "insert", "data": {
            "id": "outlook:ca_o:AAQkConv123", "src": "outlook", "acct": "ca_o",
            "unread": True, "time": "2026-12-20T09:00:00Z", "from": "News", "subj": "Promo",
            "snip": "", "body": "", "why": [], "score": -5,
        }})
        calls = []

        class LookupSenses:
            async def call(self, method: str, path: str, body: dict | None = None):
                calls.append((path, body or {}))
                if path == "/composio/grant":
                    return {"grant": "g_ok"}
                if path == "/composio/execute" and (body or {}).get("slug") == "OUTLOOK_LIST_MESSAGES":
                    return {"value": [{"id": "AAMkRealMessageId999"}]}
                if path == "/composio/execute" and (body or {}).get("slug") == "OUTLOOK_MOVE_MESSAGE":
                    assert body["arguments"]["message_id"] == "AAMkRealMessageId999"
                    return {"ok": True}
                raise AssertionError(f"unexpected {path} {body}")

        cmds = connector_commands(store, LookupSenses())
        res = asyncio.run(cmds["connectors.trash_mail"]({"id": "outlook:ca_o:AAQkConv123", "confirmed": True}))
        assert res["ok"] is True and res["messageId"] == "AAMkRealMessageId999"
        assert store.settings_get().get("mailMsgId.outlook:ca_o:AAQkConv123") == "AAMkRealMessageId999"
        assert not store.read({"entity": "thread", "id": "outlook:ca_o:AAQkConv123"})
    finally:
        store.close()
