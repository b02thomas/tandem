"""Prepared action cards: Markdown files are authoritative and the Store is their index."""

from __future__ import annotations

import asyncio
import hashlib
import json
import inspect
import re
import threading
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Collection

import yaml

from tandem_brain.approval import failure_state
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

FRONTMATTER = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)
CARD_FIELDS = ("id", "kind", "app", "account", "goal", "agent", "status", "snooze_until", "pending_until", "run", "tool", "cites", "created", "thread", "title", "why", "to", "cta", "file", "draft", "change", "invoice", "fields", "suggestion", "rule")
STORE_FIELDS = {
    "id": "id", "kind": "kind", "app": "src", "account": "acct", "goal": "goal", "thread": "thread",
    "title": "title", "why": "why", "to": "to", "cites": "cites", "cta": "cta", "tool": "tool",
    "status": "status", "file": "file", "draft": "draft", "change": "change", "invoice": "invoice",
    "fields": "fields", "suggestion": "suggestion", "rule": "rule", "snooze_until": "snooze_until",
}
# Stand-ins that are not a reply yet. Versions up to v0.2.21 wrote the first two into the reply text itself.
CHECK_FIRST = "[Hier bitte finale Antwort kurz prüfen und anpassen.]"
DRAFT_PLACEHOLDERS = (
    "Entwurf wird im Hintergrund erstellt…",
    "Entwurf wird im Hintergrund aus dem Projektkontext erstellt…",
)
REVISABLE = ("title", "why", "to", "draft", "fields")
TOOL_SCHEMA = {
    "name": "cards.prepare",
    "title": "Prepare an action card",
    "description": "Prepare an approval card for an agent action. The card is saved as Markdown and nothing is sent.",
    "inputSchema": {
        "type": "object",
        "properties": {"card": {"type": "object", "additionalProperties": True}},
        "required": ["card"],
        "additionalProperties": False,
    },
}


def unsendable_reply(text: Any) -> bool:
    """True while a reply has no text of its own: empty, or still holding a stand-in."""
    text = str(text or "").strip()
    return not text or any(mark in text for mark in (CHECK_FIRST, *DRAFT_PLACEHOLDERS))


def require_finished_reply(text: Any) -> None:
    if unsendable_reply(text):
        raise CommandError("unfinished_reply", "This reply has no finished text yet. Write or complete it, then send.")


class Cards:
    def __init__(
        self,
        root: str | Path,
        store: Store,
        resume_run: Callable[[dict[str, Any]], Any] | None = None,
        clock: Any = None,
        reject_run: Callable[[dict[str, Any]], Any] | None = None,
        on_notify: Callable[[str, dict[str, Any]], Any] | None = None,
        verify: Callable[[dict[str, Any]], Any] | None = None,
    ):
        self.root = Path(root).expanduser().resolve()
        self.folder = self.root / "Prepared"
        self.store = store
        self.resume_run = resume_run
        self.reject_run = reject_run
        self.on_notify = on_notify
        self.verify = verify  # looks up at the provider what became of a card: "done", "not_done" or None
        self.clock = clock or _RealClock()
        self._lock = threading.RLock()
        self._processing: set[str] = set()

    def bind_loop(self, loop: asyncio.AbstractEventLoop | None = None) -> None:
        """Use the app loop for delayed sends and Store updates."""
        if isinstance(self.clock, _RealClock):
            self.clock.bind_loop(loop or asyncio.get_running_loop())

    def prepare(self, card: dict[str, Any]) -> str:
        if not isinstance(card, dict):
            raise CommandError("bad_card", "card must be an object")
        data = {key: _plain(value) for key, value in card.items() if key in CARD_FIELDS}
        data.setdefault("id", "c_" + uuid.uuid4().hex[:12])
        if card.get("acct"):  # the Store's name for it, which the connectors use
            data.setdefault("account", card["acct"])
        if not isinstance(data["id"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", data["id"]):
            raise CommandError("bad_card", "card id must use letters, numbers, underscores or hyphens")
        data.setdefault("kind", "action")
        data.setdefault("app", "tandem")
        data.setdefault("goal", "")
        data.setdefault("agent", "main")
        data.setdefault("status", "open")
        data.setdefault("tool", "")
        data.setdefault("title", "Prepared action")
        data.setdefault("why", "")
        data.setdefault("cta", "Review")
        data.setdefault("created", self._now().isoformat(timespec="minutes"))
        if data["status"] != "open":
            raise CommandError("bad_card", "new cards start open")
        if self._find(data["id"]):
            raise CommandError("already_exists", f"Card {data['id']} already exists")
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / f"{str(data['created'])[:10]}-{_slug(data['title'])}-{hashlib.sha256(data['id'].encode()).hexdigest()[:16]}.md"
        if path.exists():
            raise CommandError("already_exists", "Another card already occupies this file")
        data["file"] = str(path.relative_to(self.root))
        body = card.get("body") if isinstance(card.get("body"), str) else _body_from_card(card)
        self._write(path, data, body)
        try:
            self._index(path)
        except Exception:
            path.unlink(missing_ok=True)
            raise
        return data["id"]

    def list(self, filter: dict[str, Any] | str | None = None) -> list[dict[str, Any]]:
        self.sync()
        criteria = {"status": filter} if isinstance(filter, str) else filter or {}
        cards = [self._read(path)[0] for path in self._files()]
        return [card for card in cards if all(card.get(key) == value for key, value in criteria.items())]

    def update(self, card_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        """Change a waiting card in its file and in the Store. A change in the Store alone is lost at the next sync."""
        with self._lock:
            card, path = self._required(card_id)
            if card.get("status") in ("pending", "done"):
                raise CommandError("bad_state", f"Card {card_id} is {card.get('status')}")
            body = self._read(path)[1]
            generated = body.strip() == _body_from_card(card).strip()
            card.update(changes)
            self._write(path, card, _body_from_card(card) if generated else body)
            self._index(path)
            return card

    def decide(self, card_id: str, decision: str, edits: dict[str, Any] | None = None) -> dict[str, Any]:
        card, path = self._required(card_id)
        if card.get("status") != "open":
            raise CommandError("bad_state", f"Card {card_id} is {card.get('status')}, not open")
        if decision == "dismiss":
            card["status"] = "dismissed"
            if edits:
                card["fields"] = {**(card.get("fields") or {}), **edits}
            self._write(path, card, self._read(path)[1])
            self._index(path)
            if self.reject_run is not None and card.get("run"):
                # The parked run learns the answer instead of waiting forever; nothing is sent.
                self.clock.call_later(0.0, lambda: self.reject_run(dict(card)))
            return card
        if decision == "done":  # the owner looked it up
            if _outcome(card).get("state") != "unclear":
                raise CommandError("bad_state", f"Card {card_id} has no unclear outcome to settle")
            from tandem_brain.action_journal import ActionJournal

            ActionJournal(self.root).complete(f"card:{card_id}", "Confirmed by the owner")
            return self._archive(card, path, "done", "Confirmed by the owner.")
        if decision != "send":
            raise CommandError("bad_decision", "decision must be send, dismiss or done")
        if self.resume_run is None:
            raise CommandError("not_ready", "No run resumer is configured for this card")
        if _named(card.get("fields") or {}).keys() & {"original", "draft"}:
            edits = {"draft": card.get("draft"), **(edits or {})}  # a waiting run takes the text from the fields
        if edits:
            card["fields"] = {**(card.get("fields") or {}), **edits}
            if isinstance(edits.get("draft"), str):
                card["draft"] = edits["draft"]
        if card.get("kind") in ("email", "reply") and not card.get("run"):  # a parked run brings its own text
            require_finished_reply(card.get("draft"))
        card["status"] = "pending"
        card["pending_token"] = uuid.uuid4().hex
        card["pending_until"] = (self._now() + timedelta(seconds=5)).isoformat(timespec="seconds")
        self._write(path, card, self._read(path)[1])
        self._index(path)
        pending_token = card["pending_token"]
        self.clock.call_later(5.0, lambda: self._finish_send(card_id, pending_token))
        return card

    def revise(self, card_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        """New content for a card nobody has decided yet. The file leads: a change in the Store alone is gone at the next sync.
        Only for cards made with `fields.written`, and only until the owner changes something; their words stay."""
        with self._lock:
            card, path = self._required(card_id)
            if card.get("status") not in ("open", "snoozed"):
                raise CommandError("bad_state", f"Card {card_id} is {card.get('status')}, not open")
            if _touched(card, self._read(path)[1]):
                raise CommandError("edited", f"The owner changed card {card_id}")
            card.update({key: _plain(value) for key, value in changes.items() if key in REVISABLE})
            added = _ADDED.search(self._read(path)[1])
            self._write(path, card, _body_from_card(card) + (f"\n{added.group()}" if added else ""))
            self._index(path)
            return card

    def typed(self, card_id: str, text: str) -> dict[str, Any]:
        """The owner's own wording, saved while they write. `fields.original` keeps what was prepared, to look it up."""
        with self._lock:
            card, _path = self._required(card_id)
            if card.get("status") not in ("open", "snoozed"):
                raise CommandError("bad_state", f"Card {card_id} is {card.get('status')}, not open")
            if not isinstance(text, str):
                raise CommandError("bad_args", "text is required")
            fields = dict(_named(card.get("fields") or {}))
            original = fields.pop("original", card.get("draft") or "")
            return self.update(card_id, {"draft": text, "fields": fields | ({} if text == original else {"original": original})})

    def touched(self, card_id: str) -> bool:
        """Whether the owner changed the card since `fields.written` was set, on the page or in the file."""
        with self._lock:
            card, path = self._required(card_id)
            return _touched(card, self._read(path)[1])

    def undo(self, card_id: str) -> dict[str, Any]:
        with self._lock:
            card, path = self._required(card_id)
            if card.get("status") != "pending" or card_id in self._processing:
                raise CommandError("bad_state", f"Card {card_id} is no longer undoable")
            if card.get("pending_until") and self._now() >= _as_datetime(card["pending_until"]):
                raise CommandError("bad_state", f"Card {card_id}'s undo window has expired")
            card["status"] = "open"
            card.pop("pending_token", None)
            card.pop("pending_until", None)
            self._write(path, card, self._read(path)[1])
            self._index(path)
            return card

    def snooze(self, card_id: str, until: str) -> dict[str, Any]:
        try:
            datetime.fromisoformat(until)
        except (TypeError, ValueError):
            raise CommandError("bad_time", "until must be an ISO local date and time") from None
        card, path = self._required(card_id)
        if card.get("status") != "open":
            raise CommandError("bad_state", f"Card {card_id} is not open")
        card.update(status="snoozed", snooze_until=until)
        self._write(path, card, self._read(path)[1])
        self._index(path)
        return card

    def reopen(self, card_id: str) -> dict[str, Any]:
        card, path = self._required(card_id)
        if card.get("status") != "snoozed":
            raise CommandError("bad_state", f"Card {card_id} is not snoozed")
        card.update(status="open", snooze_until=None)
        self._write(path, card, self._read(path)[1])
        self._index(path)
        return card

    def reopen_due(self, now: datetime | str | None = None) -> list[str]:
        current = _as_datetime(now) if now is not None else self._now()
        reopened = []
        for card in self.list({"status": "snoozed"}):
            until = card.get("snooze_until")
            if until and _as_datetime(until) <= current:
                self.reopen(card["id"])
                reopened.append(card["id"])
        return reopened

    def next_reopen_due(self) -> datetime | None:
        due = []
        # Store change listeners call this during sync. Listing would re-enter sync.
        for path in self._files():
            card, _ = self._read(path)
            if card.get("status") != "snoozed":
                continue
            try:
                due.append(_as_datetime(card["snooze_until"]))
            except (KeyError, TypeError, ValueError):
                continue
        return min(due) if due else None

    def note(self, card_id: str, reason: str) -> dict[str, Any]:
        card, path = self._required(card_id)
        _, body = self._read(path)
        body = f"{body.rstrip()}\n\n## Owner Note\n{reason.strip()}\n"
        self._write(path, card, body)
        self._index(path)
        return card

    def sync(self) -> None:
        """Rebuild/update the Store index from every Prepared card file, including hand edits."""
        files = {card["id"]: path for path in self._files() for card, _ in [self._read(path)]}
        indexed = {row["id"]: row for row in self.store.read({"entity": "card"})}
        for card_id, path in files.items():
            self._index(path, indexed.get(card_id))
        for card_id in indexed.keys() - files.keys():
            self.store.apply({"entity": "card", "op": "delete", "id": card_id}, by="agent")

    async def _finish_send(self, card_id: str, pending_token: str) -> None:
        from tandem_brain.action_journal import ActionJournal

        with self._lock:
            try:
                card, path = self._required(card_id)
            except CommandError:
                return
            if card.get("status") != "pending" or card.get("pending_token") != pending_token or card_id in self._processing:
                return
            self._processing.add(card_id)
        journal = ActionJournal(self.root)
        jkey = f"card:{card_id}"
        state = reason = code = ""
        repeatable = True
        try:
            if _outcome(card).get("state") == "unclear":
                if await self._look_up(card) == "done":
                    journal.complete(jkey, "Found at the provider")
                else:  # the owner was asked and wants it carried out again
                    journal.fail(jkey, "Outcome unclear; repeated by the owner")
            gate = journal.begin(
                jkey,
                tool=str(card.get("tool") or card.get("kind") or "card"),
                target=str(card.get("thread") or card.get("title") or card_id),
                run_id=str(card.get("run") or ""),
            )
            if gate["decision"] == "skip":
                outcome = {"status": "already_completed", "prior": gate["entry"].get("result")}
            elif gate["decision"] == "blocked":
                raise CommandError("uncertain_action", gate["reason"])
            else:
                outcome = self.resume_run(card)
                if inspect.isawaitable(outcome):
                    outcome = await outcome
                journal.complete(jkey, _outcome_text(outcome))
        except Exception as error:
            state, reason, repeatable = failure_state(error), str(error), getattr(error, "repeatable", True)
            code = str(getattr(error, "code", "") or "")
            if state == "unclear":
                found = await self._look_up(card)
                state = {"done": "", "not_done": "failed"}.get(found, state)
            if state:
                journal.fail(jkey, reason)
            else:
                outcome = "Found at the provider."
                journal.complete(jkey, outcome)
        with self._lock:
            self._processing.discard(card_id)
            card, path = self._required(card_id)
            if card.get("status") != "pending" or card.get("pending_token") != pending_token:
                return
            if not state:
                self._archive(card, path, "done", _outcome_text(outcome))
                self._publish("card", {"id": card_id, "status": "done"})
                return
            card["fields"] = {**(card.get("fields") or {}), "outcome": {"state": state, "reason": reason, **({"code": code} if code else {})}}
            text = f"Send attempt failed: {reason}" if state == "failed" else f"Outcome unclear: {reason}"
            if repeatable:
                self._open_again(card, path, text)
            else:
                self._archive(card, path, "failed", text)
        self._publish("card", {"id": card_id, "status": card["status"]})
        self._tell(card, state, reason, repeatable)

    async def _look_up(self, card: dict[str, Any]) -> str | None:
        if self.verify is None:
            return None
        try:
            found = self.verify(card)
            return await found if inspect.isawaitable(found) else found
        except Exception:
            return None  # no answer is no proof either way

    def _tell(self, card: dict[str, Any], state: str, reason: str, repeatable: bool) -> None:
        title = "Ausgang unklar" if state == "unclear" else "Aktion fehlgeschlagen"
        after = "Bitte beim Anbieter nachsehen, bevor du es wiederholst." if state == "unclear" else "Karte wurde wieder geöffnet." if repeatable else "Der Agent weiß Bescheid."
        self._publish("notify", {"kind": "warn", "title": f"{title}: {card.get('title') or card['id']}", "body": f"{reason} — {after}"})

    def _publish(self, event: str, payload: dict[str, Any]) -> None:
        if self.on_notify is None:
            return
        try:
            self.on_notify(event, payload)
        except Exception:
            pass  # the card itself is already saved

    def _open_again(self, card: dict[str, Any], path: Path, text: str) -> None:
        card["status"] = "open"
        card.pop("pending_token", None)
        card.pop("pending_until", None)
        self._write(path, card, self._read(path)[1].rstrip() + f"\n\n## Outcome\n{text}\n")
        self._index(path)

    def _archive(self, card: dict[str, Any], path: Path, status: str, text: str) -> dict[str, Any]:
        card["status"] = status
        for key in ("pending_token", "pending_until", "snooze_until"):
            card.pop(key, None)
        if status == "done" and _outcome(card):
            card["fields"] = {key: value for key, value in card["fields"].items() if key != "outcome"}
        archive = self.folder / "done" / str(card.get("created", self._now().isoformat()))[:7] / path.name
        archive.parent.mkdir(parents=True, exist_ok=True)
        card["file"] = str(archive.relative_to(self.root))
        self._write(archive, card, self._read(path)[1].rstrip() + f"\n\n## Outcome\n{text}\n")
        path.unlink(missing_ok=True)
        self._index(archive)
        return card

    def recover_pending(self) -> list[dict[str, Any]]:
        """Recover cards left in `pending` status after a crash/restart during the 5s undo window (P4.02)."""
        from tandem_brain.action_journal import ActionJournal

        journal = ActionJournal(self.root)
        recovered: list[dict[str, Any]] = []
        with self._lock:
            for path in list(self._files()):
                if "done" in path.relative_to(self.folder).parts:
                    continue
                try:
                    card, body = self._read(path)
                except Exception:
                    continue
                if card.get("status") != "pending":
                    continue
                card_id = str(card.get("id") or path.stem)
                prior = journal.get(f"card:{card_id}")
                card.pop("pending_token", None)
                card.pop("pending_until", None)
                if prior and prior.get("status") == "succeeded":
                    self._archive(card, path, "done", "Recovered after restart: already completed.")
                    recovered.append({"cardId": card_id, "outcome": "archived_done"})
                elif prior and prior.get("status") == "started":
                    card["fields"] = {**(card.get("fields") or {}), "outcome": {
                        "state": "unclear", "reason": "Tandem wurde während der Ausführung beendet."}}
                    self._open_again(card, path, "Interrupted by restart while sending; verify external state before retrying.")
                    recovered.append({"cardId": card_id, "outcome": "blocked_open"})
                else:
                    card["status"] = "open"
                    self._write(path, card, body)
                    self._index(path)
                    recovered.append({"cardId": card_id, "outcome": "reopened"})
        return recovered

    def _now(self) -> datetime:
        now = self.clock.now()
        return _as_datetime(now)

    def _files(self) -> list[Path]:
        if not self.folder.exists():
            return []
        return sorted(self.folder.glob("**/*.md"))

    def _find(self, card_id: str) -> Path | None:
        return next((path for path in self._files() if self._read(path)[0].get("id") == card_id), None)

    def _required(self, card_id: str) -> tuple[dict[str, Any], Path]:
        path = self._find(card_id)
        if path is None:
            raise CommandError("not_found", f"No card {card_id}")
        return self._read(path)[0], path

    def _read(self, path: Path) -> tuple[dict[str, Any], str]:
        try:
            text = path.read_text(encoding="utf-8")
            match = FRONTMATTER.match(text)
            if not match:
                raise ValueError("card must begin with YAML frontmatter")
            data = yaml.safe_load(match.group(1))
            if not isinstance(data, dict):
                raise ValueError("card frontmatter must be a mapping")
            card = {key: _plain(value) for key, value in data.items()}
            if card.get("fields") is not None:
                card["fields"] = _named(card["fields"])
            return card, match.group(2).lstrip("\n")
        except (OSError, UnicodeError, yaml.YAMLError, ValueError) as error:
            raise CommandError("bad_card_file", f"Cannot read {path.name}: {error}") from None

    def _write(self, path: Path, data: dict[str, Any], body: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        normalized = {key: _plain(value) for key, value in data.items() if key in CARD_FIELDS or key == "pending_token"}
        payload = "---\n" + yaml.safe_dump(normalized, sort_keys=False, allow_unicode=True).rstrip() + "\n---\n\n" + body.lstrip("\n")
        temp = path.with_name(path.name + ".tmp")
        temp.write_text(payload, encoding="utf-8")
        temp.replace(path)

    def _index(self, path: Path, old: dict[str, Any] | None = None) -> None:
        card, _ = self._read(path)
        data = {store_key: card.get(card_key) for card_key, store_key in STORE_FIELDS.items()}
        data["src"] = card.get("app", "tandem")
        data["file"] = str(path.relative_to(self.root))
        data["kind"] = card.get("kind", "action")
        data["goal"] = card.get("goal", "")
        data["title"] = card.get("title", "Prepared action")
        data["why"] = card.get("why", "")
        data["cta"] = card.get("cta", "Review")
        data["tool"] = card.get("tool", "")
        data["status"] = card.get("status", "open")
        data["id"] = card["id"]
        current = old or next((row for row in self.store.read({"entity": "card", "id": card["id"]})), None)
        if current is None:
            self.store.apply({"entity": "card", "op": "insert", "data": data}, by="agent")
        elif any(current.get(key) != value for key, value in data.items()):
            self.store.apply({"entity": "card", "op": "update", "id": card["id"], "data": data}, by="agent")


class _RealClock:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    def now(self) -> datetime:
        return datetime.now().astimezone()

    def call_later(self, seconds: float, callback: Callable[[], Any]) -> None:
        if self.loop is None:
            raise CommandError("not_ready", "Card send timer is not bound to the brain event loop")
        self.loop.call_later(seconds, lambda: self.loop.create_task(callback()))


def create_tool(cards: Cards, reserved: Collection[str] = ()) -> Callable[..., Any]:
    """`reserved`: tools that make their own card from the call itself."""
    def prepare(card: dict[str, Any]) -> str:
        """Prepare an approval card in Markdown. Nothing is sent."""
        # An agent neither picks the card's id nor ties it to a run: approving it must not answer another run's ask.
        clean = {key: value for key, value in card.items() if key not in ("id", "run")} if isinstance(card, dict) else card
        if isinstance(clean, dict) and (clean.get("kind") == "calendar_change" or clean.get("tool") in reserved):
            # Its own card says what it will really do; a hand-written title could say anything.
            raise CommandError("bad_card", "Do not prepare this card yourself. Call create_event, calendar.update or calendar.delete: they ask for the approval on their own.")
        return cards.prepare(clean)

    prepare.__name__ = TOOL_SCHEMA["name"]
    prepare.__qualname__ = TOOL_SCHEMA["name"]
    prepare.__doc__ = TOOL_SCHEMA["description"]
    prepare.__signature__ = inspect.Signature([
        inspect.Parameter("card", inspect.Parameter.POSITIONAL_OR_KEYWORD, annotation=dict[str, Any]),
    ], return_annotation=str)
    return prepare


# What versions without `fields.written` left where a reply belongs. It is nobody's own text.
_STAND_IN = re.compile("|".join(["", *map(re.escape, DRAFT_PLACEHOLDERS), rf"Hallo,\n\ndanke für Ihre Nachricht zu „[^\n]*\n\n{re.escape(CHECK_FIRST)}\n\nViele Grüße"]))
_ADDED = re.compile(r"^## (?:Owner Note|Outcome)$.*", re.M | re.S)


def card_mark(card: dict[str, Any]) -> str:
    """Stands for what the owner can change about a prepared mail."""
    return hashlib.sha256(json.dumps([str(card.get(key) or "") for key in ("to", "title", "draft")]).encode("utf-8")).hexdigest()[:16]


def _touched(card: dict[str, Any], body: str) -> bool:
    fields = card.get("fields")
    written = fields.get("written") if isinstance(fields, dict) else None
    known = _STAND_IN.fullmatch(str(card.get("draft") or "").strip()) if written is None else written == card_mark(card)
    return not known or _ADDED.sub("", body).strip().splitlines() != _body_from_card(card).strip().splitlines()


def _outcome(card: dict[str, Any]) -> dict[str, Any]:
    """What the last try left behind: `{state: failed|unclear, reason}`."""
    fields = card.get("fields")
    found = fields.get("outcome") if isinstance(fields, dict) else None
    return found if isinstance(found, dict) else {}


def _named(fields: Any) -> dict[str, Any]:
    """Agents also write fields as `[[name, value], …]`; an outcome needs names to be stored under."""
    if isinstance(fields, dict):
        return fields
    pairs = fields if isinstance(fields, list) else [fields]
    if all(isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str) for pair in pairs):
        return dict(pairs)
    return {str(number): value for number, value in enumerate(pairs, 1)}


def _plain(value: Any) -> Any:
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain(item) for item in value]
    return value


def _slug(value: Any) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(value).lower()).strip("-")
    return slug[:48] or "action"


def _as_datetime(value: datetime | str) -> datetime:
    parsed = datetime.fromisoformat(value) if isinstance(value, str) else value
    if parsed.tzinfo is None:
        return parsed.astimezone()
    return parsed


def _body_from_card(card: dict[str, Any]) -> str:
    sections = []
    for key, heading in (("why", "Why"), ("draft", "Draft")):
        value = card.get(key)
        if value:
            sections.extend((f"## {heading}", str(value)))
    return "\n\n".join(sections) + ("\n" if sections else "")


def _outcome_text(value: Any) -> str:
    if value is None:
        return "Completed."
    if isinstance(value, str):
        return value
    return yaml.safe_dump(_plain(value), sort_keys=False, allow_unicode=True).strip()
