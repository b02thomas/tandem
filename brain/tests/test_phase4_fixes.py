import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from tandem_brain.action_journal import ActionJournal
from tandem_brain.cards import Cards
from tandem_brain.chat import Chat
from tandem_brain.connectors.composio import Gmail, Outlook
from tandem_brain.harness.runner import Harness
from tandem_brain.memory import Memory
from tandem_brain.store import Store
from tandem_brain.voice import VoiceBridge


def test_voice_live_session_collapses_into_single_card_and_ends(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    memory = Memory(tmp_path)
    try:
        bridge = VoiceBridge(tmp_path, store=store, chat=None, harness=None, memory=memory)
        r1 = bridge.record_turn(
            user="Erinnere mich an die Rechnung vom Verein.",
            assistant="Notiert, ich habe es gespeichert.",
            via="gemini-live",
            session_id="sess_01",
        )
        r2 = bridge.record_turn(
            user="Öffne bitte Aside.",
            assistant="Ich habe Aside geöffnet.",
            via="gemini-live",
            session_id="sess_01",
        )
        assert r1["messages"] == ["live_sess_01"]
        assert r2["messages"] == ["live_sess_01"]
        msgs = store.read({"entity": "message"})
        assert len(msgs) == 1
        live = msgs[0]["card"]
        assert live["kind"] == "live_session"
        assert live["status"] == "active"
        assert len(live["turns"]) == 2

        ended = bridge.end_session(session_id="sess_01")
        assert ended["found"] is True
        assert ended["turns"] == 2
        assert any("Rechnung" in t for t in ended["tasks"])
        final_msg = store.read({"entity": "message", "id": "live_sess_01"})[0]
        assert final_msg["card"]["status"] == "ended"
    finally:
        store.close()


def test_chat_new_with_context_archives_and_seeds_summary(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        store.apply({"entity": "message", "op": "insert", "data": {
            "id": "m1", "agent": "main", "who": "me", "t": "10:00", "text": "Bitte prüf die offene Vereinsrechnung.",
        }}, by="you")
        store.apply({"entity": "message", "op": "insert", "data": {
            "id": "m2", "agent": "main", "who": "main", "t": "10:01", "text": "Ich lege eine Karte in Prepared an.",
        }}, by="agent")
        chat = Chat(SimpleNamespace(root=tmp_path), store, lambda *_a: None)
        res = chat.new_with_context({"agent": "main", "pinnedFacts": ["Steuerberater-Termin Freitag 14:00"]})
        assert res["ok"] is True
        assert res["archived"] == 2
        archive_file = tmp_path / res["archivePath"]
        assert archive_file.is_file()
        assert "Vereinsrechnung" in archive_file.read_text(encoding="utf-8")

        active = [m for m in store.read({"entity": "message"}) if m.get("agent") == "main"]
        assert len(active) == 1
        ctx = active[0]["card"]
        assert ctx["kind"] == "context_handoff"
        assert ctx["messageCount"] == 2
        assert any("Vereinsrechnung" in t for t in ctx["openTasks"])
        assert "Steuerberater-Termin Freitag 14:00" in ctx["pinnedFacts"]
    finally:
        store.close()


def test_action_journal_prevents_duplicate_and_blocks_in_flight(tmp_path: Path):
    journal = ActionJournal(tmp_path)
    first = journal.begin("card:c1", tool="mail_reply", target="t1", run_id="run_1")
    assert first["decision"] == "proceed"

    # Simulated crash before completion -> retry must be blocked, not re-executed blindly
    crashed = journal.begin("card:c1", tool="mail_reply", target="t1", run_id="run_1")
    assert crashed["decision"] == "blocked"
    assert len(journal.uncertain_for_run("run_1")) == 1

    # Once completed -> retry must skip without duplicating
    journal.complete("card:c1", "sent")
    replay = journal.begin("card:c1", tool="mail_reply", target="t1", run_id="run_1")
    assert replay["decision"] == "skip"


async def test_recover_interrupted_runs_marks_blocked_on_uncertain_action(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        run_id = "run_" + "a" * 32
        run_dir = tmp_path / "Agents" / "main" / "runs" / run_id
        run_dir.mkdir(parents=True)
        (run_dir / "run.json").write_text(json.dumps({
            "id": run_id, "agent": "main", "task": "Send reply", "state": "running",
        }), encoding="utf-8")
        store.apply({"entity": "run", "op": "insert", "data": {
            "id": run_id, "name": "Send reply", "agent": "main", "status": "running", "pct": 50, "note": "Sending", "sandbox": "workspace",
        }}, by="you")
        ActionJournal(tmp_path).begin("card:c99", tool="mail_reply", run_id=run_id)

        harness = Harness(tmp_path, models=None)
        recovered = await harness.recover_interrupted(store)
        assert len(recovered) == 1
        assert recovered[0]["outcome"] == "blocked"
        saved = json.loads((run_dir / "run.json").read_text(encoding="utf-8"))
        assert saved["state"] == "blocked"
        row = store.read({"entity": "run", "id": run_id})[0]
        assert row["status"] == "blocked"
    finally:
        store.close()


def test_cards_recover_pending_respects_action_journal(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        cards = Cards(tmp_path, store, resume_run=lambda _c: {"ok": True})
        c_done = cards.prepare({"id": "c_done", "kind": "email", "src": "gmail", "title": "Done", "why": "Test", "cta": "Send", "tool": "mail_reply"})
        c_uncertain = cards.prepare({"id": "c_uncertain", "kind": "email", "src": "gmail", "title": "Uncertain", "why": "Test", "cta": "Send", "tool": "mail_reply"})
        c_fresh = cards.prepare({"id": "c_fresh", "kind": "email", "src": "gmail", "title": "Fresh", "why": "Test", "cta": "Send", "tool": "mail_reply"})
        for cid in (c_done, c_uncertain, c_fresh):
            card, path = cards._required(cid)
            card["status"] = "pending"
            card["pending_token"] = "tok"
            cards._write(path, card, cards._read(path)[1])
            cards._index(path)

        journal = ActionJournal(tmp_path)
        journal.begin("card:c_done", tool="mail_reply")
        journal.complete("card:c_done", "sent")
        journal.begin("card:c_uncertain", tool="mail_reply")

        outcomes = {item["cardId"]: item["outcome"] for item in cards.recover_pending()}
        assert outcomes == {"c_done": "archived_done", "c_uncertain": "blocked_open", "c_fresh": "reopened"}
    finally:
        store.close()


async def test_mail_sync_creates_idempotent_prepared_cards_for_gmail_and_outlook(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        cards = Cards(tmp_path, store, resume_run=lambda _c: {"ok": True})

        class FakeMailClient:
            async def inbox(self, account, page=None):
                return {"messages": [{
                    "messageId": "gm_1",
                    "threadId": "th_1",
                    "sender": "billing@acme.de",
                    "subject": "Rechnung #2026-04 bitte prüfen",
                    "snippet": "Anbei die Rechnung über 450 EUR.",
                    "messageText": "Anbei die Rechnung über 450 EUR. Bitte bis Freitag überweisen.",
                    "messageTimestamp": "2026-12-19T09:00:00Z",
                    "labelIds": ["UNREAD"],
                }]}

            async def outlook_inbox(self, account, page=None):
                return {"messages": [{
                    "id": "om_1",
                    "conversationId": "conv_1",
                    "from": {"emailAddress": {"address": "boss@company.de"}},
                    "subject": "Urgent: Rückmeldung heute nötig?",
                    "bodyPreview": "Kannst du das bitte heute noch bestätigen?",
                    "body": {"content": "Kannst du das bitte heute noch bestätigen?"},
                    "receivedDateTime": "2026-12-19T09:15:00Z",
                    "isRead": False,
                }]}

        client = FakeMailClient()
        gmail = Gmail(store, client, cards=cards, home=tmp_path)
        outlook = Outlook(store, client, cards=cards, home=tmp_path)
        # Opt into lower threshold (40) and finance cards to verify idempotent sync card creation.
        store.settings_set({"mailAutoPrepare": {"enabled": True, "minScore": 40, "includeFinance": True, "llmDraft": False}})

        await gmail.sync("acc_g")
        await gmail.sync("acc_g")  # second sync must not duplicate cards
        await outlook.sync("acc_o")
        await outlook.sync("acc_o")  # second sync must not duplicate cards

        open_cards = [c for c in store.read({"entity": "card"}) if c.get("status") == "open"]
        assert len(open_cards) == 1
        assert open_cards[0]["src"] == "outlook"
        assert open_cards[0]["kind"] == "email"
        assert open_cards[0]["tool"] == "mail_reply"
    finally:
        store.close()


def test_screen_find_and_act_emit_guide_c3_events(tmp_path: Path, monkeypatch):
    from tandem_brain.tools import registry as reg_mod

    store = Store(tmp_path / "tandem.db")
    events: list[tuple[str, dict]] = []
    try:
        monkeypatch.setattr(
            reg_mod._SCREEN_ENGINE,
            "find",
            lambda query, target="front", limit=8: {
                "ok": True,
                "matches": [{"id": "c_1", "label": "Aside öffnen", "bounds": [120, 240, 140, 36]}],
            },
        )
        monkeypatch.setattr(
            reg_mod._SCREEN_ENGINE,
            "act",
            lambda **kwargs: {"ok": True, "executed": True, **kwargs},
        )
        registry = reg_mod.create_registry(store, publish_event=lambda ev, data: events.append((ev, data)))
        fns = {fn.__name__: fn for fn in registry.functions}

        fns["screen.find"](query="Aside öffnen")
        assert len(events) == 1
        assert events[0][0] == "guide.draw"
        assert events[0][1]["style"] == "c3"
        assert events[0][1]["bounds"] == [120, 240, 140, 36]

        fns["screen.act"](action="click", target_label="Aside öffnen", mode="live", approved=True)
        assert len(events) == 2
        assert events[1][0] == "guide.confirm"
        assert events[1][1]["style"] == "c3"
    finally:
        store.close()


def test_mail_triage_batch_and_assign_project_tools(tmp_path: Path):
    from tandem_brain.tools import registry as reg_mod

    store = Store(tmp_path / "tandem.db")
    try:
        for i in range(5):
            store.apply({"entity": "thread", "op": "insert", "data": {
                "id": f"gmail:acc:t{i}", "src": "gmail", "from": f"kunde{i}@solar-gmbh.de",
                "subj": f"Angebot Photovoltaik #{i}", "time": f"2026-12-19T10:0{i}",
                "snip": "Bitte Angebot prüfen", "body": "Details zum Projekt Solar",
                "score": 50 + i, "why": [], "unread": True,
            }}, by="agent")
        registry = reg_mod.create_registry(store)
        fns = {fn.__name__: fn for fn in registry.functions}

        batch = fns["mail.triage_batch"](offset=0, limit=3, filter="unrouted")
        assert batch["total"] == 5
        assert len(batch["threads"]) == 3
        assert batch["has_more"] is True
        assert batch["next_offset"] == 3
        assert batch["clusters"][0]["domain"] == "solar-gmbh.de"

        assigned = fns["mail.assign_project"](
            project_id="solar",
            thread_ids=[t["id"] for t in batch["threads"]],
            keyword="solar-gmbh.de",
        )
        assert assigned["assigned"] == 3
        assert assigned["rule"]["route"] == "solar"
        remaining = fns["mail.triage_batch"](offset=0, limit=10, filter="unrouted")
        assert remaining["total"] == 2
    finally:
        store.close()


async def test_outlook_sync_ignores_odata_nextlink_url_as_page_token(tmp_path: Path):
    store = Store(tmp_path / "tandem.db")
    try:
        calls = []

        class FakeOutlookClient:
            async def outlook_inbox(self, account, page=None):
                calls.append(page)
                if page is not None and page.startswith("https://"):
                    raise RuntimeError("Invalid page_token URL passed to Composio")
                return {
                    "value": [{
                        "id": "om_url_1",
                        "conversationId": "conv_url_1",
                        "from": {"emailAddress": {"address": "info@example.de"}},
                        "subject": "Test Outlook Mail",
                        "bodyPreview": "Hello",
                        "body": {"content": "Hello world"},
                        "receivedDateTime": "2026-12-20T12:00:00Z",
                        "isRead": False,
                    }],
                    "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?$skip=15",
                }

        changes = await Outlook(store, FakeOutlookClient()).sync("ca_test")
        assert calls == [None]
        assert len(changes) == 1
        assert store.read({"entity": "thread", "id": "outlook:ca_test:conv_url_1"})[0]["subj"] == "Test Outlook Mail"
    finally:
        store.close()


def test_prepare_mail_card_skips_automated_newsletter_and_cleans_html(tmp_path: Path):
    from tandem_brain.connectors.composio import _clean_preview, _prepare_mail_card

    store = Store(tmp_path / "tandem.db")
    try:
        cards = Cards(tmp_path, store, resume_run=lambda _c: {"ok": True})
        # Newsletter / noreply mail must NOT create a reply card
        _prepare_mail_card(
            cards, store, rid="gmail:acc:news1", provider_message_id="m1", src="gmail", account="acc",
            data={"from": "Kansas City Chiefs <chiefs@dach.nfl.com>", "subj": "Weihnachten mit den Chiefs",
                  "body": "<html><body><style>.x{color:red}</style><p>Jetzt sichern</p></body></html>"},
            triage={"score": 45, "route": "project:Second Brain", "reasons": []},
        )
        # With default stricter config (minScore=70, includeFinance=False), neither newsletter nor noreply receipt creates a card.
        _prepare_mail_card(
            cards, store, rid="gmail:acc:fin1", provider_message_id="m2", src="gmail", account="acc",
            data={"from": "TradingView <noreply@tradingview.com>", "subj": "Ihr Kaufbeleg",
                  "body": "<!DOCTYPE html><html><head><title>Receipt</title></head><body><p>Beleg 29 EUR</p></body></html>"},
            triage={"score": 45, "route": "finance", "reasons": ["invoice"]},
        )
        assert not [c for c in store.read({"entity": "card"}) if c.get("status") == "open"]
        # When includeFinance=True, a human (non-automated) finance email creates a file card (no reply draft).
        store.settings_set({"mailAutoPrepare": {"enabled": True, "minScore": 70, "includeFinance": True, "llmDraft": False}})
        _prepare_mail_card(
            cards, store, rid="gmail:acc:fin2", provider_message_id="m3", src="gmail", account="acc",
            data={"from": "Steuerkanzlei Huber <kanzlei@huber.de>", "subj": "Rechnung 2026-12",
                  "body": "Anbei unsere Rechnung über 380 EUR."},
            triage={"score": 55, "route": "finance", "reasons": ["invoice"]},
        )
        open_cards = [c for c in store.read({"entity": "card"}) if c.get("status") == "open"]
        assert len(open_cards) == 1
        assert open_cards[0]["kind"] == "file"
        assert "<!DOCTYPE" not in _clean_preview("<!DOCTYPE html><html><body><p>Hallo</p></body></html>")
    finally:
        store.close()


async def test_trash_mail_requires_confirmation_and_uses_provider_grant(tmp_path: Path):
    from tandem_brain.connectors.composio import connector_commands
    from tandem_brain.errors import CommandError

    store = Store(tmp_path / "tandem.db")
    calls = []

    class FakeSenses:
        async def call(self, method, path, body):
            calls.append((method, path, body))
            if path == "/composio/grant":
                return {"grant": "grant_123"}
            return {"ok": True}

    try:
        store.apply({"entity": "thread", "op": "insert", "data": {
            "id": "gmail:ca_g:th99", "src": "gmail", "acct": "ca_g", "from": "spam@example.com",
            "subj": "Werbung", "time": "2026-12-20T10:00:00Z", "snip": "Buy now", "body": "Buy now",
            "score": -10, "why": [], "unread": True,
        }}, by="agent")
        store.settings_set({"mailMsgId.gmail:ca_g:th99": "msg_raw_99"})
        cmds = connector_commands(store, FakeSenses())

        with pytest.raises(CommandError, match="confirmation"):
            await cmds["connectors.trash_mail"]({"id": "gmail:ca_g:th99"})

        res = await cmds["connectors.trash_mail"]({"id": "gmail:ca_g:th99", "confirmed": True})
        assert res["trashed"] is True
        assert res["messageId"] == "msg_raw_99"
        assert store.read({"entity": "thread", "id": "gmail:ca_g:th99"}) == []
        assert any(p == "/composio/grant" and b["slug"] == "GMAIL_MOVE_TO_TRASH" for _, p, b in calls)
        assert any(p == "/composio/execute" and b["slug"] == "GMAIL_MOVE_TO_TRASH" and b["grant"] == "grant_123" for _, p, b in calls)
    finally:
        store.close()


def test_stage_open_normalizes_url_and_publishes_event(tmp_path: Path):
    from tandem_brain.tools import registry as reg_mod

    store = Store(tmp_path / "tandem.db")
    events: list[tuple[str, dict]] = []
    try:
        registry = reg_mod.create_registry(store, publish_event=lambda ev, data: events.append((ev, data)))
        fns = {fn.__name__: fn for fn in registry.functions}
        res = fns["stage.open"](mode="browser", url="google.com", title="Google")
        assert res["ok"] is True
        assert res["url"] == "https://google.com"
        assert len(events) == 1
        assert events[0][0] == "stage.open"
        assert events[0][1]["mode"] == "browser"
        assert events[0][1]["url"] == "https://google.com"
    finally:
        store.close()
