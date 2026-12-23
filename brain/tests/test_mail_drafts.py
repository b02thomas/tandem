"""AI drafts for reply cards: written by the chat model, kept in the card file, and never sent unfinished.

All mails are invented and nothing leaves this computer: the model is a small local server, the mail service a list."""

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from tandem_brain import main
from tandem_brain.cards import Cards, unsendable_reply
from tandem_brain.config import Config
from tandem_brain.connectors import composio
from tandem_brain.errors import CommandError
from tandem_brain.events import Hub
from tandem_brain.models_settings import ModelSettings
from tandem_brain.store import Store

OLD_PLACEHOLDER = "Entwurf wird im Hintergrund erstellt…"


@pytest.fixture
def desk(tmp_path):
    store = Store(tmp_path / "t.db")
    sent = []

    async def resume(card):
        sent.append(card["draft"])

    cards = Cards(tmp_path, store, resume_run=resume)
    yield cards, store, sent
    store.close()


async def incoming(cards, store, home, draft_fn, wait=0.05):
    composio._prepare_mail_card(
        cards, store, rid="gmail:acc:1", provider_message_id="m1", src="gmail", account="acc", home=home, draft_fn=draft_fn,
        data={"from": "Kim <kim@firma.example>", "subj": "Termin", "body": "Hallo, passt Dienstag um 10 Uhr?"},
        triage={"score": 90, "route": "inbox", "reasons": ["Frage"]},
    )
    await asyncio.sleep(wait)
    return store.read({"entity": "card"})[0]


def answer(text):
    async def draft(**_mail):
        return text
    return draft


async def broken(**_mail):
    raise RuntimeError("secret detail from the provider")


@pytest.mark.asyncio
async def test_draft_is_kept_in_the_card_file(desk, tmp_path):
    cards, store, _ = desk
    card = await incoming(cards, store, tmp_path, answer("Dienstag passt."))
    assert card["draft"] == "Dienstag passt." and "KI-Entwurf" in card["why"]
    cards.sync()  # the files win over the Store
    card = store.read({"entity": "card"})[0]
    assert card["draft"] == "Dienstag passt." and "draft_state" not in card["fields"]
    assert "## Draft\n\nDienstag passt." in (tmp_path / card["file"]).read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_card_has_no_text_while_the_draft_is_being_written(desk, tmp_path):
    cards, store, _ = desk
    started = asyncio.Event()

    async def slow(**_mail):
        started.set()
        await asyncio.sleep(30)

    card = await incoming(cards, store, tmp_path, slow)
    assert started.is_set() and not card["draft"] and card["fields"]["draft_state"] == "writing"
    for task in list(composio._BG_DRAFT_TASKS):
        task.cancel()


@pytest.mark.asyncio
@pytest.mark.parametrize("draft_fn", [broken, answer(""), answer("   ")])
async def test_failed_draft_says_so_and_leaves_the_text_empty(desk, tmp_path, draft_fn, caplog):
    cards, store, _ = desk
    await incoming(cards, store, tmp_path, draft_fn)
    cards.sync()
    card = store.read({"entity": "card"})[0]
    assert card["status"] == "open" and not card["draft"] and card["fields"]["draft_state"] == "no_answer"
    assert "secret detail" not in json.dumps(card)
    assert "mail draft" in caplog.text


@pytest.mark.asyncio
async def test_missing_chat_model_is_named(desk, tmp_path):
    cards, store, _ = desk

    async def no_model(**_mail):
        raise CommandError("model_required", "Choose a chat model in Settings")

    assert (await incoming(cards, store, tmp_path, no_model))["fields"]["draft_state"] == "no_model"


@pytest.mark.asyncio
async def test_draft_never_replaces_the_owners_own_text(desk, tmp_path):
    cards, store, _ = desk
    ready = asyncio.Event()

    async def late(**_mail):
        await ready.wait()
        return "Text vom Modell"

    card = await incoming(cards, store, tmp_path, late)
    cards.update(card["id"], {"draft": "Mein eigener Text"})
    ready.set()
    await asyncio.sleep(0.05)
    assert store.read({"entity": "card"})[0]["draft"] == "Mein eigener Text"


@pytest.mark.parametrize("text", ["", "  \n", None, OLD_PLACEHOLDER, "Entwurf wird im Hintergrund aus dem Projektkontext erstellt…",
                                  "Hallo,\n\n[Hier bitte finale Antwort kurz prüfen und anpassen.]\n\nViele Grüße"])
def test_unfinished_reply_cannot_be_sent(desk, text):
    cards, store, sent = desk
    card_id = cards.prepare({"kind": "email", "app": "gmail", "account": "acc", "thread": "t", "title": "Termin", "tool": "mail_reply", "draft": text})
    with pytest.raises(CommandError) as error:
        cards.decide(card_id, "send")
    assert error.value.code == "unfinished_reply"
    assert store.read({"entity": "card"})[0]["status"] == "open" and sent == []
    with pytest.raises(CommandError):
        cards.decide(card_id, "send", {"draft": text or ""})
    cards.decide(card_id, "dismiss")


@pytest.mark.asyncio
async def test_own_text_makes_the_reply_sendable(desk):
    cards, _, _ = desk
    cards.bind_loop()
    card_id = cards.prepare({"kind": "email", "app": "gmail", "title": "Termin", "tool": "mail_reply", "draft": OLD_PLACEHOLDER})
    assert cards.decide(card_id, "send", {"draft": "Dienstag passt."})["draft"] == "Dienstag passt."


def test_cards_without_a_reply_are_not_held_back(desk):
    cards, _, _ = desk
    cards.clock.call_later = lambda *_args: None
    for kind, extra in (("file", {}), ("shift", {}), ("email", {"run": "r1"})):  # a parked run brings its own text
        card_id = cards.prepare({"kind": kind, "title": kind, **extra})
        assert cards.decide(card_id, "send")["status"] == "pending"


@pytest.mark.asyncio
@pytest.mark.parametrize("app", ["gmail", "outlook"])
async def test_mail_connectors_refuse_unfinished_text_before_asking_for_a_grant(desk, app):
    class Client:
        async def request_grant(self, *_args):
            raise AssertionError("asked for permission to send")
        execute = request_grant

    connector = {"gmail": composio.Gmail, "outlook": composio.Outlook}[app](desk[1], Client())
    for text in ("", OLD_PLACEHOLDER):
        with pytest.raises(CommandError, match="no finished text"):
            await connector.send({"id": "c1", "account": "ca_1", "approved": True, "to": "a@firma.example", "draft": text})


def test_drafts_interrupted_by_a_restart_are_closed(desk):
    cards, store, _ = desk
    cards.prepare({"id": "old", "kind": "email", "title": "Alt", "draft": OLD_PLACEHOLDER})
    cards.prepare({"id": "new", "kind": "email", "title": "Neu", "draft": "", "fields": {"thread": "t", "draft_state": "writing"}})
    cards.prepare({"id": "good", "kind": "email", "title": "Gut", "draft": "Fertiger Text"})
    cards.prepare({"id": "later", "kind": "email", "title": "Später", "draft": OLD_PLACEHOLDER})
    cards.snooze("later", "2030-01-01T09:00")
    assert composio.close_unfinished_drafts(cards) == 3
    cards.sync()
    rows = {row["id"]: row for row in store.read({"entity": "card"})}
    for card_id in ("old", "new", "later"):
        assert not rows[card_id]["draft"] and rows[card_id]["fields"]["draft_state"] == "stopped"
    assert rows["new"]["fields"]["thread"] == "t" and rows["later"]["status"] == "snoozed"
    assert rows["good"]["draft"] == "Fertiger Text"
    assert composio.close_unfinished_drafts(cards) == 0


def mail_command(cards, store, home, draft_fn):
    store.apply({"entity": "thread", "op": "insert", "data": {
        "id": "gmail:acc:1", "src": "gmail", "acct": "acc", "unread": True, "subj": "Termin", "time": "2026-12-23T09:00:00Z",
        "body": "Passt Dienstag?", "snip": "Passt Dienstag?", "score": 50, "why": [], "from": "kim@firma.example",
    }}, by="agent")
    command = composio.connector_commands(store, object(), cards=cards, home=home, draft_fn=draft_fn)["mail.draft_with_context"]
    return lambda: command({"id": "gmail:acc:1"})


@pytest.mark.asyncio
async def test_new_draft_reopens_a_dismissed_card_for_real(desk, tmp_path):
    cards, store, _ = desk
    draft = mail_command(cards, store, tmp_path, answer("Dienstag passt."))
    first = await draft()
    assert first["aiDrafted"]
    cards.decide(first["cardId"], "dismiss")
    assert (await draft())["cardId"] == first["cardId"]
    cards.sync()
    card = store.read({"entity": "card", "id": first["cardId"]})[0]
    assert card["status"] == "open" and card["draft"] == "Dienstag passt."
    cards.bind_loop()
    assert cards.decide(first["cardId"], "send")["status"] == "pending"


@pytest.mark.asyncio
async def test_draft_after_a_sent_reply_gets_its_own_card(desk, tmp_path):
    cards, store, sent = desk
    draft = mail_command(cards, store, tmp_path, answer("Dienstag passt."))
    first = (await draft())["cardId"]
    cards.bind_loop()
    token = cards.decide(first, "send")["pending_token"]
    assert (await draft())["cardId"] == first  # in the undo window nothing changes
    await cards._finish_send(first, token)
    second = (await draft())["cardId"]
    assert sent == ["Dienstag passt."] and second != first
    assert {row["id"]: row["status"] for row in store.read({"entity": "card"})} == {first: "done", second: "open"}


@pytest.mark.asyncio
async def test_failed_manual_draft_is_named_on_the_card(desk, tmp_path):
    cards, store, _ = desk
    result = await mail_command(cards, store, tmp_path, broken)()
    card = store.read({"entity": "card", "id": result["cardId"]})[0]
    assert not result["aiDrafted"] and card["fields"]["draft_state"] == "no_answer"
    assert unsendable_reply(card["draft"])


@pytest.fixture
def gateway():
    asked = []

    class Gateway(BaseHTTPRequestHandler):
        def do_POST(self):
            asked.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
            body = json.dumps({"id": "1", "object": "chat.completion", "created": 1, "model": "m", "choices": [
                {"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": " Dienstag passt. "}}]}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Gateway)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_port, asked
    server.shutdown()
    server.server_close()


MAIL = {"sender": "Kim <kim@firma.example>", "subject": "Termin", "body": "Passt Dienstag?"}


@pytest.mark.asyncio
async def test_drafter_asks_the_chat_model_without_tools(gateway, tmp_path):
    port, asked = gateway
    draft = main._mail_drafter(Config(token="t", home=tmp_path, brain_port=0, senses_port=port))
    with pytest.raises(CommandError) as error:
        await draft(**MAIL)
    assert error.value.code == "model_required" and asked == []
    ModelSettings(tmp_path).set_role("chat", "openai:gpt-test", ["openai:gpt-test"])
    assert await draft(**MAIL, project_name="Garten", project_context="Beet am Dienstag", style_notes=["Per Du"]) == "Dienstag passt."
    question = json.dumps(asked[0]["messages"], ensure_ascii=False)
    assert asked[0]["model"] == "openai:gpt-test" and "tools" not in asked[0]
    assert "temperature" not in asked[0] and not {"max_tokens", "max_completion_tokens"} & set(asked[0])
    assert all(part in question for part in ("Passt Dienstag?", "Beet am Dienstag", "Per Du"))


@pytest.mark.asyncio
async def test_approved_filing_card_moves_the_mail(tmp_path):
    store = Store(tmp_path / "t.db")
    try:
        modules = main.compose_modules(Config(token="ab" * 32, home=tmp_path, brain_port=0, senses_port=0), store, Hub())
        filed = []

        async def file_mail(args):
            filed.append(args)
            return {"moved": True}

        modules.card_commands["connectors.file_mail"] = file_mail
        cards = modules.cards
        cards.bind_loop()
        card_id = cards.prepare({"kind": "file", "app": "gmail", "title": "Rechnung", "tool": "connectors.file_mail", "fields": {"folder": "Finance", "thread": "gmail:acc:1"}})
        await cards._finish_send(card_id, cards.decide(card_id, "send")["pending_token"])
        assert filed == [{"id": "gmail:acc:1", "folder": "Finance"}]
        assert store.read({"entity": "card", "id": card_id})[0]["status"] == "done"
    finally:
        store.close()
