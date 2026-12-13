"""T5.6 cards: Markdown is authoritative, Store is its index, and send stays behind the five-second undo window."""

from datetime import datetime, timedelta

import pytest
import yaml
import inspect

from tandem_brain.cards import Cards, TOOL_SCHEMA, create_tool
from tandem_brain.connectors.fake import Fake
from tandem_brain.errors import CommandError
from tandem_brain.store import Store


class FakeClock:
    def __init__(self):
        self.current = datetime.fromisoformat("2026-12-12T08:00:00").astimezone()
        self.pending = []

    def now(self):
        return self.current

    def call_later(self, delay, fn):
        self.pending.append((self.current + timedelta(seconds=delay), fn))

    async def advance(self, seconds):
        self.current += timedelta(seconds=seconds)
        due = [item for item in self.pending if item[0] <= self.current]
        self.pending = [item for item in self.pending if item[0] > self.current]
        for _, fn in due:
            result = fn()
            if inspect.isawaitable(result):
                await result


@pytest.fixture
def setup(tmp_path):
    store = Store(":memory:")
    clock = FakeClock()
    calls = []
    cards = Cards(tmp_path, store, resume_run=lambda card: calls.append(card["id"]) or {"sent": card["id"]}, clock=clock)
    yield cards, store, clock, calls, tmp_path
    store.close()


def sample_card(**extra):
    return {"id": "c_test", "kind": "reply", "app": "gmail", "account": "Verein", "goal": "Answer a member", "agent": "verein", "thread": "t1", "title": "Reply to Markus", "why": "He asked about the fee.", "to": "Markus", "cta": "Review", "tool": "send_approved(draft_id)", "draft": "Hallo Markus", "body": "## Why\nHe asked about the fee.\n\n## Draft · to Markus\nHallo Markus\n", **extra}


def test_prepare_snooze_and_reopen_due_at_the_exact_time(setup):
    cards, store, _, _, root = setup
    card_id = cards.prepare(sample_card())
    assert card_id == "c_test"
    path = next((root / "Prepared").glob("*.md"))
    frontmatter = yaml.safe_load(path.read_text().split("---\n", 2)[1])
    assert frontmatter["status"] == "open"
    cards.snooze(card_id, "2026-12-12T09:00")
    assert store.read({"entity": "card", "id": card_id})[0]["snooze_until"] == "2026-12-12T09:00"
    assert cards.reopen_due("2026-12-12T08:59") == []
    assert cards.list({"status": "snoozed"})[0]["id"] == card_id
    assert cards.reopen_due("2026-12-12T09:00") == [card_id]
    assert store.read({"entity": "card", "id": card_id})[0]["status"] == "open"


async def test_send_can_be_undone_before_five_seconds_and_does_not_resume(setup):
    cards, store, clock, calls, _ = setup
    card_id = cards.prepare(sample_card())
    cards.decide(card_id, "send")
    assert cards.list({"status": "pending"})[0]["id"] == card_id
    await clock.advance(4.9)
    cards.undo(card_id)
    await clock.advance(0.2)
    assert calls == []
    assert cards.list({"status": "open"})[0]["id"] == card_id
    assert store.read({"entity": "card", "id": card_id})[0]["status"] == "open"


async def test_resend_after_undo_gets_a_new_full_window(setup):
    cards, store, clock, calls, _ = setup
    card_id = cards.prepare(sample_card())
    cards.decide(card_id, "send")
    await clock.advance(4.9)
    cards.undo(card_id)
    cards.decide(card_id, "send")
    await clock.advance(4.9)
    assert calls == []
    await clock.advance(0.2)
    assert calls == [card_id]
    assert store.read({"entity": "card", "id": card_id})[0]["status"] == "done"


async def test_send_resumes_once_then_archives_card_with_outcome(setup):
    cards, store, clock, calls, root = setup
    connector = Fake()
    cards.resume_run = lambda card: calls.append(card["id"]) or connector.send({"approved": True, "id": card["id"]})
    card_id = cards.prepare(sample_card())
    cards.decide(card_id, "send")
    assert calls == []
    await clock.advance(5)
    assert calls == [card_id]
    assert connector.sent == [{"id": card_id}]
    card = cards.list({"status": "done"})[0]
    path = root / card["file"]
    assert path.is_file() and path.parent.name == "2026-12"
    assert "## Outcome\n" in path.read_text()
    assert store.read({"entity": "card", "id": card_id})[0]["status"] == "done"
    await clock.advance(20)
    assert calls == [card_id]
    assert connector.sent == [{"id": card_id}]


def test_fake_connector_refuses_unapproved_sends():
    with pytest.raises(CommandError, match="approved card"):
        Fake().send({"id": "c_test"})


async def test_resume_error_reopens_card_with_a_visible_error(setup):
    cards, store, clock, _, root = setup

    def fail(_card):
        raise RuntimeError("connector unavailable")

    cards.resume_run = fail
    card_id = cards.prepare(sample_card())
    cards.decide(card_id, "send")
    await clock.advance(5)
    assert cards.list({"status": "open"})[0]["id"] == card_id
    assert store.read({"entity": "card", "id": card_id})[0]["status"] == "open"
    assert "connector unavailable" in next((root / "Prepared").glob("*.md")).read_text()


def test_hand_edit_updates_the_store_index(setup):
    cards, store, _, _, root = setup
    card_id = cards.prepare(sample_card())
    path = next((root / "Prepared").glob("*.md"))
    text = path.read_text().replace("Reply to Markus", "Updated subject")
    path.write_text(text)
    cards.list()
    assert store.read({"entity": "card", "id": card_id})[0]["title"] == "Updated subject"


def test_cards_prepare_tool_is_module_owned_and_bound_to_card_service(setup):
    cards, _, _, _, _ = setup
    tool = create_tool(cards)
    assert tool.__name__ == TOOL_SCHEMA["name"] == "cards.prepare"
    assert tool(card={"title": "Prepared from tool"}).startswith("c_")
