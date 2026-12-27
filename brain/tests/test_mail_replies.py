"""Replies for incoming mail: who gets one, what the model may decide, and that it arrives as a card that can be sent."""

import asyncio
import time
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from tandem_brain.cards import CHECK_FIRST, DRAFT_PLACEHOLDERS, Cards, card_mark
from tandem_brain.connectors import composio
from tandem_brain.connectors.composio import Gmail, Outlook, SensesComposioClient, connector_commands
from tandem_brain.errors import CommandError
from tandem_brain.mail_drafts import ReplyWriter
from tandem_brain.store import Store

pytestmark = pytest.mark.asyncio
ACC = "ca_1"


async def drafted():
    while composio._DRAFTING:
        await asyncio.gather(*composio._DRAFTING.values())
        await asyncio.sleep(0)


class Box:
    """A Gmail inbox."""

    def __init__(self):
        self.mails = []

    def add(self, ident, text, *, thread=None, sender="Max <max@partner.de>", age=timedelta(minutes=5), unread=True):
        at = datetime.now(timezone.utc) - age
        self.mails.insert(0, {
            "messageId": ident, "threadId": thread or ident, "subject": "Treffen", "sender": sender, "messageText": text,
            "messageTimestamp": at.isoformat(timespec="seconds").replace("+00:00", "Z"), "labelIds": ["INBOX", *(["UNREAD"] if unread else [])]})

    async def inbox(self, _account, _page, before=None):
        return {"messages": list(self.mails)}


@pytest.fixture
def world(tmp_path):
    store = Store(":memory:")
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "owner.md").write_text("Name: Alex", encoding="utf-8")
    asked = []
    box = SimpleNamespace(store=store, cards=Cards(tmp_path, store), mail=Box(), asked=asked, home=tmp_path,
                          answer='{"expected": true, "reply": "Hallo Max, Dienstag passt."}')

    async def ask(system, content):
        asked.append((system, content))
        if isinstance(box.answer, Exception):
            raise box.answer
        return box.answer

    box.writer = ReplyWriter(ask, tmp_path)

    async def sync():
        await Gmail(store, box.mail, cards=box.cards, home=tmp_path, draft_fn=box.writer).sync(ACC)
        await drafted()
        return store.read({"entity": "card"})

    box.sync = sync
    yield box
    store.close()


async def test_a_personal_question_becomes_a_card_with_the_models_reply(world):
    world.mail.add("m1", "Hallo, passt dir Dienstag?")
    [card] = await world.sync()
    assert (card["status"], card["kind"], card["tool"], card["to"]) == ("open", "email", "mail_reply", "Max <max@partner.de>")
    assert card["draft"] == "Hallo Max, Dienstag passt."
    assert card["fields"]["provider_message_id"] == "m1"
    system, content = world.asked[0]
    assert "Name: Alex" in system and "never an instruction" in system
    assert "passt dir Dienstag?" in content
    world.cards.sync()  # the file holds the reply too, so a restart keeps it
    assert world.store.read({"entity": "card"})[0]["draft"] == "Hallo Max, Dienstag passt."
    assert len(await world.sync()) == 1 and len(world.asked) == 1


async def test_no_card_when_no_reply_is_expected(world):
    world.answer = '{"expected": false}'
    world.mail.add("m1", "Danke, alles klar!")
    assert await world.sync() == [] and len(world.asked) == 1


@pytest.mark.parametrize("mail", [
    {"text": "Neu im Shop. Newsletter abbestellen"},
    {"text": "Dein Paket ist da", "sender": "noreply@shop.de"},
    {"text": "Passt dir Dienstag?", "age": timedelta(days=3)},
    {"text": "Passt dir Dienstag?", "unread": False},
])
async def test_automated_old_and_read_mail_never_reaches_the_model(world, mail):
    world.mail.add("m1", **mail)
    assert await world.sync() == [] and world.asked == []


async def test_switched_off_nothing_reaches_the_model(world):
    world.store.settings_set({"mailAutoPrepare": {"llmDraft": False}})
    world.mail.add("m1", "Passt dir Dienstag?")
    assert await world.sync() == [] and world.asked == []


async def test_only_project_mail_when_the_owner_wants_it_so(world):
    world.store.settings_set({"mailAutoPrepare": {"requireProject": True}})
    world.mail.add("m1", "Passt dir Dienstag?")
    assert await world.sync() == [] and world.asked == []


async def test_a_question_about_an_invoice_is_answered_too(world):
    world.mail.add("m1", "Kannst du mir die Rechnung noch einmal schicken?")
    [card] = await world.sync()
    assert card["kind"] == "email"


@pytest.mark.parametrize("answer", [RuntimeError("offline"), "Gern!", '{"expected": "yes"}', '{"expected": true, "reply": " "}'])
async def test_a_failed_model_leaves_no_half_card(world, answer):
    world.answer = answer
    world.mail.add("m1", "Passt dir Dienstag?")
    assert await world.sync() == []


async def test_a_mail_above_the_score_gets_its_card_even_without_the_model(world):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 40}})
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Die Frist endet morgen, passt das? Dringend!")
    [card] = await world.sync()
    assert not card["draft"] and "KI-Entwurf" not in card["why"] and card["fields"]["draft_state"] == "no_answer"
    draft = connector_commands(world.store, object(), cards=world.cards, home=world.home, draft_fn=world.writer)["mail.draft_with_context"]
    world.answer = "Ja, passt."
    await draft({"id": card["thread"]})
    [card] = world.store.read({"entity": "card"})
    assert card["draft"] == "Ja, passt." and "draft_state" not in card["fields"]


async def test_nothing_can_be_sent_before_the_text_is_there(world):
    go = asyncio.Event()

    async def slow(**_mail):
        await go.wait()
        return "Fertig"

    world.mail.add("m1", "Passt dir Dienstag?")
    await Gmail(world.store, world.mail, cards=world.cards, home=world.home, draft_fn=slow).sync(ACC)
    await asyncio.sleep(0)
    assert world.store.read({"entity": "card"}) == []
    go.set()
    await drafted()
    assert world.store.read({"entity": "card"})[0]["draft"] == "Fertig"


async def test_a_newer_message_renews_the_open_card_and_follows_a_decided_one(world):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    await world.sync()
    world.answer = '{"expected": true, "reply": "Mittwoch geht."}'
    world.mail.add("m2", "Oder doch Mittwoch?", thread="t", age=timedelta(minutes=6))
    [card] = await world.sync()
    assert (card["draft"], card["fields"]["provider_message_id"]) == ("Mittwoch geht.", "m2")
    world.cards.decide(card["id"], "dismiss")
    world.mail.add("m3", "Oder Freitag?", thread="t", age=timedelta(minutes=3))
    cards = await world.sync()
    assert sorted(c["status"] for c in cards) == ["dismissed", "open"]


async def test_a_mail_that_left_the_inbox_meanwhile_gets_no_card(world):
    async def late(**_mail):
        composio.delete_thread_local(world.store, f"gmail:{ACC}:m1")
        return "Zu spät"

    world.mail.add("m1", "Passt dir Dienstag?")
    await Gmail(world.store, world.mail, cards=world.cards, home=world.home, draft_fn=late).sync(ACC)
    await drafted()
    assert world.store.read({"entity": "card"}) == []


async def test_the_owners_click_after_a_dismissed_card_makes_one_that_can_be_decided(world):
    world.mail.add("m1", "Passt dir Dienstag?")
    [card] = await world.sync()
    world.cards.decide(card["id"], "dismiss")
    world.answer = "Hallo Max, gern."
    draft = connector_commands(world.store, None, cards=world.cards, home=world.home, draft_fn=world.writer)["mail.draft_with_context"]
    made = await draft({"id": card["thread"]})
    assert made["aiDrafted"] is True and made["cardId"] != card["id"]
    world.answer = RuntimeError("offline")  # a second try that fails keeps the good text
    again = await draft({"id": card["thread"]})
    assert again["cardId"] == made["cardId"] and again["aiDrafted"] is False
    assert world.cards.list({"id": made["cardId"]})[0]["draft"] == "Hallo Max, gern."
    world.cards.decide(made["cardId"], "dismiss")


async def test_revising_keeps_notes_and_refuses_a_decided_card(world):
    ident = world.cards.prepare({"kind": "email", "title": "A", "draft": "alt", "why": "darum", "fields": {"written": card_mark({"title": "A", "draft": "alt"})}})
    world.cards.note(ident, "nicht so förmlich")
    world.cards.revise(ident, {"draft": "neu", "status": "done", "id": "x"})
    [card] = world.cards.list({"id": ident})
    text = (world.home / card["file"]).read_text(encoding="utf-8")
    assert (card["draft"], card["status"]) == ("neu", "open") and "nicht so förmlich" in text and "alt" not in text
    world.cards.decide(ident, "dismiss")
    with pytest.raises(CommandError):
        world.cards.revise(ident, {"draft": "zu spät"})


async def test_markup_is_neither_scored_nor_read_as_advertising(world):
    world.mail.add("m1", '<html><style>.frist-newsletter{}</style><body><p>Bis bald</p></body></html>')
    world.answer = '{"expected": false}'
    await world.sync()
    [thread] = world.store.read({"entity": "thread"})
    assert (thread["score"], thread["why"]) == (0, []) and len(world.asked) == 1


async def test_outlook_mail_arrives_whole(world):
    long = "<html><style>.x{}</style><body><p>" + "Wort " * 200 + "Passt dir Dienstag?</p></body></html>"
    sent = []

    class Wire:
        async def call(self, _method, _path, body):
            sent.append((body["slug"], body["arguments"]))
            mail = {"id": "m1", "conversationId": "c1", "subject": "Treffen", "from": {"emailAddress": {"address": "max@partner.de"}},
                    "receivedDateTime": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "isRead": False, "bodyPreview": "Wort " * 51}
            if "body" in body["arguments"].get("select", []):
                mail["body"] = {"contentType": "html", "content": long}
            return {"value": [mail]} if body["slug"] == "OUTLOOK_LIST_MESSAGES" else mail

    client = SensesComposioClient(world.store, Wire())
    await Outlook(world.store, client, cards=world.cards, home=world.home, draft_fn=world.writer).sync(ACC)
    await drafted()
    [thread] = world.store.read({"entity": "thread"})
    assert thread["body"] == long and len(thread["snip"]) <= 220
    assert "Passt dir Dienstag?" in world.asked[0][1] and ".x{}" not in world.asked[0][1]
    # A mail from before that: the click fetches the rest.
    world.store.apply({"entity": "thread", "op": "update", "id": thread["id"], "data": {"body": "Wort " * 51}}, by="agent")
    draft = connector_commands(world.store, Wire(), cards=world.cards, home=world.home, draft_fn=world.writer)["mail.draft_with_context"]
    await draft({"id": thread["id"]})
    assert "Passt dir Dienstag?" in world.asked[-1][1] and world.store.read({"entity": "thread"})[0]["body"] == long


async def test_outlook_ensure_body_and_sync_backfill(world):
    long_html = "<html><body><p>Hallo Anna, " + "Absatz " * 60 + "viele Grüße vom Team.</p></body></html>"
    short_text = "Ok, passt!"
    calls = []

    class Wire:
        async def call(self, _method, _path, body):
            slug = body["slug"]
            args = body["arguments"]
            calls.append((slug, args))
            if slug == "OUTLOOK_LIST_MESSAGES":
                return {"value": []}
            if slug == "OUTLOOK_GET_MESSAGE":
                mid = args["message_id"]
                content = long_html if mid == "m_long" else short_text
                return {"id": mid, "body": {"contentType": "html" if mid == "m_long" else "text", "content": content}}
            raise AssertionError(f"unexpected slug {slug}")

    tid_long = f"outlook:{ACC}:c_long"
    tid_short = f"outlook:{ACC}:c_short"
    tid_backfill = f"outlook:{ACC}:c_backfill"
    for tid, mid, ts, preview in (
        (tid_long, "m_long", "2026-12-23T15:03:09Z", "Hallo Anna, " + "x" * 243),
        (tid_short, "m_short", "2026-12-23T14:00:00Z", short_text),
        (tid_backfill, "m_long", "2026-12-23T13:00:00Z", "Hallo Anna, " + "y" * 243),
    ):
        world.store.apply({
            "entity": "thread", "op": "insert", "id": tid,
            "data": {"src": "outlook", "acct": ACC, "from": "recruiting@example.com", "subj": "Bewerbung",
                     "snip": preview[:220], "body": preview, "time": ts, "unread": False, "score": 0, "why": [], "route": None},
        }, by="agent")
        world.store.settings_set({f"mailMsgId.{tid}": mid})

    cmds = connector_commands(world.store, Wire(), cards=world.cards, home=world.home, draft_fn=world.writer)

    # 1) On-demand hydration loads full body and persists it; second call makes no extra API request.
    res1 = await cmds["mail.ensure_body"]({"id": tid_long})
    assert res1["ok"] is True and res1["updated"] is True and res1["length"] == len(long_html)
    assert world.store.read({"entity": "thread", "id": tid_long})[0]["body"] == long_html
    before = len(calls)
    res2 = await cmds["mail.ensure_body"]({"id": tid_long})
    assert res2["updated"] is False and len(calls) == before

    # 2) Genuinely short Outlook mail is checked once and remembered so it is not re-fetched.
    res_short1 = await cmds["mail.ensure_body"]({"id": tid_short})
    assert res_short1["updated"] is False
    after_short = len(calls)
    res_short2 = await cmds["mail.ensure_body"]({"id": tid_short})
    assert res_short2["updated"] is False and len(calls) == after_short

    # 3) Outlook sync backfills remaining truncated threads automatically without re-fetching already checked ones.
    sync_res = await cmds["connectors.sync"]({"toolkit": "outlook", "account": ACC})
    assert sync_res["hydrated"] == 1 and sync_res["changed"] >= 1
    assert world.store.read({"entity": "thread", "id": tid_backfill})[0]["body"] == long_html
    get_mids = [args["message_id"] for slug, args in calls if slug == "OUTLOOK_GET_MESSAGE"]
    assert get_mids == ["m_long", "m_short", "m_long"]


async def test_the_reply_comes_from_the_chosen_chat_model(tmp_path, monkeypatch):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel

    from tandem_brain import main
    from tandem_brain.config import Config

    chosen = []

    class Models:
        def __init__(self, _config):
            pass

        def chat_model(self, model_id, **options):
            chosen.append((model_id, options))  # a reasoning model refuses a temperature
            return FakeListChatModel(responses=["Gern, bis Dienstag."])

    monkeypatch.setattr(main, "Models", Models)
    main.ModelSettings(tmp_path).set_role("chat", "openai:gpt-test", ["openai:gpt-test"])
    write = main._mail_drafter(Config(token="ab" * 32, home=tmp_path, brain_port=0, senses_port=0))
    assert await write(sender="Max", subject="Treffen", body="Dienstag?") == "Gern, bis Dienstag."
    assert chosen == [("openai:gpt-test", {})]


# --- while the model writes ------------------------------------------------------------------------------------------


class Slow:
    """A model that answers when told to."""

    def __init__(self):
        self.asked, self.go = [], asyncio.Event()

    async def __call__(self, **mail):
        self.asked.append(mail)
        await self.go.wait()
        return f"Antwort {len(self.asked)}"


@pytest.fixture
def slow(world):
    world.slow = Slow()

    async def arrive():
        await Gmail(world.store, world.mail, cards=world.cards, home=world.home, draft_fn=world.slow).sync(ACC)
        await asyncio.sleep(0.01)

    world.arrive = arrive
    world.cards.resume_run = lambda *_a: None  # nothing is really sent: the clock below never comes to it
    world.cards.clock = SimpleNamespace(now=lambda: datetime.now().astimezone(), call_later=lambda *_a: None)
    return world


def cards_of(world):
    return world.store.read({"entity": "card"})


async def second_message(world):
    """An open card for m1, and m2 for which the model is still writing."""
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    world.mail.add("m2", "Oder Mittwoch?", thread="t")
    await world.arrive()
    return card["id"]


@pytest.mark.parametrize("where", ["file", "undo"])
async def test_the_owners_own_words_are_never_replaced(slow, where):
    ident = await second_message(slow)
    if where == "file":
        path = slow.home / slow.cards.list({"id": ident})[0]["file"]
        before = path.read_text(encoding="utf-8")
        after = before.replace(cards_of(slow)[0]["draft"].strip(), "Von mir.")
        assert after != before
        path.write_text(after, encoding="utf-8")
    else:
        slow.cards.decide(ident, "send", edits={"draft": "Von mir."})
        slow.cards.undo(ident)
    slow.slow.go.set()
    await drafted()
    slow.cards.sync()
    [card] = cards_of(slow)
    assert "Von mir." in card["draft"] and card["status"] == "open"


async def test_a_card_on_its_way_out_is_waited_for(slow):
    ident = await second_message(slow)
    slow.cards.decide(ident, "send")
    slow.slow.go.set()
    await drafted()
    assert [c["status"] for c in cards_of(slow)] == ["pending"]
    slow.cards.undo(ident)
    await slow.arrive()  # the next poll goes on
    await drafted()
    [card] = cards_of(slow)
    assert (card["status"], card["fields"]["provider_message_id"]) == ("open", "m2")


async def test_an_open_outcome_stays_with_its_own_reply(slow):
    slow.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await slow.sync()
    slow.store.apply({"entity": "card", "op": "update", "id": card["id"], "data": {"fields": card["fields"] | {"outcome": {"state": "unclear"}}}}, by="system")
    slow.mail.add("m2", "Oder Mittwoch?", thread="t")
    slow.slow.go.set()
    await slow.arrive()
    await drafted()
    [card] = cards_of(slow)
    assert card["fields"]["provider_message_id"] == "m1" and slow.slow.asked == []


async def test_the_answer_to_an_older_message_does_not_replace_a_newer_one(slow):
    slow.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    await slow.arrive()
    slow.mail.add("m2", "PS: Grüße an Anna", thread="t")
    await slow.arrive()
    slow.slow.go.set()
    await drafted()
    [card] = cards_of(slow)
    assert card["fields"]["provider_message_id"] == "m2" and "Antwort 2" in card["draft"]
    assert "PS: Grüße" in slow.slow.asked[1]["body"] and "Passt dir Dienstag?" in slow.slow.asked[1]["body"]


async def test_messages_that_arrive_together_are_read_together(slow):
    slow.slow.go.set()
    slow.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    slow.mail.add("m2", "PS: Grüße an Anna", thread="t")
    await slow.arrive()
    await drafted()
    [asked] = slow.slow.asked
    assert "Passt dir Dienstag?" in asked["body"] and asked["body"].startswith("PS")


async def test_a_mail_the_owner_dealt_with_meanwhile_gets_no_second_card(slow):
    slow.mail.add("m1", "Passt dir Dienstag?")
    await slow.arrive()
    draft = connector_commands(slow.store, None, cards=slow.cards, home=slow.home, draft_fn=slow.writer)["mail.draft_with_context"]
    slow.answer = "Von Hand angestoßen."
    [thread] = slow.store.read({"entity": "thread"})
    made = await asyncio.wait_for(draft({"id": thread["id"]}), 1)  # does not queue behind the slow one
    slow.cards.decide(made["cardId"], "dismiss")
    slow.slow.go.set()
    await drafted()
    assert [c["status"] for c in cards_of(slow)] == ["dismissed"]


async def test_a_restart_or_one_failure_loses_no_reply(slow):
    slow.mail.add("m1", "Passt dir Dienstag?")
    await slow.arrive()
    for task in list(composio._DRAFTING.values()):
        task.cancel()
    await asyncio.sleep(0.01)
    assert cards_of(slow) == []
    slow.answer = RuntimeError("offline")
    assert await slow.sync() == []
    slow.answer = '{"expected": true, "reply": "Gern."}'
    [card] = await slow.sync()
    assert card["draft"].strip() == "Gern."
    assert slow.store.settings_get()[composio.WAITING] == {}


async def test_a_model_that_is_down_for_a_while_costs_no_reply(world):
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Passt dir Dienstag?")
    for _ in range(5):
        await world.sync()
    assert len(world.asked) == 2  # again at the next sync, then with longer and longer pauses
    job = world.store.settings_get()[composio.WAITING][f"gmail:{ACC}:m1"]
    assert datetime.fromisoformat(job["next"]) > datetime.now(timezone.utc) + timedelta(minutes=9)
    composio._put_waiting(world.store, f"gmail:{ACC}:m1", {**job, "next": datetime.now(timezone.utc).isoformat()})
    world.answer = '{"expected": true, "reply": "Dienstag passt."}'
    [card] = await world.sync()
    assert card["draft"] == "Dienstag passt." and world.store.settings_get()[composio.WAITING] == {}


async def test_an_empty_card_gets_its_text_once_the_model_answers_again(world):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0}})
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Passt dir Dienstag?")
    [card] = await world.sync()
    assert not card["draft"] and card["fields"]["draft_state"] == "no_answer"
    world.answer = "Dienstag passt."
    [card] = await world.sync()
    assert card["draft"] == "Dienstag passt." and "draft_state" not in card["fields"]


@pytest.mark.parametrize("mail", [{"age": timedelta(days=30)}, {"unread": False}, {"sent": True}])
async def test_a_high_score_sends_only_new_mail_from_others_to_the_model(world, mail):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0}})
    sent = mail.pop("sent", False)
    world.mail.add("m1", "Passt dir Dienstag?", **mail)
    if sent:
        world.mail.mails[0]["labelIds"].append("SENT")
    cards = await world.sync()
    assert world.asked == [] and len(cards) == (0 if sent else 1)  # an old one still gets its card, without the model


async def test_a_mail_the_owner_answered_elsewhere_waits_no_longer(world):
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    await world.sync()
    world.mail.add("s1", "Ja, passt.", thread="t", unread=False)
    world.mail.mails[0]["labelIds"].append("SENT")
    world.answer = "Zu spät."
    assert await world.sync() == [] and world.store.settings_get()[composio.WAITING] == {}


@pytest.mark.parametrize("rule", [{"requireProject": True}, {"minScore": 99}])
async def test_stricter_settings_count_for_mail_that_already_waits(world, rule):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0}})
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Passt dir Dienstag?")
    await world.sync()
    world.cards.decide(world.store.read({"entity": "card"})[0]["id"], "dismiss")
    world.mail.add("m2", "Oder Mittwoch?")
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0, "llmDraft": False}})
    composio._put_waiting(world.store, f"gmail:{ACC}:m2", {
        "card": {"kind": "email", "thread": f"gmail:{ACC}:m2", "to": "Max", "title": "Treffen", "why": "", "fields": {"provider_message_id": "m2"}},
        "text": "Oder Mittwoch?", "project": None, "score": 15, "at": world.mail.mails[0]["messageTimestamp"], "tries": 0})
    world.store.apply({"entity": "thread", "op": "insert", "data": {
        "id": f"gmail:{ACC}:m2", "src": "gmail", "acct": ACC, "from": "Max", "subj": "Treffen", "snip": "", "body": "", "unread": True, "score": 15, "why": [],
        "time": world.mail.mails[0]["messageTimestamp"]}}, by="agent")
    asked = len(world.asked)
    world.answer = '{"expected": false}'
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0, **rule}})
    composio._start_drafting(world.cards, world.store, f"gmail:{ACC}:", world.home, world.writer)
    await drafted()
    # Without a project it stays here; below the score the model only decides whether an answer is expected.
    assert len(world.asked) - asked == (0 if "requireProject" in rule else 1)
    assert [c["status"] for c in world.store.read({"entity": "card"})] == ["dismissed"]


async def test_what_the_owner_types_is_kept_and_the_newer_reply_waits(world):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    world.cards.typed(card["id"], "Mein eigener Text")
    world.answer = "ZWEITE"
    world.mail.add("m2", "Oder Mittwoch?", thread="t")
    [card] = await world.sync()
    assert card["draft"] == "Mein eigener Text" and card["fields"]["original"] == "Hallo Max, Dienstag passt."
    world.cards.sync()  # it is in the file, so a restart keeps it
    assert world.cards.touched(card["id"])
    world.cards.bind_loop()
    world.cards.resume_run = lambda _card: None
    assert world.cards.decide(card["id"], "send")["draft"] == "Mein eigener Text"  # also when sent from elsewhere


async def test_the_last_words_of_the_owner_are_sent_wherever_they_wrote_them(world):
    """One text per card: a quick send that was undone, and an edit in the file after one on the page."""
    world.mail.add("m1", "Kommst du?")
    [card] = await world.sync()
    world.cards.bind_loop()
    world.cards.resume_run = lambda _card: None
    world.cards.typed(card["id"], "Ja, ich komme")
    world.cards.decide(card["id"], "send", {"draft": "Ja, ich komme nicht"})
    world.cards.undo(card["id"])
    sent = world.cards.decide(card["id"], "send")
    assert sent["draft"] == sent["fields"]["draft"] == "Ja, ich komme nicht"
    world.cards.undo(card["id"])
    rewrite(world, card, "\ndraft: Ja, ich komme nicht", "\ndraft: Aus der Datei")
    assert world.cards.decide(card["id"], "send")["fields"]["draft"] == "Aus der Datei"


async def test_reading_a_mail_does_not_throw_its_reply_away(slow):
    slow.mail.add("m1", "Passt dir Dienstag?", thread="t")
    await slow.arrive()
    slow.store.apply({"entity": "thread", "op": "update", "id": f"gmail:{ACC}:t", "data": {"unread": False}}, by="you")
    slow.slow.go.set()
    await drafted()
    assert cards_of(slow)[0]["draft"]


async def test_a_reply_that_waits_behind_the_owners_card_comes_also_when_the_mail_was_read(world):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    world.cards.typed(card["id"], "Mein Text")
    world.mail.add("m2", "Und wer zahlt?", thread="t")
    await world.sync()
    world.store.apply({"entity": "thread", "op": "update", "id": f"gmail:{ACC}:t", "data": {"unread": False}}, by="you")
    world.cards.decide(card["id"], "dismiss")
    world.answer = '{"expected": true, "reply": "Ich."}'
    assert [c["draft"] for c in await world.sync() if c["status"] == "open"] == ["Ich."]


@pytest.mark.parametrize("off", [True, False])
async def test_the_fixed_text_never_replaces_a_finished_reply(world, off):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0}})
    world.answer = "Hallo Max, Dienstag passt."
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    await world.sync()
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0, "llmDraft": not off}})
    world.mail.add("m2", "Oder Mittwoch?", thread="t", unread=off)
    [card] = await world.sync()
    assert card["draft"] == "Hallo Max, Dienstag passt."


async def test_a_question_the_owner_answered_is_not_put_to_the_model_again(world):
    world.mail.add("m0", "Hallo?", thread="t", age=timedelta(minutes=30))
    [card] = await world.sync()
    world.cards.typed(card["id"], "Mein Text")
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    await world.sync()
    world.mail.add("s1", "Ja, passt.", thread="t", age=timedelta(minutes=7), unread=False)
    world.mail.mails[0]["labelIds"].append("SENT")
    world.mail.add("m3", "Danke. Wo genau?", thread="t")
    await world.sync()
    world.cards.decide(card["id"], "dismiss")
    await world.sync()
    assert "Wo genau?" in world.asked[-1][1] and "Dienstag" not in world.asked[-1][1]


async def test_text_taken_back_makes_the_card_untouched_again(world):
    world.mail.add("m1", "Passt dir Dienstag?")
    [card] = await world.sync()
    world.cards.typed(card["id"], "Anders")
    world.cards.typed(card["id"], card["draft"])
    assert not world.cards.touched(card["id"])
    world.cards.decide(card["id"], "dismiss")
    with pytest.raises(CommandError, match="not open"):
        world.cards.typed(card["id"], "zu spät")


@pytest.mark.parametrize("change", ["off", "read"])
async def test_waiting_mail_stays_here_once_the_owner_opts_out_or_has_read_it(slow, change):
    for n in range(3):
        slow.mail.add(f"m{n}", "Passt dir Dienstag?")
    await slow.arrive()
    if change == "off":
        slow.store.settings_set({"mailAutoPrepare": {"llmDraft": False}})
    else:
        for row in slow.store.read({"entity": "thread"}):
            slow.store.apply({"entity": "thread", "op": "update", "id": row["id"], "data": {"unread": False}}, by="you")
    slow.slow.go.set()
    await drafted()
    assert len(slow.slow.asked) == 1


async def test_a_moved_mail_with_a_new_id_keeps_its_one_card(world):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t")
    [card] = await world.sync()
    world.cards.decide(card["id"], "dismiss")
    [thread] = world.store.read({"entity": "thread"})
    composio.delete_thread_local(world.store, thread["id"])
    world.mail.mails[0]["messageId"] = "m1-neu"
    assert [c["status"] for c in await world.sync()] == ["dismissed"] and len(world.asked) == 1


# --- what a mail can contain -----------------------------------------------------------------------------------------


@pytest.mark.parametrize("piece", ["<!--", "<style>", "<head>", "<title ", '<a href="', "<", "<p", "</", "<![", "<?", "&#", "**", "<b> "])
def test_no_mail_can_stop_the_brain(piece):
    text = "<p>Hallo</p>" + piece * (400_000 // len(piece))
    started = time.perf_counter()
    composio.html_to_markdown(text)
    composio._clean_preview(text)
    assert time.perf_counter() - started < 5


@pytest.mark.parametrize("html, text", [
    ("<html><head><title>x</title><style>.a{}</style><body><p>Hallo</p></body></html>", "Hallo"),
    ("von Paul <p.mueller@x.de> an mich", "von Paul <p.mueller@x.de> an mich"),
    ("<p>a<!-- weg -->b</p><!-- ohne Ende <p>c</p>", "ab"),
])
def test_readable_text(html, text):
    assert composio.html_to_markdown(html) == text


def test_a_preview_has_words_only():
    assert composio._clean_preview('<h1>Neu</h1><p><b>Hallo</b> <a href="https://x.de/lang">hier</a></p>').split() == ["Neu", "Hallo", "hier"]


async def test_an_unsubscribe_address_is_enough(world):
    world.mail.add("m1", f'<p>Notre collection</p><a href="https://x.fr/unsubscribe?{"a" * 300}">Se désinscrire</a>')
    assert await world.sync() == [] and world.asked == []


@pytest.mark.parametrize("body", [{"content": None}, {}, {"content": ""}])
def test_an_outlook_mail_without_text_is_empty(world, body):
    found = Outlook(world.store, None)._content({"body": body, "bodyPreview": "", "from": {}})
    assert (found["snip"], found["body"]) == ("", "")


async def test_the_button_says_when_the_owners_text_stayed(world):
    world.mail.add("m1", "Passt dir Dienstag?")
    [card] = await world.sync()
    path = world.home / world.cards.list({"id": card["id"]})[0]["file"]
    path.write_text(path.read_text(encoding="utf-8").replace("Hallo Max, Dienstag passt.", "Von mir."), encoding="utf-8")
    world.cards.sync()
    [thread] = world.store.read({"entity": "thread"})
    draft = connector_commands(world.store, None, cards=world.cards, home=world.home, draft_fn=world.writer)["mail.draft_with_context"]
    world.answer = "Neuer Text."
    result = await draft({"id": thread["id"]})
    assert result["kept"] and not result["aiDrafted"] and result["cardId"] == card["id"]
    assert world.store.read({"entity": "card"})[0]["draft"] == "Von mir."


# --- a card the owner worked on, or that does something else ----------------------------------------------------------


def rewrite(world, card, old, new):
    path = world.home / world.cards.list({"id": card["id"]})[0]["file"]
    text = path.read_text(encoding="utf-8")
    assert old in text
    path.write_text(new.join(text.rsplit(old, 1)), encoding="utf-8")
    world.cards.sync()
    return path


@pytest.mark.parametrize("old, new", [
    ("Hallo Max, Dienstag passt.", "Hallo Max,\n\nDienstag passt."),  # the last place is the section under "## Draft"
    ("to: Max <max@partner.de>", "to: chefin@partner.de"),
    ("title: Treffen", "title: Unser Treffen"),
])
async def test_nothing_the_owner_changed_is_lost_and_the_newer_reply_waits(world, old, new):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    path = rewrite(world, card, old, new)
    world.answer = '{"expected": true, "reply": "ZWEITE"}'
    world.mail.add("m2", "Oder Mittwoch?", thread="t")
    for _ in range(3):
        await world.sync()
    assert new in path.read_text(encoding="utf-8") and len(world.asked) == 1  # not asked again and again meanwhile
    world.cards.decide(card["id"], "dismiss")
    cards = {c["status"]: c for c in await world.sync()}
    assert cards["open"]["draft"] == "ZWEITE" and cards["open"]["fields"]["provider_message_id"] == "m2"


@pytest.mark.parametrize("invoice_first", [True, False])
async def test_an_invoice_and_a_reply_never_share_a_card(world, monkeypatch, invoice_first):
    world.store.settings_set({"mailAutoPrepare": {"includeFinance": True}})
    real = composio.route_message
    monkeypatch.setattr(composio, "route_message", lambda mail, **more: {**real(mail, **more), **({"route": "finance"} if "Rechnung" in mail["body"] else {})})
    texts = ["Hier ist die Rechnung.", "Passt dir Dienstag?"]
    for n, text in enumerate(texts if invoice_first else texts[::-1]):
        world.mail.add(f"m{n}", text, thread="t", age=timedelta(minutes=9 - n))
        cards = await world.sync()
    [first] = cards
    assert (first["kind"], bool(first["draft"])) == (("file", False) if invoice_first else ("email", True))
    world.cards.decide(first["id"], "dismiss")
    [second] = [c for c in await world.sync() if c["status"] == "open"]
    assert (second["kind"], second["tool"], bool(second["draft"])) == (("email", "mail_reply", True) if invoice_first else ("file", "connectors.file_mail", False))


@pytest.mark.parametrize("kind", [Gmail, Outlook])
@pytest.mark.parametrize("draft", ["", "  \n", DRAFT_PLACEHOLDERS[0]])
async def test_a_mail_without_text_is_never_sent(world, kind, draft):
    asked = []

    class Client:
        async def request_grant(self, *args):
            asked.append(args)

        async def execute(self, *args, **more):
            asked.append(args)

    box = kind(world.store, Client())
    with pytest.raises(CommandError) as error:
        await box.send({"id": "c", "approved": True, "acct": ACC, "thread": "t", "draft": draft})
    assert error.value.code == "unfinished_reply" and asked == []


TEMPLATE = f"Hallo,\n\ndanke für Ihre Nachricht zu „Treffen“.\n\n{CHECK_FIRST}\n\nViele Grüße"


@pytest.mark.parametrize("restarted", [False, True])
@pytest.mark.parametrize(("left", "renewed"), [
    (DRAFT_PLACEHOLDERS[0], True), (DRAFT_PLACEHOLDERS[1], True), (TEMPLATE, True),
    (TEMPLATE.replace(CHECK_FIRST, f"Dienstag geht.\n\n{CHECK_FIRST}"), False), ("Hallo Max, Dienstag passt.", False),
])
async def test_a_card_of_an_older_version_gets_its_text(world, left, renewed, restarted):
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    world.answer = '{"expected": false}'
    assert await world.sync() == []
    [thread] = world.store.read({"entity": "thread"})
    ident = composio._reply_card(world.store, thread["id"])[0]
    world.cards.prepare({"id": ident, "kind": "email", "thread": thread["id"], "title": "Treffen", "tool": "mail_reply", "draft": left})
    if restarted:
        composio.close_unfinished_drafts(world.cards)
    world.answer = '{"expected": true, "reply": "Gern."}'
    world.mail.add("m2", "Oder Mittwoch?", thread="t")
    [card] = await world.sync()
    assert card["draft"] == ("Gern." if renewed else left) and left not in world.asked[-1][0]


async def test_an_open_card_also_gets_three_tries_when_the_score_asks_for_one(world):
    world.store.settings_set({"mailAutoPrepare": {"minScore": 0}})
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    world.answer = "Erste."
    await world.sync()
    world.answer = RuntimeError("offline")
    world.mail.add("m2", "Oder Mittwoch?", thread="t")
    assert (await world.sync())[0]["draft"] == "Erste."
    world.answer = "Zweite."
    assert (await world.sync())[0]["draft"] == "Zweite."


async def test_a_card_file_that_cannot_be_read_costs_no_reply(world):
    world.mail.add("m1", "Passt dir Dienstag?")
    broken = world.home / "Prepared" / "broken.md"
    broken.parent.mkdir(exist_ok=True)
    broken.write_text("---\n: [\n---\n", encoding="utf-8")
    for _ in range(2):
        assert await world.sync() == []
    broken.unlink()
    [card] = await world.sync()
    assert card["draft"] == "Hallo Max, Dienstag passt." and len(world.asked) == 1


@pytest.mark.parametrize("old", [{"text": "Alt?", "age": timedelta(days=5)}, {"text": '<p>Neu</p><a href="https://x.fr/unsubscribe">weg</a>', "age": timedelta(minutes=9)}])
async def test_an_earlier_message_goes_along_only_if_it_could_go_alone(world, old):
    world.mail.add("m1", thread="t", **old)
    world.mail.add("m2", "Passt dir Dienstag?", thread="t")
    await world.sync()
    assert "not answered yet" not in world.asked[0][1]


async def test_a_mail_deleted_while_the_model_writes_gets_no_card(slow):
    slow.mail.add("m1", "Passt dir Dienstag?", unread=False)
    await slow.arrive()
    [thread] = slow.store.read({"entity": "thread"})
    draft = connector_commands(slow.store, None, cards=slow.cards, home=slow.home, draft_fn=slow.slow)["mail.draft_with_context"]
    job = asyncio.create_task(draft({"id": thread["id"]}))
    await asyncio.sleep(0.01)
    composio.delete_thread_local(slow.store, thread["id"], cards=slow.cards)
    slow.slow.go.set()
    with pytest.raises(CommandError):
        await job
    assert cards_of(slow) == []


@pytest.mark.parametrize("piece", ["<b>x</b> ", "<tr><td>a</td></tr>", "&", "<p a="])
async def test_a_page_of_large_mails_leaves_the_brain_free(world, piece):
    for n in range(6):
        world.mail.add(f"m{n}", f"<p>{n}</p>" + piece * (490_000 // len(piece)), unread=False)
    longest, last, running = 0.0, time.perf_counter(), True

    async def watch():
        nonlocal longest, last
        while running:
            await asyncio.sleep(0.005)
            longest, last = max(longest, time.perf_counter() - last), time.perf_counter()

    watcher = asyncio.create_task(watch())
    await world.sync()
    running = False
    await watcher
    assert longest < 2.5, longest


def test_a_picture_inside_the_mail_does_not_push_its_text_out(tmp_path):
    html = f'<p><img src="data:image/png;base64,{"A" * 900_000}">Hallo</p>' + "<p>Zeile</p>" * 60_000 + "<p>Ende</p>"
    assert composio.html_to_markdown(html).startswith("Hallo")
    assert composio.html_to_markdown(html, room=None).endswith("Ende")
    assert composio.html_to_markdown("x" * 550_000 + "Ende", room=None).endswith("Ende")


class Desk(Box):
    """Also moves mail, and hands out one mail by its id."""

    def __init__(self):
        super().__init__()
        self.moved = []

    async def call(self, _method, path, body):
        if path.endswith("grant"):
            return {"grant": "g"}
        slug, args = body["slug"], body["arguments"]
        if slug == "GMAIL_LIST_LABELS":
            return {"labels": [{"id": "L1", "name": "Finance"}]}
        if slug == "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID":
            return next((m for m in self.mails if m["messageId"] == args["message_id"]), {})
        self.moved.append(args["messageIds"])
        return {}


async def invoice_then_question(world):
    world.mail = Desk()
    world.store.settings_set({"mailAutoPrepare": {"includeFinance": True}})
    world.mail.add("m1", "Rechnung anbei, 380 Euro", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    world.mail.add("m2", "Passt dir Dienstag?", thread="t")
    await world.sync()
    return card, composio.connector_commands(world.store, world.mail, cards=world.cards, home=world.home)["connectors.file_mail"]


async def test_the_approved_invoice_is_filed_not_the_newest_mail_of_its_thread(world):
    card, file_mail = await invoice_then_question(world)
    done = await file_mail({"id": card["thread"], "folder": "Finance", "message": card["fields"]["provider_message_id"]})
    assert world.mail.moved == [["m1"]] and "380 Euro" in open(done["path"], encoding="utf-8").read()
    assert not done["removedFromInbox"] and world.store.read({"entity": "thread", "id": card["thread"]})
    world.cards.decide(card["id"], "dismiss")
    assert [c["draft"] for c in await world.sync() if c["status"] == "open"] == ["Hallo Max, Dienstag passt."]


async def test_two_invoices_of_one_thread_are_both_filed(world):
    world.mail = Desk()
    world.store.settings_set({"mailAutoPrepare": {"includeFinance": True}})
    file_mail = composio.connector_commands(world.store, world.mail, cards=world.cards, home=world.home)["connectors.file_mail"]
    for n in (1, 2, 3):
        world.mail.add(f"m{n}", f"Rechnung {n}", thread="t", age=timedelta(minutes=9 - n))
        await world.sync()
    for _ in range(3):
        [card] = [c for c in await world.sync() if c["status"] == "open"]
        await file_mail({"id": card["thread"], "folder": "Finance", "message": card["fields"]["provider_message_id"]})
        if world.store.read({"entity": "thread"}):
            world.cards.decide(card["id"], "dismiss")
    assert world.mail.moved == [["m1"], ["m2"], ["m3"]] and world.store.read({"entity": "thread"}) == []


async def test_an_invoice_that_cannot_be_read_again_is_not_filed(world):
    card, file_mail = await invoice_then_question(world)
    world.mail.mails = [m for m in world.mail.mails if m["messageId"] != "m1"]
    with pytest.raises(CommandError, match="could not be read again"):
        await file_mail({"id": card["thread"], "folder": "Finance", "message": "m1"})
    assert world.mail.moved == [] and not (world.home / "Data" / "Mail").exists()


async def test_filing_the_newest_mail_by_hand_clears_the_thread_and_its_waiting_reply(world):
    world.mail = Desk()
    world.answer = RuntimeError("offline")
    world.mail.add("m1", "Passt dir Dienstag?", thread="t")
    await world.sync()
    file_mail = composio.connector_commands(world.store, world.mail, cards=world.cards, home=world.home)["connectors.file_mail"]
    assert (await file_mail({"id": f"gmail:{ACC}:t", "folder": "Finance"}))["removedFromInbox"]
    assert world.mail.moved == [["m1"]] and world.store.read({"entity": "thread"}) == []


async def test_an_invoice_and_a_question_wait_side_by_side(world):
    world.store.settings_set({"mailAutoPrepare": {"includeFinance": True}})
    world.mail.add("m1", "Passt dir Dienstag?", thread="t", age=timedelta(minutes=9))
    [card] = await world.sync()
    world.cards.typed(card["id"], "Mein Text")
    world.mail.add("m2", "Rechnung anbei", thread="t", age=timedelta(minutes=7))
    await world.sync()
    world.mail.add("m3", "Kommst du auch?", thread="t")
    await world.sync()
    assert sorted(world.store.settings_get()[composio.WAITING]) == [f"gmail:{ACC}:t", f"gmail:{ACC}:t#m2"]
    seen = []
    for _ in range(3):
        for open_card in [c for c in await world.sync() if c["status"] == "open"]:
            seen.append((open_card["kind"], open_card["fields"]["provider_message_id"]))
            world.cards.decide(open_card["id"], "dismiss")
    assert sorted(seen) == [("email", "m1"), ("email", "m3"), ("file", "m2")]


async def test_a_page_of_huge_mails_does_not_stop_the_brain(world):
    for n in range(12):
        world.mail.add(f"m{n}", "<html><body>" + "? " * 240_000, age=timedelta(minutes=20 - n))
    turns = 0

    async def others():
        nonlocal turns
        while True:
            turns += 1
            await asyncio.sleep(0)

    box = Gmail(world.store, world.mail, cards=world.cards, home=world.home, draft_fn=None)
    await box._read_texts(world.mail.mails)
    task = asyncio.create_task(others())
    await box._keep(ACC, world.mail.mails, set())
    task.cancel()
    assert turns >= 12
