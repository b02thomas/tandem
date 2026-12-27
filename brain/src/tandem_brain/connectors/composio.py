"""Composio BYOK Multi-Account Connectors (Phase 2 M14 · CONTRACTS §14):
Priority 1a: Outlook · Priority 1b: Gmail · Priority 2: Google/Outlook Calendar & Google Drive/OneDrive.
Every external write/send action requires an approved Approval-Card and a one-time grant token."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from datetime import date, datetime, time as clock_time, timedelta, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
import asyncio
import hashlib
import html as html_mod
import logging
from pathlib import Path
import re
import time
from tandem_brain.triage import route_message
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from tandem_brain.calc.calendar import calendar_week, event_date
from tandem_brain.cards import CHECK_FIRST, DRAFT_PLACEHOLDERS, card_mark, require_finished_reply, unsendable_reply
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

log = logging.getLogger(__name__)


log = logging.getLogger("tandem_brain.connectors")


class SensesComposioClient:
    def __init__(self, store: Store, senses: Any):
        self.senses = senses
        self.user_id = store.settings_get().get("composioUserId")
        if not self.user_id:
            self.user_id = str(uuid4())
            store.settings_set({"composioUserId": self.user_id})

    async def link(self, toolkit: str, alias: str = "") -> dict[str, Any]:
        return await self.senses.call("POST", "/composio/link", {
            "toolkit": toolkit, "alias": alias, "user_id": self.user_id,
        })

    async def link_status(self, request_id: str) -> dict[str, Any]:
        return await self.senses.call("GET", f"/composio/link/{request_id}", {})

    async def accounts(self) -> dict[str, Any]:
        return await self.senses.call("GET", f"/composio/accounts?user_id={self.user_id}", {})

    async def disconnect(self, account_id: str) -> dict[str, Any]:
        return await self.senses.call("DELETE", f"/composio/accounts/{account_id}", {})

    async def request_grant(self, slug: str, account: str, card_id: str) -> str:
        res = await self.senses.call("POST", "/composio/grant", {
            "slug": slug, "account": account, "card_id": card_id,
        })
        grant = res.get("grant") if isinstance(res, dict) else None
        if not isinstance(grant, str) or not grant:
            raise CommandError("grant_failed", "Could not obtain one-time approval grant")
        return grant

    async def execute(self, slug: str, account: str, arguments: dict[str, Any] | None = None, *, grant: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "slug": slug, "user_id": self.user_id, "account": account, "arguments": arguments or {},
        }
        if grant is not None:
            payload["grant"] = grant
        return await self.senses.call("POST", "/composio/execute", payload)

    async def inbox(self, account: str, page: str | None, before: datetime | None = None) -> dict[str, Any]:
        """`before` starts at the mail of that second instead of the newest one."""
        args: dict[str, Any] = {"include_payload": True, "max_results": 12}
        if before:
            args["query"] = f"before:{int(before.timestamp()) + 1}"
        if page:
            args["page_token"] = page
        return await self.execute("GMAIL_FETCH_EMAILS", account, args)

    async def outlook_inbox(self, account: str, page: str | None, before: datetime | None = None) -> dict[str, Any]:
        # Without `select` Outlook leaves the text out and gives only its first 255 characters.
        args: dict[str, Any] = {"page_token": page} if page else {"folder": "inbox", "top": 15, "select": OUTLOOK_MAIL}
        if before and not page:  # an Outlook page token carries the whole request
            args["received_date_time_le"] = before.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return await self.execute("OUTLOOK_LIST_MESSAGES", account, args)

    async def gmail_listing(self, account: str, page: str | None) -> dict[str, Any]:
        """The inbox without mail bodies: which threads are there, and which are read."""
        return await self.execute("GMAIL_FETCH_EMAILS", account, {
            "include_payload": False, "max_results": 50, **({"page_token": page} if page else {}),
        })

    async def outlook_listing(self, account: str, page: str | None) -> dict[str, Any]:
        args: dict[str, Any] = {"page_token": page} if page else {
            "folder": "inbox", "top": 100, "select": ["id", "conversationId", "isRead", "receivedDateTime", "parentFolderId"],
        }
        return await self.execute("OUTLOOK_LIST_MESSAGES", account, args)

    async def gmail_thread(self, account: str, thread: str) -> dict[str, Any]:
        return await self.execute("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", account, {"thread_id": thread})

    async def outlook_thread(self, account: str, conversation: str) -> dict[str, Any]:
        """What the inbox itself holds of one conversation."""
        return await self.execute("OUTLOOK_LIST_MESSAGES", account, {
            "folder": "inbox", "conversation_id": conversation, "top": 5, "select": ["id", "parentFolderId"],
        })

    async def outlook_message(self, account: str, message: str) -> dict[str, Any]:
        return await self.execute("OUTLOOK_GET_MESSAGE", account, {"message_id": message, "select": ["id", "parentFolderId"]})

    async def outlook_text(self, account: str, message: str) -> str:
        result = await self.execute("OUTLOOK_GET_MESSAGE", account, {"message_id": message, "select": ["id", "body"]})
        payload = result.get("response_data") if isinstance(result.get("response_data"), dict) else result
        body = payload.get("body")
        return str(body.get("content") or "") if isinstance(body, dict) else ""

    async def calendar_events(
        self, toolkit: str, account: str, time_min: str | None = None, time_max: str | None = None, page: str | None = None,
    ) -> dict[str, Any]:
        if toolkit == "outlookcalendar":
            bounds = [f"start/dateTime {op} '{at}'" for op, at in (("ge", time_min), ("lt", time_max)) if at]
            # Outlook takes no page token together with expanded series, so one large page has to do.
            return await self.execute("OUTLOOK_LIST_EVENTS", account, {
                "expand_recurring_events": True, "timezone": "UTC", "top": 500,
                **({"filter": " and ".join(bounds)} if bounds else {}),
            })
        return await self.execute("GOOGLECALENDAR_EVENTS_LIST", account, {
            "singleEvents": True, "orderBy": "startTime", "maxResults": 250,
            **{key: value for key, value in (("timeMin", time_min), ("timeMax", time_max), ("pageToken", page)) if value},
        })

    async def drive_search(self, toolkit: str, account: str, query: str) -> dict[str, Any]:
        slug = "ONE_DRIVE_SEARCH_ITEMS" if toolkit == "one_drive" else "GOOGLEDRIVE_FIND_FILE"
        return await self.execute(slug, account, {"q": query})

    async def drive_read(self, toolkit: str, account: str, file_id: str, file_name: str = "") -> dict[str, Any]:
        if toolkit == "one_drive":
            return await self.execute("ONE_DRIVE_DOWNLOAD_FILE", account, {"item_id": file_id, "file_name": file_name or file_id})
        return await self.execute("GOOGLEDRIVE_GET_FILE_METADATA", account, {"fileId": file_id})


def _require_approval(card: dict[str, Any], action_label: str) -> tuple[str, str]:
    if not isinstance(card, dict) or card.get("approved") is not True:
        raise CommandError("not_approved", f"{action_label} requires an approved Approval-Card")
    account = str(card.get("account") or card.get("acct") or "").strip()
    card_id = str(card.get("id") or "card").strip()
    if not account.startswith("ca_"):
        raise CommandError("bad_account", f"{action_label} requires a connected account id (ca_...)")
    return account, card_id


_AUTOMATED_SENDER_RE = re.compile(
    r"(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|notifications?@|newsletter|mailer-daemon|"
    r"match\.indeed|updates?@|news@|promo@|marketing@|info@.*newsletter|"
    r"bounce|automated|digest@|noreply|postmaster@|system@|alerts?@|status@|billing@|invoices?@|receipts?@|auto[-_.]?confirm)",
    re.IGNORECASE,
)
_PROMO_TEXT_RE = re.compile(
    r"(list-unsubscribe|unsubscribe|abbestellen|abmelden\s+von\s+diesem|newsletter\s+abbestellen|"
    r"view\s+this\s+email\s+in\s+your\s+browser|im\s+browser\s+ansehen|"
    r"bestellbestätigung|versandbestätigung|order\s+confirmation|shipping\s+confirmation|"
    r"verification\s+code|sicherheitscode|one[- ]time\s+password|two[- ]factor|2fa|"
    r"dies\s+ist\s+eine\s+automatisch\s+generierte|automatically\s+generated\s+email|please\s+do\s+not\s+reply|"
    r"bitte\s+antworten\s+sie\s+nicht)",
    re.IGNORECASE,
)
_UNSUBSCRIBE_RE = re.compile(r"unsubscribe|abbestellen", re.IGNORECASE)
DEFAULT_MAIL_AUTO_PREPARE: dict[str, Any] = {
    "enabled": True,
    "minScore": 70,
    "requireProject": False,
    "includeFinance": False,
    "llmDraft": True,
}
OUTLOOK_MAIL = ["id", "conversationId", "subject", "from", "receivedDateTime", "isRead", "bodyPreview", "body", "parentFolderId"]
OUTLOOK_PREVIEW = 255
OUTLOOK_BODY_CHECKED = "outlookBodyChecked"
OUTLOOK_HYDRATE_BATCH = 15  # old Outlook mails hydrated per sync (newest first)
DRAFT_WITHIN = timedelta(days=2)  # older mail comes from an import; nobody waits for that answer now
DRAFT_ROOM = 6000
MAIL_ROOM = 200_000
DRAFT_PAUSE = timedelta(minutes=10)  # after a second failure in a row; each further one doubles it
SCORED = 20_000  # characters of a mail that count for its score
WAITING = "mailDrafts"  # setting: {_job_key: {card, text, project, score, at, tries, next}}, so a restart loses none
_DRAFTING: dict[tuple[int, str], asyncio.Task[None]] = {}


def mail_auto_prepare_config(store: Store) -> dict[str, Any]:
    raw = store.settings_get().get("mailAutoPrepare")
    cfg = dict(DEFAULT_MAIL_AUTO_PREPARE)
    if isinstance(raw, dict):
        if "enabled" in raw:
            cfg["enabled"] = bool(raw["enabled"])
        if "minScore" in raw:
            try:
                cfg["minScore"] = max(0, min(100, int(raw["minScore"])))
            except (TypeError, ValueError):
                pass
        if "requireProject" in raw:
            cfg["requireProject"] = bool(raw["requireProject"])
        if "includeFinance" in raw:
            cfg["includeFinance"] = bool(raw["includeFinance"])
        if "llmDraft" in raw:
            cfg["llmDraft"] = bool(raw["llmDraft"])
    return cfg


def _load_project_context_text(home: Any, store: Store, project_name: str, *, max_chars: int = 6000) -> tuple[str, list[str]]:
    """Read AGENTS.md + context/*.md for one matched project so the LLM can draft a grounded reply."""
    cites: list[str] = []
    chunks: list[str] = []
    try:
        sb = store.settings_get().get("secondBrain")
        if isinstance(sb, str) and sb.strip():
            sb = {"root": sb.strip(), "projects": sb.strip()}
        if not isinstance(sb, dict) and home:
            from tandem_brain.workspace import load as load_workspace
            sb = load_workspace(Path(home)).second_brain
        base = ""
        if isinstance(sb, dict):
            base = str(sb.get("projects") or sb.get("root") or "").strip()
        root = Path(base).expanduser() if base else (Path(home) / "Second Brain" / "projects" if home else None)
        if not root or not root.is_dir():
            return "", []
        target = None
        for p in root.iterdir():
            if p.is_dir() and p.name.lower() == project_name.lower():
                target = p
                break
        if target is None:
            return "", []
        agents_md = target / "AGENTS.md"
        if agents_md.is_file():
            chunks.append(f"### {target.name}/AGENTS.md\n" + agents_md.read_text(encoding="utf-8", errors="ignore")[:1800])
            cites.append(f"Projekte/{target.name}/AGENTS.md")
        from tandem_brain.folders import CONTEXT, pick
        ctx_dir = pick(target, CONTEXT)
        if ctx_dir.is_dir():
            for md in sorted(ctx_dir.glob("*.md"))[:6]:
                chunks.append(f"### {target.name}/{ctx_dir.name}/{md.name}\n" + md.read_text(encoding="utf-8", errors="ignore")[:1600])
                cites.append(f"Projekte/{target.name}/{ctx_dir.name}/{md.name}")
        return "\n\n".join(chunks)[:max_chars], cites
    except Exception:
        return "", []


def _load_style_notes(home: Any) -> list[str]:
    notes: list[str] = []
    if not home:
        return notes
    style_dir = Path(home) / "Memory" / "style"
    if style_dir.is_dir():
        for f in sorted(style_dir.glob("*.md"))[:5]:
            try:
                txt = f.read_text(encoding="utf-8", errors="ignore").strip()
                if txt:
                    notes.append(txt[:400])
            except OSError:
                pass
    return notes


async def _ask_for_draft(draft_fn: Any, **mail: Any) -> tuple[str, str]:
    """`(reply, why the model could not be asked)`: no_model or no_answer. Without either, it answered with nothing."""
    try:
        return str(await draft_fn(**mail) or "").strip(), ""
    except Exception as error:
        log.warning("mail draft failed (%s)", type(error).__name__)
        return "", "no_model" if isinstance(error, CommandError) and error.code == "model_required" else "no_answer"


def close_unfinished_drafts(cards: Any) -> int:
    """After a restart no draft is being written any more. Say so on the cards that still wait for one."""
    closed = 0
    for card in cards.list():
        fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        waiting = fields.get("draft_state") == "writing" and not card.get("draft")
        if card.get("status") in ("open", "snoozed") and (waiting or card.get("draft") in DRAFT_PLACEHOLDERS):
            cards.update(card["id"], {"draft": "", "fields": {**fields, "draft_state": "stopped"}})
            closed += 1
    return closed


def _reply_card(store: Store, rid: str) -> tuple[str, dict[str, Any] | None]:
    """Where a reply to this thread goes: its undecided card, or the id for a new one."""
    key, number = rid, 0
    while True:
        card_id = "mail_" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]
        rows = store.read({"entity": "card", "id": card_id})
        if not rows:
            return card_id, None
        if rows[0]["status"] not in ("done", "dismissed"):
            return card_id, rows[0]
        number += 1
        key = f"{rid}#{number}"


def _busy(card: dict[str, Any] | None, kind: str) -> bool:
    """Does something else, is on its way out, or the owner still has to say what became of it: nothing may take its place."""
    return card is not None and (card["kind"] != kind or card["status"] not in ("open", "snoozed") or bool((card.get("fields") or {}).get("outcome")))


def _taken(cards: Any, card: dict[str, Any] | None, kind: str) -> bool:
    """Busy, or the owner worked on it: what is new for this thread waits until that card is decided. Every invoice needs its own."""
    return card is not None and (kind != "email" or _busy(card, kind) or cards.touched(card["id"]))


def _fixed_reply(subject: str) -> str:
    return f"Hallo,\n\nvielen Dank für die Nachricht zu „{subject}“. Ich melde mich kurzfristig dazu.\n\nViele Grüße"


def _better(card: dict[str, Any] | None) -> bool:
    """Has a text of its own; the fixed one must not replace it."""
    return bool(card and card.get("draft") and card["draft"] != _fixed_reply(card["title"]))


def _has_card(store: Store, rid: str, message: str, at: Any) -> bool:
    """Whether this very message has a card, decided or not. Outlook gives a moved mail a new id; its time stays.
    A card the model still owes its text does not count."""
    when = _instant(at)
    for card in store.read({"entity": "card"}):
        fields = card.get("fields") or {}
        if fields.get("draft_state") and card["status"] in ("open", "snoozed"):
            continue
        if card.get("thread") == rid and (fields.get("provider_message_id") == message or (when and _instant(fields.get("mail_time")) == when)):
            return True
    return False


def _save_reply_card(cards: Any, store: Store, card: dict[str, Any]) -> tuple[str, bool]:
    """`(card id, whether this text is on it)`. What the owner changed stays."""
    card_id, there = _reply_card(store, card["thread"])
    card = {**card, "fields": {**card["fields"], "written": card_mark(card)}}
    if there is None:
        cards.prepare({**card, "id": card_id})
        return card_id, True
    try:
        before = {key: value for key, value in (there.get("fields") or {}).items() if key != "draft_state"}
        cards.revise(card_id, {**card, "fields": {**before, **card["fields"]}})
    except CommandError as error:
        if error.code not in ("edited", "bad_state"):
            raise
        return card_id, False
    return card_id, True


def _waiting(store: Store) -> dict[str, Any]:
    found = store.settings_get().get(WAITING)
    return dict(found) if isinstance(found, dict) else {}


def _put_waiting(store: Store, key: str, job: dict[str, Any] | None) -> None:
    waiting = _waiting(store)
    waiting.pop(key, None)
    store.settings_set({WAITING: waiting | ({key: job} if job else {})}, by="agent")


def _job_key(card: dict[str, Any]) -> str:
    """One reply per thread, to its newest message; every invoice to file waits for itself."""
    return card["thread"] if card["kind"] == "email" else f"{card['thread']}#{card['fields']['provider_message_id']}"


def _message(job: dict[str, Any]) -> str:
    return job["card"]["fields"]["provider_message_id"]


def _start_drafting(cards: Any, store: Store, mailbox: str, home: Any, draft_fn: Any) -> None:
    """Finish the cards that wait for this mailbox, one after the other, unless that is already going on."""
    if cards is None or not any(key.startswith(mailbox) for key in _waiting(store)):
        return
    running = (id(store), mailbox)
    if running in _DRAFTING:
        return
    try:
        task = asyncio.get_running_loop().create_task(_write_waiting(cards, store, mailbox, home, draft_fn))
    except RuntimeError:
        return
    _DRAFTING[running] = task
    task.add_done_callback(lambda _task: _DRAFTING.pop(running, None))


async def _write_waiting(cards: Any, store: Store, mailbox: str, home: Any, draft_fn: Any) -> None:
    tried: set[tuple[str, str]] = set()
    while found := next(((key, job) for key, job in _waiting(store).items() if key.startswith(mailbox) and (key, _message(job)) not in tried), None):
        key, job = found
        tried.add((key, _message(job)))
        try:
            finished = await _write_reply(cards, store, key, job, home, draft_fn)
        except Exception:  # a card file that cannot be read, for one; the next sync tries again
            log.exception("mail: a reply could not be prepared")
            finished = False
        now = _waiting(store).get(key)
        if finished and now and _message(now) == _message(job):
            _put_waiting(store, key, None)


async def _write_reply(cards: Any, store: Store, key: str, job: dict[str, Any], home: Any, draft_fn: Any) -> bool:
    """True when nothing is left to do for this message. The card appears once its text is written, so nobody can send an
    unfinished one. Everything is looked at again after the model: by then the owner may have written or decided."""
    card, project, rid = job["card"], job["project"], job["card"]["thread"]
    message = _message(job)
    filing = card["kind"] != "email"

    def current() -> bool:
        now = _waiting(store).get(key)
        return now is not None and _message(now) == message

    def settled() -> bool:
        cfg = mail_auto_prepare_config(store)
        rows = store.read({"entity": "thread", "id": rid})
        return not rows or not cfg["enabled"] or _has_card(store, rid, message, job["at"]) or not (filing or project or not cfg["requireProject"])

    if settled():
        return True
    cfg = mail_auto_prepare_config(store)
    ask = not filing and draft_fn is not None and cfg["llmDraft"]
    certain = filing or job["score"] >= int(cfg["minScore"])
    if not ask and not certain:
        return True
    there = _reply_card(store, rid)[1]
    if _taken(cards, there, card["kind"]):
        _put_waiting(store, key, {**job, "held": True})
        return False
    # Read is not answered: that only counts as long as nothing was tried yet.
    unread = store.read({"entity": "thread", "id": rid})[0].get("unread") or job["tries"]
    if ask and not job.get("held") and not _fresh(unread, job["at"]):
        if not certain or there:
            return True
        ask = False
    reply, failed = job.get("reply") or "", ""
    if ask and not reply:
        after = _instant(job.get("next"))
        if after and datetime.now(timezone.utc) < after:
            return False
        so_far = (there or {}).get("draft") or ""
        context = _load_project_context_text(home, store, project)[0] if project else ""
        reply, failed = await _ask_for_draft(draft_fn, sender=card["to"], subject=card["title"], body=job["text"], project_name=project, project_context=context,
                                             style_notes=_load_style_notes(home), so_far="" if unsendable_reply(so_far) else so_far,
                                             **({} if certain else {"only_if_expected": True}))
        if not current() or settled():
            return True
        if failed:  # until nobody waits for this answer any more
            pause = DRAFT_PAUSE * (2 ** job["tries"] - 1)
            _put_waiting(store, key, {**job, "tries": job["tries"] + 1, "next": (datetime.now(timezone.utc) + pause).isoformat()})
        if not reply:
            if not certain:
                return not failed
            card = {**card, "draft": "", "fields": {**card["fields"], "draft_state": failed or "no_answer"}}  # says why it has no text
    try:
        there = _reply_card(store, rid)[1]
        if _taken(cards, there, card["kind"]):
            return False
        if not filing and not reply and _better(there):
            return not failed
        if reply:
            cites = card["fields"].get("cites")
            note = (f" · KI-Entwurf ({project})" if project else " · KI-Entwurf") + (f" · Quellen: {', '.join(cites[:2])}" if cites else "")
            card = {**card, "draft": reply, "why": card["why"] + note}
        return _save_reply_card(cards, store, card)[1] and not failed
    except Exception:
        if reply:
            _put_waiting(store, key, {**job, "reply": reply})  # written already, so the model need not be asked again
        raise


def _fresh(unread: Any, at: Any) -> bool:
    """New and unread: only for such mail does anybody wait for an answer, so only such mail goes to the model."""
    received = _instant(at)
    return bool(unread and received and datetime.now(timezone.utc) - received <= DRAFT_WITHIN)


def _without_comments(text: str) -> str:
    """Not a pattern: many comments that never end would make it search the rest of the mail again for each."""
    parts, at = [], 0
    while (start := text.find("<!--", at)) >= 0:
        parts.append(text[at:start])
        end = text.find("-->", start + 4)
        if end < 0:
            return "".join(parts)
        at = end + 3
    return "".join([*parts, text[at:]])


_DATA_URL = re.compile(r"data:[^\s\"'<>)]{200,}")  # a picture inside the mail


def html_to_markdown(raw: str, *, marks: bool = True, room: int | None = MAIL_ROOM) -> str:
    """Convert HTML email bodies into clean readable Markdown (no <!DOCTYPE>, <style>, <head>, or layout tags).
    Without `marks` only the words stay: no headings, emphasis, bullets or link addresses. `room` None reads all of it."""
    text = str(raw or "")
    if not re.search(r"<(?:!doctype|html|body|div|table|style|script|head|meta|p|br)(?=[\s/>])", text, re.IGNORECASE):
        return text[:room].strip()
    text = _DATA_URL.sub("data:", text)[:room]
    return _markdown.__wrapped__(text, marks) if room is None else _markdown(text, marks)


@lru_cache(maxsize=128)  # one sync reads the same mail for its preview, its score and its reply
def _markdown(text: str, marks: bool) -> str:
    from html.parser import HTMLParser

    # Remove HTML comments including Outlook conditional comments (<!--[if !mso]>...<![endif]-->).
    text = _without_comments(text)

    class _MDParser(HTMLParser):
        _SKIP = frozenset({"style", "script", "title", "noscript", "svg"})
        _BLOCK = frozenset({"p", "div", "section", "article", "header", "footer", "tr", "table", "blockquote", "ul", "ol"})

        def __init__(self) -> None:
            super().__init__(convert_charrefs=True)
            self.parts: list[str] = []
            self.skip_depth = 0
            self.link_href: str | None = None
            self.link_text: list[str] = []

        def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
            t = tag.lower()
            if t in self._SKIP:
                self.skip_depth += 1
                return
            if self.skip_depth:
                return
            if t == "br":
                self.parts.append("\n")
            elif t in {"h1", "h2", "h3", "h4", "h5", "h6"}:
                self.parts.append("\n\n" + ("#" * int(t[1]) + " " if marks else ""))
            elif t == "li":
                self.parts.append("\n- " if marks else "\n")
            elif t in {"strong", "b"}:
                self.parts.append("**" if marks else "")
            elif t in {"em", "i"}:
                self.parts.append("*" if marks else "")
            elif t == "a" and marks:
                href = dict(attrs).get("href") or ""
                if href.startswith(("http://", "https://", "mailto:")) and len(href) <= 200:
                    self.link_href = href
                    self.link_text = []
            elif t in {"td", "th"}:
                self.parts.append(" ")
            elif t in self._BLOCK:
                self.parts.append("\n\n")

        def handle_endtag(self, tag: str) -> None:
            t = tag.lower()
            if t in self._SKIP:
                self.skip_depth = max(0, self.skip_depth - 1)
                return
            if self.skip_depth:
                return
            if t in {"strong", "b"}:
                self.parts.append("**" if marks else "")
            elif t in {"em", "i"}:
                self.parts.append("*" if marks else "")
            elif t == "a" and self.link_href is not None:
                label = re.sub(r"\s+", " ", "".join(self.link_text)).strip()
                href = self.link_href
                self.link_href = None
                self.link_text = []
                if label and label != href:
                    self.parts.append(f"[{label}]({href})")
                elif href:
                    self.parts.append(label or href)
            elif t in {"h1", "h2", "h3", "h4", "h5", "h6", *self._BLOCK}:
                self.parts.append("\n\n")

        def handle_data(self, data: str) -> None:
            if self.skip_depth:
                return
            if self.link_href is not None:
                self.link_text.append(data)
            else:
                self.parts.append(data)

    parser = _MDParser()
    try:
        parser.feed(text)
        parser.close()
        out = "".join(parser.parts)
    except Exception:
        return html_mod.unescape(re.sub(r"<[^<>]*>", " ", text)).strip()

    out = re.sub(r"\*\*\s*\*\*", "", out)
    out = re.sub(r"[ \t\u00a0]+", " ", out)
    out = "\n".join(line.strip() for line in out.splitlines())
    out = re.sub(r"\n{3,}", "\n\n", out).strip()
    return out


def _clean_preview(raw: str, limit: int = 220) -> str:
    """Turn HTML mail bodies into clean readable preview text without tags, styles, or comments."""
    text = html_to_markdown(raw, marks=False)
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:limit]


def _mass_mail(sender: str, raw: str, text: str) -> bool:
    """`raw` too: the address behind a link gives a newsletter away, and the readable text leaves long ones out."""
    return _is_automated_or_promo(sender, text) or bool(_UNSUBSCRIBE_RE.search(raw))


def _is_automated_or_promo(sender: str, body: str) -> bool:
    if _AUTOMATED_SENDER_RE.search(sender or ""):
        return True
    raw = body or ""
    # Check both header/intro and footer where Unsubscribe / Abbestellen links usually live.
    sample = raw if len(raw) <= 8000 else (raw[:4000] + "\n" + raw[-4000:])
    return bool(_PROMO_TEXT_RE.search(sample))


def _prepare_mail_card(
    cards: Any,
    store: Store,
    *,
    rid: str,
    provider_message_id: str,
    src: str,
    account: str,
    data: dict[str, Any],
    triage: dict[str, Any],
    home: Any = None,
    draft_fn: Any = None,
    earlier: list[str] | None = None,
) -> None:
    """A Prepared card for a mail that needs the owner, at most one per message (`mailAutoPrepare` settings).

    - Automated, newsletter and transactional mail never gets one, and never reaches the model.
    - From `minScore` on a mail always gets one; invoices only with `includeFinance`, as a filing card.
    - With `llmDraft` the model writes the reply to new, unread mail; below `minScore` it also decides whether one is expected.

    `earlier`: unread messages of the thread that came with this one, oldest first.
    """
    if cards is None:
        return
    cfg = mail_auto_prepare_config(store)
    if not cfg["enabled"]:
        return
    score = int(triage.get("score") or 0)
    route = str(triage.get("route") or "")
    is_finance = route == "finance"
    project_name = route.removeprefix("project:") if route.startswith("project:") else None
    sender = str(data.get("from") or "")
    subject = str(data.get("subj") or "(No subject)")
    body = html_to_markdown(data.get("body") or data.get("snip") or "")
    reasons_raw = [str(r) for r in (triage.get("reasons") or [])]
    if _mass_mail(sender, str(data.get("body") or ""), body) or any("bulk/newsletter" in r.lower() for r in reasons_raw):
        return
    filing = is_finance and cfg["includeFinance"]
    wanted = project_name is not None or not cfg["requireProject"]
    certain = filing or (not is_finance and wanted and score >= int(cfg["minScore"]))
    use_llm = cfg["llmDraft"] and draft_fn is not None and not filing and _fresh(data.get("unread"), data.get("time"))
    if not (certain or (use_llm and wanted)):
        return
    if _has_card(store, rid, provider_message_id, data.get("time")):
        return
    reasons = reasons_raw[:3]
    bucket = str(triage.get("bucket") or ("priority" if score >= 70 else "reply" if score >= 40 else "fyi"))
    why = f"Neue {src.capitalize()}-E-Mail ({bucket}, Score {score})" + (f": {', '.join(reasons)}" if reasons else "")
    if not certain:
        why = f"Neue {src.capitalize()}-E-Mail, die eine Antwort erwartet"
    cites = _load_project_context_text(home, store, project_name)[1] if project_name else []
    card: dict[str, Any] = {
        "kind": "file" if filing else "email",
        "app": src,
        "src": src,
        "acct": account,
        "agent": "main",
        "thread": rid,
        "to": sender,
        "title": subject,
        "why": why,
        "cta": "In Finance ablegen" if filing else "Antwort senden",
        "tool": "connectors.file_mail" if filing else "mail_reply",
        "draft": "" if filing else _fixed_reply(subject),
        "fields": {"thread": rid, "provider_message_id": provider_message_id, "mail_time": str(data.get("time") or ""),
                   **({"folder": "Finance"} if filing else {}), **({"cites": cites} if cites else {})},
    }
    if not use_llm:
        try:
            there = _reply_card(store, rid)[1]
            if not _taken(cards, there, card["kind"]):
                if not filing and _better(there):
                    return
                _save_reply_card(cards, store, card)
                return
        except Exception:
            log.exception("mail: a card could not be prepared")  # it waits like the others
    key = _job_key(card)
    before = _waiting(store).get(key)  # not written yet: its question is still open
    older = [*(earlier or []), *([before["text"]] if before and before["text"] not in (earlier or []) else [])]
    text = "\n\n".join([body[:DRAFT_ROOM], *(f"Before that, not answered yet:\n{text[:2000]}" for text in reversed(older[-3:]))])
    _put_waiting(store, key, {"card": card, "text": text, "project": project_name, "score": score, "at": data.get("time"), "tries": 0})
    _start_drafting(cards, store, rid.rsplit(":", 1)[0] + ":", home, draft_fn)


def _load_project_docs(home: Any, store: Any = None) -> dict[str, str] | None:
    """Load BM25 contexts from the actual Second Brain projects folder, never ~/Tandem system folders (M28 T28.3)."""
    try:
        from tandem_brain.triage.score import load_project_contexts
        sb = store.settings_get().get("secondBrain") if store is not None else None
        if isinstance(sb, str) and sb.strip():
            sb = {"root": sb.strip(), "projects": sb.strip()}
        if not isinstance(sb, dict) and home:
            from tandem_brain.workspace import load as load_workspace
            sb = load_workspace(Path(home)).second_brain
        if isinstance(sb, dict):
            raw_proj = str(sb.get("projects") or sb.get("root") or "").strip()
            if raw_proj and Path(raw_proj).expanduser().is_dir():
                return load_project_contexts(Path(raw_proj).expanduser())
        if home and (Path(home) / "Second Brain" / "projects").is_dir():
            return load_project_contexts(Path(home) / "Second Brain" / "projects")
        return None
    except Exception:
        return None


IMPORT_PAGES = 3  # what a new account starts with; older mail comes through connectors.load_older
CATCH_UP_PAGES = 20
CATCH_UP_GAPS = 5
LISTING_PAGES = 20
LOOKUPS = 60  # mails one mirror run looks up before they go; the next run takes the rest


def _instant(value: Any) -> datetime | None:
    """ISO, seconds or milliseconds since 1970, or a mail header's date (the same as J.mailDate in the interface)."""
    text = str(value or "").strip()
    try:
        if re.fullmatch(r"\d{10}|\d{13}", text):
            return datetime.fromtimestamp(int(text) / (1000 if len(text) == 13 else 1), timezone.utc)
        at = datetime.fromisoformat(text.replace("Z", "+00:00")) if text[:4].isdigit() else parsedate_to_datetime(text)
    except (ValueError, TypeError, IndexError):
        return None
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


def delete_thread_local(store: Store, tid: str, *, cards: Any = None, by: str = "you") -> None:
    """Drop a mail that left the inbox, together with its open cards. Filed copies stay."""
    store.apply({"entity": "thread", "op": "delete", "id": tid}, by=by)
    checked = store.settings_get().get(OUTLOOK_BODY_CHECKED)
    if isinstance(checked, dict) and tid in checked:
        remaining = {k: v for k, v in checked.items() if k != tid}
        store.settings_set({OUTLOOK_BODY_CHECKED: remaining})
    for card in store.read({"entity": "card"}):
        if card.get("thread") != tid or card.get("status") != "open":
            continue
        try:
            if cards is None:
                raise CommandError("not_ready", "No card files here")
            cards.decide(card["id"], "dismiss")  # writes the card file, so a restart does not reopen it
        except CommandError:
            store.apply({"entity": "card", "op": "update", "id": card["id"], "data": {"status": "dismissed"}}, by=by)


async def _hydrate_outlook_body(store: Store, client: Any, row: dict[str, Any]) -> tuple[str, bool]:
    """Fetch and persist the full body for an Outlook thread that only has its 255-char preview."""
    body = str(row.get("body") or "")
    if row.get("src") != "outlook" or len(body) > OUTLOOK_PREVIEW:
        return body, False
    tid = str(row.get("id") or "")
    account = str(row.get("acct") or "").strip()
    settings = store.settings_get()
    provider_mid = str(settings.get(f"mailMsgId.{tid}") or "").strip()
    if not tid or not account or not provider_mid:
        return body, False
    checked = settings.get(OUTLOOK_BODY_CHECKED)
    if isinstance(checked, dict) and checked.get(tid) == provider_mid:
        return body, False
    fetched = await client.outlook_text(account, provider_mid)
    if str(store.settings_get().get(f"mailMsgId.{tid}") or "").strip() != provider_mid:
        latest = store.read({"entity": "thread", "id": tid})
        return (str(latest[0].get("body") or body) if latest else body), False
    if not store.read({"entity": "thread", "id": tid}):
        return body, False
    next_body = fetched or body
    updated = bool(fetched and fetched != body)
    if updated:
        store.apply({"entity": "thread", "op": "update", "id": tid, "data": {"body": next_body}}, by="agent")
    if len(next_body) <= OUTLOOK_PREVIEW:
        done = dict(store.settings_get().get(OUTLOOK_BODY_CHECKED) or {})
        if done.get(tid) != provider_mid:
            done[tid] = provider_mid
            store.settings_set({OUTLOOK_BODY_CHECKED: done})
    return next_body, updated


class _MailSync:
    """What Gmail and Outlook share: import, catch up with new mail, and mirror what left the inbox or was read.

    Settings per account: `<toolkit>.latest` (the newest mail; everything older is here), `.latestAt` (its time),
    `.backfill` (page token for older mail) and `.gap` (an unfinished catch-up, see `_catch_up`).
    """

    toolkit = ""
    label = ""

    def __init__(self, store: Store, client: Any, *, cards: Any = None, home: Any = None, draft_fn: Any = None):
        self.store = store
        self.client = client
        self.cards = cards
        self.home = home
        self.draft_fn = draft_fn
        self._docs: Any = None

    # What each provider answers with.

    async def _fetch(self, account: str, page: str | None, before: datetime | None = None) -> dict[str, Any]:
        raise NotImplementedError

    async def _fetch_listing(self, account: str, page: str | None) -> dict[str, Any]:
        raise NotImplementedError

    async def _left_inbox(self, account: str, conv: str, mid: str | None, folders: set[str]) -> bool | None:
        """Whether the provider, asked for this one thread, says that it is no longer in the inbox; None when it does
        not say. `folders` are the folder ids the listing named."""
        raise NotImplementedError

    def _raw_ids(self, msg: dict[str, Any]) -> tuple[Any, Any]:
        raise NotImplementedError

    def _time(self, msg: dict[str, Any]) -> str:
        raise NotImplementedError

    def _unread(self, msg: dict[str, Any]) -> bool | None:
        """None when the answer does not say."""
        raise NotImplementedError

    def _own(self, _msg: dict[str, Any]) -> bool:
        """Sent by the owner; a provider that lists only received mail has none."""
        return False

    def _content(self, msg: dict[str, Any]) -> dict[str, Any]:
        raise NotImplementedError

    # Shared.

    def _ids(self, msg: dict[str, Any]) -> tuple[str, str]:
        mid, conv = self._raw_ids(msg)
        if not mid or not conv:
            raise CommandError("bad_mail", f"{self.label} returned an incomplete message")
        return str(mid), str(conv)

    @staticmethod
    def _open_page(result: dict[str, Any]) -> tuple[list[dict[str, Any]] | None, str | None, bool]:
        """`(messages, next page token, whether there is more)`; messages is None when the answer holds no list."""
        payload = result.get("response_data") if isinstance(result.get("response_data"), dict) else result
        messages = next((payload[key] for key in ("messages", "value") if isinstance(payload.get(key), list)), None)
        token = payload.get("next_page_token") or payload.get("nextPageToken")
        usable = isinstance(token, str) and token and not token.startswith(("http://", "https://"))
        return messages, token if usable else None, bool(token or payload.get("@odata.nextLink"))

    def _set_changed(self, values: dict[str, Any]) -> None:
        now = self.store.settings_get()
        changed = {key: value for key, value in values.items() if now.get(key) != value}
        if changed:
            self.store.settings_set(changed)

    async def sync(self, account: str, *, max_pages: int = IMPORT_PAGES, page_token: str | None = None, backfill: bool = False) -> list[dict[str, Any]]:
        _start_drafting(self.cards, self.store, f"{self.toolkit}:{account}:", self.home, self.draft_fn)  # left from last time
        settings = self.store.settings_get()
        previous = None if backfill else settings.get(f"{self.toolkit}.latest.{account}")
        if previous:
            since = _instant(settings.get(f"{self.toolkit}.latestAt.{account}")) or self._known_since(account, str(previous))
            if since:
                return await self._catch_up(account, str(previous), since)
            # Nothing says how old the last mail is, and it may be gone: start again, down to that mail at most.

        page, token = page_token, None
        used: set[str] = set()
        messages: list[dict[str, Any]] = []
        for number in range(max_pages):
            try:
                found, token, _more = self._open_page(await self._fetch(account, page))
            except CommandError:
                if number and messages:
                    break  # keep the pages that came; load_older goes on at this one
                raise
            fresh, reached = self._newer_than(found or [], (str(previous or ""), None))
            messages += fresh
            if reached:
                token = None
            if not token:
                break
            if token in used:
                raise CommandError("bad_mail", f"{self.label} repeated a page token")
            used.add(token)
            page = token

        await self._read_texts(messages)
        changes = await self._keep(account, messages, set())
        updates: dict[str, Any] = {}
        if messages and not backfill:
            updates[f"{self.toolkit}.latest.{account}"] = self._ids(messages[0])[0]
            updates[f"{self.toolkit}.latestAt.{account}"] = self._time(messages[0]) or None
        if backfill or token:
            updates[f"{self.toolkit}.backfill.{account}"] = token or ""
        self._set_changed(updates)
        return changes

    async def _catch_up(self, account: str, latest: str, since: datetime) -> list[dict[str, Any]]:
        """Read from the newest mail down to the last known one. Every page is kept at once and the place is remembered,
        so a time limit or an error in the middle costs nothing; `latest` moves only when nothing is missing.

        `.gap` holds `parts`, the stretches still to read, newest first: `before` is where to go on, `stop` the known
        mail below. The place is a time, because a page number means another mail once one above it is gone."""
        settings = self.store.settings_get()
        keys = {name: f"{self.toolkit}.{name}.{account}" for name in ("latest", "latestAt", "gap")}
        gap = settings.get(keys["gap"]) or {"newest": latest, "newestAt": since.isoformat(), "parts": []}
        newest, newest_at = gap["newest"], gap["newestAt"]
        parts = [{"before": None, "stop": newest, "stopAt": newest_at}, *gap["parts"]]
        changes: list[dict[str, Any]] = []
        kept: set[str] = set()
        used: set[str] = set()
        page: str | None = None
        before: datetime | None = None
        for number in range(CATCH_UP_PAGES):
            part = parts[0]
            found, token, more = self._open_page(await self._fetch(account, page, before))
            if found is None and number:
                raise CommandError("bad_mail", f"{self.label} returned no message list")
            if not number and found:
                newest, newest_at = self._ids(found[0])[0], self._time(found[0]) or None
            fresh, reached = self._newer_than(found or [], (part["stop"], _instant(part["stopAt"])))
            await self._read_texts(fresh)
            changes += await self._keep(account, fresh, kept)
            if reached or not (token or more):
                parts.pop(0)
                if not parts:
                    self._set_changed({keys["latest"]: newest, keys["latestAt"]: newest_at, keys["gap"]: None})
                    return changes
                page, before = None, _instant(parts[0]["before"])
                used.clear()
            else:
                place = self._place(found or [], before)
                if token and token not in used:
                    used.add(token)
                    page = token
                elif place:
                    page, before = None, place
                    used.clear()
                else:
                    raise CommandError("bad_mail", f"{self.label} repeated a page token")
                if place:
                    part["before"] = place.isoformat()
                if len(parts) > CATCH_UP_GAPS:  # the two oldest become one, and what lies between them is read again
                    last = parts.pop()
                    parts[-1] = {**parts[-1], "stop": last["stop"], "stopAt": last["stopAt"]}
            self._set_changed({keys["gap"]: {"newest": newest, "newestAt": newest_at, "parts": parts}})
        return changes

    def _place(self, messages: list[dict[str, Any]], before: datetime | None) -> datetime | None:
        """Where to go on below these messages. Not simply the oldest of them: a sender can write any date into a mail,
        and one from 1998 would skip everything in between. Some of the page is read again instead."""
        times = sorted(at for at in (_instant(self._time(msg)) for msg in messages) if at)
        if not times:
            return None
        place = times[len(times) // 4]
        return place if before is None or place < before else before - timedelta(seconds=1)

    def _newer_than(self, messages: list[dict[str, Any]], stop: tuple[str, datetime | None]) -> tuple[list[dict[str, Any]], bool]:
        """The messages above the known one, and whether it (or its time, when it is gone) was reached."""
        fresh: list[dict[str, Any]] = []
        older = 0
        for msg in messages:
            if self._ids(msg)[0] == stop[0]:
                return fresh, True
            at = _instant(self._time(msg))
            if stop[1] and at and at < stop[1]:
                older += 1
            else:
                fresh.append(msg)
        return fresh, bool(messages) and older == len(messages)

    def _known_since(self, account: str, latest: str) -> datetime | None:
        """The time of the last known mail for accounts that synced before it was stored."""
        prefix = f"{self.toolkit}:{account}:"
        rows = {row["id"]: _instant(row.get("time")) for row in self.store.read({"entity": "thread"}) if row["id"].startswith(prefix)}
        for key, value in self.store.settings_get().items():
            if value == latest and key.startswith(f"mailMsgId.{prefix}") and rows.get(key.removeprefix("mailMsgId.")):
                return rows[key.removeprefix("mailMsgId.")]
        return max((at for at in rows.values() if at), default=None)

    async def _keep(self, account: str, messages: list[dict[str, Any]], kept: set[str]) -> list[dict[str, Any]]:
        """Store the newest message of every thread (messages come newest first); `kept` spans the pages of one run."""
        threads: dict[str, dict[str, Any]] = {}
        for msg in messages:
            conv = self._ids(msg)[1]
            if conv not in kept:
                threads.setdefault(conv, msg)
        if not threads:
            return []
        kept.update(threads)
        if self._docs is None:
            self._docs = (_load_project_docs(self.home, self.store),)
        settings = self.store.settings_get()
        rules = self.store.read({"entity": "triage_rule"})
        for msg in messages:
            rid = f"{self.toolkit}:{account}:{self._ids(msg)[1]}"
            job = _waiting(self.store).get(rid) if self._own(msg) else None
            sent, received = _instant(self._time(msg)), _instant(job["at"]) if job else None
            if sent and received and sent >= received:
                _put_waiting(self.store, rid, None)  # answered
        changes = []
        blocked_senders = settings.get("blockedSenders") or []
        from tandem_brain.tools.mail import is_sender_blocked
        for conv, msg in reversed(threads.items()):
            await asyncio.sleep(0)  # a page of large mails takes a while; the brain goes on in between
            rid = f"{self.toolkit}:{account}:{conv}"
            mid = self._ids(msg)[0]
            data = {"src": self.toolkit, "acct": account, "time": self._time(msg), "unread": bool(self._unread(msg)), **self._content(msg)}
            if blocked_senders and not self._own(msg) and is_sender_blocked(str(data.get("from") or ""), blocked_senders):
                # Auto-sweep blocked sender out of provider inbox and keep it out of Tandem.
                if self.store.read({"entity": "thread", "id": rid}):
                    delete_thread_local(self.store, rid, cards=self.cards, by="agent")
                try:
                    auto_card = "mute_auto_" + hashlib.sha256(f"{rid}:{mid}".encode("utf-8")).hexdigest()[:14]
                    if self.toolkit == "gmail":
                        grant = await self.client.request_grant("GMAIL_BATCH_MODIFY_MESSAGES", account, auto_card)
                        await self.client.execute("GMAIL_BATCH_MODIFY_MESSAGES", account, {"messageIds": [mid], "addLabelIds": ["SPAM"], "removeLabelIds": ["INBOX"]}, grant=grant)
                    elif self.toolkit == "outlook":
                        grant = await self.client.request_grant("OUTLOOK_MOVE_MESSAGE", account, auto_card)
                        await self.client.execute("OUTLOOK_MOVE_MESSAGE", account, {"message_id": mid, "destination_id": "junkemail"}, grant=grant)
                except Exception as exc:
                    log.debug("mail: auto-sweep for blocked sender failed (%s)", exc)
                continue
            rows = self.store.read({"entity": "thread", "id": rid})
            same = False
            if rows:
                known_mid = settings.get(f"mailMsgId.{rid}")
                here, there = _instant(rows[0].get("time")), _instant(data["time"])
                # Outlook gives a mail that was moved out and back a new id; its time stays.
                same = known_mid == mid or rows[0].get("time") == data["time"] or bool(here and here == there)
                if not same and here and there and there < here:
                    continue  # an older message of a thread whose newer one is already here
                if same and not rows[0].get("unread"):
                    data["unread"] = False  # read in Tandem; only a new message makes it news again
            self._set_changed({f"mailMsgId.{rid}": mid})
            if self.toolkit == "outlook" and isinstance(msg.get("body"), dict) and len(str(data.get("body") or "")) <= OUTLOOK_PREVIEW:
                done = dict(self.store.settings_get().get(OUTLOOK_BODY_CHECKED) or {})
                if done.get(rid) != mid:
                    done[rid] = mid
                    self.store.settings_set({OUTLOOK_BODY_CHECKED: done})
            if rows and all(rows[0].get(k) == v for k, v in data.items()):
                continue
            # Scored on what a person reads: markup and styles would match keywords too.
            text = html_to_markdown(data["body"])
            if len(text) > SCORED:
                text = f"{text[:SCORED]}\n{text[-SCORED // 4:]}"  # the end too: a newsletter says there how to leave it
            triage = route_message({**data, "body": text}, rules=rules, project_docs=self._docs[0])
            route = triage["route"]
            data.update(score=triage["score"], why=triage["reasons"], route=None if route == "inbox" else route)
            changes.append(self.store.apply({
                "entity": "thread", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
            if not same and not self._own(msg):
                _prepare_mail_card(self.cards, self.store, rid=rid, provider_message_id=mid, src=self.toolkit, account=account, data=data, triage=triage, home=self.home, draft_fn=self.draft_fn,
                                   earlier=self._unanswered(messages, msg))
        return changes

    def _unanswered(self, messages: list[dict[str, Any]], newest: dict[str, Any]) -> list[str]:
        """Unread messages that came with the newest one of their thread, oldest first; the same mail may go to the model as alone."""
        found: list[str] = []
        for msg in reversed(messages):
            if msg is newest or self._ids(msg)[1] != self._ids(newest)[1]:
                continue
            if self._own(msg):
                found.clear()  # answered up to here
            if self._own(msg) or not _fresh(self._unread(msg), self._time(msg)):
                continue
            data = self._content(msg)
            text = html_to_markdown(data["body"])
            if not _mass_mail(str(data.get("from") or ""), str(data["body"]), text):
                found.append(text)
        return found

    async def _read_texts(self, messages: list[dict[str, Any]]) -> None:
        """Large mails take a while to turn into text. Done here first and kept, so that the brain can go on meanwhile."""
        def read() -> None:
            for msg in messages:
                html_to_markdown(self._content(msg)["body"])

        await asyncio.to_thread(read)

    async def reconcile(self, account: str) -> dict[str, int]:
        """Mirror the inbox: mail read there becomes read here, mail that left it leaves Tandem too.

        A thread missing from the listing is only a reason to look: it goes when the provider, asked for this very
        thread, says that it is no longer in the inbox. `unsure` counts those it gave no clear answer about."""
        prefix = f"{self.toolkit}:{account}:"
        local = {row["id"].removeprefix(prefix): row for row in self.store.read({"entity": "thread"}) if row["id"].startswith(prefix)}
        if not local:
            return {"removed": 0, "read": 0}
        seen, folders, complete = await self._listing(account, local)
        settings = self.store.settings_get()
        read = 0
        for conv, states in seen.items():
            row = self.store.read({"entity": "thread", "id": prefix + conv})
            known_mid = settings.get(f"mailMsgId.{prefix}{conv}")
            state = states.get(known_mid) if known_mid else next(iter(states.values()))
            if row and row[0].get("unread") and state is False:
                self.store.apply({"entity": "thread", "op": "update", "id": prefix + conv, "data": {"unread": False}}, by="agent")
                read += 1
        removed = unsure = 0
        for conv in [conv for conv in local if complete and conv not in seen][:LOOKUPS]:
            try:
                left = await self._left_inbox(account, conv, settings.get(f"mailMsgId.{prefix}{conv}"), folders)
            except CommandError as error:
                if error.code != "mail_fetch_failed":
                    raise  # a limit or a lost connection would hit the others too
                left = None
            if left is None:
                unsure += 1
            elif left and self.store.read({"entity": "thread", "id": prefix + conv}):
                delete_thread_local(self.store, prefix + conv, cards=self.cards, by="agent")
                removed += 1
        return {"removed": removed, "read": read, **({"unsure": unsure} if unsure else {})}

    async def _listing(self, account: str, wanted: dict[str, dict[str, Any]]) -> tuple[dict[str, dict[str, bool | None]], set[str], bool]:
        """`({thread: {message id: unread}}, folder ids it named, whether it covers every wanted thread's place)`."""
        times = [_instant(row.get("time")) for row in wanted.values()]
        oldest = min(times) if all(times) else None
        seen: dict[str, dict[str, bool | None]] = {}
        folders: set[str] = set()
        used: set[str] = set()
        page: str | None = None
        newest: datetime | None = None
        for _ in range(LISTING_PAGES):
            messages, token, more = self._open_page(await self._fetch_listing(account, page))
            if messages is None:
                raise CommandError("bad_mail", f"{self.label} returned no message list")
            for msg in messages:
                mid, conv = self._ids(msg)
                seen.setdefault(conv, {})[mid] = self._unread(msg)
                if msg.get("parentFolderId"):
                    folders.add(msg["parentFolderId"])
            if wanted.keys() <= seen.keys():
                return seen, folders, True
            if not token:
                return seen, folders, bool(seen) and not more
            page_times = [_instant(self._time(msg)) for msg in messages]
            newest = newest or (page_times[0] if page_times else None)
            # Past the oldest mail here, the rest cannot matter. That only holds for a list that runs newest first.
            if oldest and page_times and all(at and at < oldest for at in page_times) and newest > page_times[-1]:
                return seen, folders, True
            if token in used:
                return seen, folders, False
            used.add(token)
            page = token
        return seen, folders, False


class Outlook(_MailSync):
    """Priority 1a: Multi-account Outlook mail sync (full body + thread context) and approved sending."""

    toolkit = "outlook"
    label = "Outlook"

    async def _fetch(self, account: str, page: str | None, before: datetime | None = None) -> dict[str, Any]:
        return await self.client.outlook_inbox(account, page, **({"before": before} if before else {}))

    async def _fetch_listing(self, account: str, page: str | None) -> dict[str, Any]:
        return await self.client.outlook_listing(account, page)

    async def _left_inbox(self, account: str, conv: str, mid: str | None, folders: set[str]) -> bool | None:
        held, _token, _more = self._open_page(await self.client.outlook_thread(account, conv))
        if held:
            return False
        if held is None or not mid:
            return None
        try:  # an empty list proves nothing by itself: the mail has to be somewhere else, or nowhere
            result = await self.client.outlook_message(account, mid)
        except CommandError as error:
            if error.code == "already_trashed":  # what senses calls a mail the provider does not have
                return True
            raise
        payload = result.get("response_data") if isinstance(result.get("response_data"), dict) else result
        folder = payload.get("parentFolderId")
        return folder not in folders if folder and folders else None

    def _raw_ids(self, msg: dict[str, Any]) -> tuple[Any, Any]:
        mid = msg.get("id") or msg.get("messageId")
        return mid, msg.get("conversationId") or mid

    def _time(self, msg: dict[str, Any]) -> str:
        return str(msg.get("receivedDateTime") or msg.get("messageTimestamp") or "")

    def _unread(self, msg: dict[str, Any]) -> bool | None:
        return not msg["isRead"] if isinstance(msg.get("isRead"), bool) else None

    def _content(self, msg: dict[str, Any]) -> dict[str, Any]:
        sender_obj = msg.get("from", {}).get("emailAddress", {}) if isinstance(msg.get("from"), dict) else {}
        body_obj = msg.get("body")
        full_body = (body_obj.get("content") if isinstance(body_obj, dict) else "") or msg.get("bodyPreview") or msg.get("snippet") or ""
        snippet = _clean_preview(msg.get("bodyPreview") or str(full_body), 220)
        return {
            "from": sender_obj.get("address") or sender_obj.get("name") or str(msg.get("sender") or ""),
            "subj": msg.get("subject") or "(No subject)",
            "snip": snippet,
            "body": full_body or snippet,
        }

    async def send(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Sending Outlook mail")
        require_finished_reply(card.get("draft") or card.get("body"))
        slug = "OUTLOOK_REPLY_EMAIL" if card.get("thread") else "OUTLOOK_SEND_EMAIL"
        body = card.get("draft") or card.get("body") or ""
        grant = await self.client.request_grant(slug, account, card_id)
        if card.get("thread"):
            fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
            raw_mid = card.get("provider_message_id") or fields.get("provider_message_id") or str(card["thread"]).split(":")[-1]
            args = {"message_id": raw_mid, "comment": body}
        else:
            args = {"to": card.get("to") or "", "subject": card.get("title") or "", "body": body}
        return await self.client.execute(slug, account, args, grant=grant)


class Gmail(_MailSync):
    """Priority 1b: Multi-account Gmail inbox sync (full body when provided) and approved sending."""

    toolkit = "gmail"
    label = "Gmail"

    async def _fetch(self, account: str, page: str | None, before: datetime | None = None) -> dict[str, Any]:
        return await self.client.inbox(account, page, **({"before": before} if before else {}))

    async def _fetch_listing(self, account: str, page: str | None) -> dict[str, Any]:
        return await self.client.gmail_listing(account, page)

    async def _left_inbox(self, account: str, conv: str, mid: str | None, folders: set[str]) -> bool | None:
        try:
            held, _token, _more = self._open_page(await self.client.gmail_thread(account, conv))
        except CommandError as error:
            if error.code == "already_trashed":  # what senses calls a mail the provider does not have
                return True
            raise
        labels = [msg.get("labelIds") for msg in held or []]
        if any("INBOX" in names for names in labels if isinstance(names, list)):
            return False
        return True if labels and all(isinstance(names, list) for names in labels) else None

    def _raw_ids(self, msg: dict[str, Any]) -> tuple[Any, Any]:
        return msg.get("messageId") or msg.get("id"), msg.get("threadId")

    def _time(self, msg: dict[str, Any]) -> str:
        return str(msg.get("messageTimestamp") or "")

    def _unread(self, msg: dict[str, Any]) -> bool | None:
        return "UNREAD" in msg["labelIds"] if isinstance(msg.get("labelIds"), list) else None

    def _own(self, msg: dict[str, Any]) -> bool:
        return "SENT" in (msg.get("labelIds") or [])

    def _content(self, msg: dict[str, Any]) -> dict[str, Any]:
        full_body = msg.get("messageText") or msg.get("body") or msg.get("snippet") or ""
        return {
            "from": msg.get("sender") or "",
            "subj": msg.get("subject") or "(No subject)",
            "snip": _clean_preview(msg.get("snippet") or str(full_body), 220),
            "body": full_body,
        }

    def send(self, card: dict[str, Any]) -> Any:
        if card.get("approved") is not True:
            raise CommandError("not_approved", "Sending Gmail requires approval")
        if not hasattr(self.client, "request_grant") or not hasattr(self.client, "execute"):
            raise CommandError("not_ready", "Gmail sending is disabled")
        return self._send_approved(card)

    async def _send_approved(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Sending Gmail")
        require_finished_reply(card.get("draft") or card.get("body"))
        slug = "GMAIL_REPLY_TO_THREAD" if card.get("thread") else "GMAIL_SEND_EMAIL"
        body = card.get("draft") or card.get("body") or ""
        grant = await self.client.request_grant(slug, account, card_id)
        if card.get("thread"):
            raw_thread = str(card["thread"]).split(":")[-1]
            args = {"thread_id": raw_thread, "message_body": body, **({"recipient_email": card["to"]} if card.get("to") else {})}
        else:
            args = {"recipient_email": card.get("to") or "", "subject": card.get("title") or "", "body": body}
        return await self.client.execute(slug, account, args, grant=grant)


CALENDAR_DAYS = (-7, 28)  # what the automatic sync looks at, counted from today


def is_link(text: str | None) -> bool:
    return re.fullmatch(r"https?://\S+", text or "") is not None


def join_link(url: str) -> dict[str, str]:
    return {"kind": "video", "l": "Join meeting", "url": url}


class CalendarConnector:
    """Priority 2a: Google Calendar & Outlook Calendar sync + approval-gated event creation."""

    def __init__(self, store: Store, client: Any, toolkit: str = "googlecalendar", *, now: Callable[[], datetime] | None = None):
        self.store = store
        self.client = client
        self.toolkit = toolkit
        self.now = now or (lambda: datetime.now().astimezone())

    async def sync(self, account: str) -> list[dict[str, Any]]:
        """Fetch the window around today; an event of it that two complete answers no longer have is removed."""
        prefix = f"{self.toolkit}:{account}:"
        today = self.now().astimezone().date()
        window = (today + timedelta(days=CALENDAR_DAYS[0]), today + timedelta(days=CALENDAR_DAYS[1]))
        found, complete = await self.events(account, window)
        changes = []
        for ident, data in found.items():
            rid = prefix + ident
            rows = self.store.read({"entity": "event", "id": rid})
            if rows:  # these two belong to the owner once the event is here
                data = {key: value for key, value in data.items() if key not in ("cat", "hopTo")}
                if all(rows[0].get(k) == v for k, v in data.items()):
                    continue
            changes.append(self.store.apply({
                "entity": "event", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
        gone = self._gone(prefix, found, window) if complete else set()
        if gone:
            found, complete = await self.events(account, window)
            gone &= self._gone(prefix, found, window) if complete else set()
        for rid in sorted(gone):
            changes.append(self.store.apply({"entity": "event", "op": "delete", "id": rid}, by="agent"))
        return changes

    def _gone(self, prefix: str, found: dict[str, Any], window: tuple[date, date]) -> set[str]:
        """Local rows of this account that the answer should hold but does not. `<id>#<day>` are the further days of a
        longer event; they follow its first day."""
        local = {row["id"].removeprefix(prefix): row for row in self.store.read({"entity": "event"}) if row["id"].startswith(prefix)}
        gone = set()
        for ident in local.keys() - found.keys():
            first = ident.split("#")[0]
            if window[0] <= event_date(local[ident]) <= window[1] and (
                first in found or (first in local and event_date(local[first]) >= window[0])
            ):
                gone.add(prefix + ident)
        return gone

    async def events(self, account: str, window: tuple[date, date]) -> tuple[dict[str, dict[str, Any]], bool]:
        """`({id: row}, whether this is everything in the window)`."""
        bounds = [
            datetime.combine(day, clock_time()).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            # A day more on both sides: an all-day event begins at midnight UTC, not at midnight here.
            for day in (window[0] - timedelta(days=1), window[1] + timedelta(days=2))
        ]
        found: dict[str, dict[str, Any]] = {}
        readable = True
        used: set[str] = set()
        page: str | None = None
        while True:
            result = await self.client.calendar_events(self.toolkit, account, *bounds, page)
            payload = result.get("response_data") if isinstance(result.get("response_data"), dict) else result
            items = next((payload[key] for key in ("items", "events", "value") if isinstance(payload.get(key), list)), None)
            if items is None:
                raise CommandError("bad_calendar", "The calendar answered without an event list")
            for ev in items:
                if ev.get("id") and ev.get("status") != "cancelled" and not ev.get("isCancelled"):
                    rows = self._rows(ev, window)
                    readable = readable and bool(rows)
                    found.update(rows)
            page = payload.get("nextPageToken")
            if not page or page in used or len(used) >= 10:
                return found, readable and not page and not payload.get("@odata.nextLink") and not payload.get("next_page_token")
            used.add(page)

    @staticmethod
    def _moment(value: Any) -> date | datetime | None:
        """A plain date for all-day events, else the local time."""
        zone = None
        if isinstance(value, dict):
            zone, value = value.get("timeZone"), value.get("dateTime") or value.get("date")
        text = str(value or "")
        try:
            if len(text) == 10:
                return date.fromisoformat(text)
            at = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
        if at.tzinfo is None and zone:
            try:
                at = at.replace(tzinfo=ZoneInfo(zone))
            except (KeyError, ValueError, OSError):
                pass  # a Windows zone name: the time is already the calendar's own wall clock
        return at.astimezone()

    def _rows(self, ev: dict[str, Any], window: tuple[date, date]) -> dict[str, dict[str, Any]]:
        """One row per event; an event longer than a day also gets one for each further day inside the window."""
        start, end = self._moment(ev.get("start")), self._moment(ev.get("end"))
        if ev.get("isAllDay") is True:  # Outlook gives midnight in UTC; the day is what counts
            start, end = (self._moment(str((ev.get(key) or {}).get("dateTime") or "")[:10]) for key in ("start", "end"))
        if start is None:
            return {}
        if isinstance(start, datetime):
            # The wall clock, so an event across the night of the clock change ends when it says.
            hours = (end.replace(tzinfo=None) - start.replace(tzinfo=None)).total_seconds() / 3600 if isinstance(end, datetime) else float(ev.get("duration_min") or 60) / 60
            first, begin = start.date(), start.hour + start.minute / 60
            if hours <= 24 or not isinstance(end, datetime):
                spans = [(first, begin, round(hours, 2) or 0.25)]  # only an event without a length gets one
            else:
                spans = [(first, begin, round(24 - begin, 2))]
                spans += [(first + timedelta(days=n), 0.0, 24.0) for n in range(1, (end.date() - first).days)]
                if end.hour or end.minute:
                    spans.append((end.date(), 0.0, round(end.hour + end.minute / 60, 2)))
        else:
            days = max(1, (end - start).days) if end and not isinstance(end, datetime) else 1
            spans = [(start + timedelta(days=n), 0.0, 24.0) for n in range(days)]
        attendees = ev.get("attendees") or []
        meeting = ev.get("onlineMeeting") if isinstance(ev.get("onlineMeeting"), dict) else {}
        place = ev.get("location")
        place = str((place.get("displayName") if isinstance(place, dict) else place) or "").strip() or None
        meet_url = ev.get("onlineMeetingUrl") or meeting.get("joinUrl") or ev.get("hangoutLink") or (place if is_link(place) else None)
        data = {
            "src": self.toolkit,
            "title": ev.get("summary") or ev.get("subject") or "(Untitled event)",
            "cat": "work" if self.toolkit == "outlookcalendar" else "personal",
            "att": len(attendees) if isinstance(attendees, list) else int(attendees or 0),
            "hopTo": [ev["hangoutLink"]] if ev.get("hangoutLink") else [],
            "hopIn": join_link(meet_url) if meet_url else None,
            "loc": place,
        }
        return {
            ev["id"] if number == 0 else f"{ev['id']}#{day.isoformat()}": {
                **data, "wk": calendar_week(day), "day": day.weekday(), "start": begin, "dur": length,
            }
            for number, (day, begin, length) in enumerate(spans)
            if number == 0 or window[0] <= day <= window[1] + timedelta(days=1)  # the day more: this event goes on
        }

    async def create_event(self, card: dict[str, Any]) -> dict[str, Any]:
        return await self._write(card, "Creating", "OUTLOOK_CALENDAR_CREATE_EVENT", "GOOGLECALENDAR_CREATE_EVENT")

    async def update_event(self, card: dict[str, Any]) -> dict[str, Any]:
        """Change what the card names: title, location, start and end. Everything else stays as it is there."""
        return await self._write(card, "Changing", "OUTLOOK_UPDATE_CALENDAR_EVENT", "GOOGLECALENDAR_PATCH_EVENT")

    async def delete_event(self, card: dict[str, Any]) -> dict[str, Any]:
        return await self._write(card, "Deleting", "OUTLOOK_DELETE_CALENDAR_EVENT", "GOOGLECALENDAR_DELETE_EVENT")

    async def _write(self, card: dict[str, Any], doing: str, outlook_slug: str, google_slug: str) -> dict[str, Any]:
        account, card_id = _require_approval(card, f"{doing} {self.toolkit} event")
        fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        outlook = self.toolkit == "outlookcalendar"
        slug = outlook_slug if outlook else google_slug
        args: dict[str, Any] = {}
        if doing != "Deleting":
            args = self._outlook_args(card, fields) if outlook else self._google_args(card, fields, create=doing == "Creating")
        if doing != "Creating":
            args["event_id"] = fields["event_id"]
            if not outlook:  # Outlook tells the guests by itself
                args |= {"calendar_id": "primary", "send_updates": "all" if fields.get("guests") else "none"}
        grant = await self.client.request_grant(slug, account, card_id)
        return await self.client.execute(slug, account, args, grant=grant)

    @staticmethod
    def _outlook_args(card: dict[str, Any], f: dict[str, Any]) -> dict[str, Any]:
        args: dict[str, Any] = {"subject": card["title"]} if card.get("title") else {}
        if f.get("start"):
            midnight = "T00:00:00" if f.get("all_day") else ""
            args |= {"start_datetime": f["start"] + midnight, "end_datetime": f["end"] + midnight, "time_zone": f.get("time_zone") or "UTC"}
            if f.get("all_day"):
                args["is_all_day"] = True
        if f.get("location") is not None:
            args["location"] = f["location"]
        return args

    @staticmethod
    def _google_args(card: dict[str, Any], f: dict[str, Any], *, create: bool) -> dict[str, Any]:
        args: dict[str, Any] = {"summary": card["title"]} if card.get("title") else {}
        if f.get("start"):
            name = "time" if not create else "date" if f.get("all_day") else "datetime"
            args |= {f"start_{name}": f["start"], f"end_{name}": f["end"]}
            if not f.get("all_day"):
                args["timezone"] = f.get("time_zone") or "UTC"
        if f.get("location") is not None:
            args["location"] = f["location"]
        if create:  # Composio adds a Meet link and the owner as a guest unless told otherwise
            args |= {"create_meeting_room": False, "exclude_organizer": True, "send_updates": "none"}
        return args

    @staticmethod
    def created_id(answer: dict[str, Any]) -> str | None:
        inner = answer.get("response_data") if isinstance(answer.get("response_data"), dict) else answer
        return str(inner["id"]) if inner.get("id") else None


class DriveConnector:
    """Priority 2b: Google Drive & OneDrive read-only search/read; writes/shares require Approval-Card."""

    def __init__(self, client: Any, toolkit: str = "googledrive"):
        self.client = client
        self.toolkit = toolkit

    async def search(self, account: str, query: str) -> list[dict[str, Any]]:
        res = await self.client.drive_search(self.toolkit, account, query)
        return list(res.get("files") or res.get("value") or res.get("items") or [])

    async def read(self, account: str, file_id: str) -> dict[str, Any]:
        return await self.client.drive_read(self.toolkit, account, file_id)

    async def share(self, card: dict[str, Any]) -> dict[str, Any]:
        _require_approval(card, f"Sharing {self.toolkit} file")
        raise CommandError("not_ready", "Drive sharing requires an approved connector write slug")


class LinkedInConnector:
    """Approval-gated LinkedIn posting via Composio (never posts without Approval-Card + one-time grant)."""

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def post(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Posting to LinkedIn")
        text = str(card.get("draft") or card.get("body") or "").strip()
        if not text:
            raise CommandError("bad_card", "LinkedIn post draft cannot be empty")
        if len(text) > 3000:
            raise CommandError("bad_card", "LinkedIn post exceeds 3000 characters")
        fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        url = str(fields.get("url") or "").strip()
        slug = "LINKEDIN_CREATE_ARTICLE_OR_URL_SHARE" if url else "LINKEDIN_CREATE_LINKED_IN_POST"
        args: dict[str, Any] = {"commentary": text} if not url else {"commentary": text, "url": url}
        grant = await self.client.request_grant(slug, account, card_id)
        return await self.client.execute(slug, account, args, grant=grant)


class XConnector:
    """Approval-gated X (Twitter) posting via Composio (never posts without Approval-Card + one-time grant)."""

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def post(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Posting to X")
        text = str(card.get("draft") or card.get("body") or "").strip()
        if not text:
            raise CommandError("bad_card", "X post draft cannot be empty")
        if len(text) > 280:
            raise CommandError("bad_card", "X post exceeds 280 characters")
        slug = "TWITTER_CREATION_OF_A_POST"
        grant = await self.client.request_grant(slug, account, card_id)
        return await self.client.execute(slug, account, {"text": text}, grant=grant)


def gmail_commands(store: Store, senses: Any, *, sync_mail=None) -> dict[str, Any]:
    async def sync(args: dict[str, Any]) -> dict[str, Any]:
        account = args.get("account")
        rows = store.read({"entity": "connection", "id": "gmail"})
        if not account or not rows or not any(
            x.get("on") and x.get("connectedAccountId") == account for x in rows[0]["accts"]
        ):
            raise CommandError("not_connected", "Choose an enabled Gmail account")
        if sync_mail is not None:
            return await sync_mail({"toolkit": "gmail", "account": account, "mirror": args.get("mirror") is True})
        gmail = Gmail(store, SensesComposioClient(store, senses))
        return {"changed": len(await gmail.sync(account))}

    return {"gmail.sync": sync}


def file_mail(home, store, args, row=None):
    """Save an independent local copy into Archive/Finance or a project's sources/context/research folder.
    `row`: the mail itself, when it is not the newest of its thread."""
    import hashlib
    import os
    import re
    from pathlib import Path
    from tempfile import NamedTemporaryFile

    ident = args.get("id")
    folder = args.get("folder")
    project_id = args.get("project")
    subfolder = str(args.get("subfolder") or "sources").strip().strip("/")
    if not isinstance(ident, str):
        raise CommandError("bad_args", "Select an imported message")
    rows = store.read({"entity": "thread", "id": ident})
    if not rows or rows[0].get("src") not in ("gmail", "outlook"):
        raise CommandError("bad_args", "Select an imported email")
    row = row or rows[0]

    if project_id:
        if subfolder not in ("sources", "context", "research"):
            raise CommandError("bad_args", "Choose sources, context or research")
        projs = store.read({"entity": "project", "id": str(project_id)})
        if not projs:
            raise CommandError("bad_args", "Select an existing project")
        proj = projs[0]
        settings = store.settings_get()
        sb = settings.get("secondBrain") if isinstance(settings.get("secondBrain"), dict) else {}
        base_str = sb.get("projects") or sb.get("root") or ""
        projects_root = Path(base_str).expanduser().resolve() if base_str else (Path(home).resolve() / "Second Brain" / "projects")
        proj_dir = projects_root / str(proj["name"])
        if not proj_dir.is_dir():
            proj_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        # Reuse existing legacy underscore folder if the migration hasn't run yet.
        legacy_map = {"sources": "_raw", "context": "_context", "research": "_research"}
        slot = subfolder
        if not (proj_dir / slot).is_dir() and (proj_dir / legacy_map[slot]).is_dir():
            slot = legacy_map[slot]
        dest = proj_dir / slot
        if dest.is_symlink():
            raise CommandError("unsafe_path", "Project folder cannot be a symlink")
        dest.mkdir(parents=True, mode=0o700, exist_ok=True)
        slug = re.sub(r"[^a-z0-9]+", "-", str(row.get("subj") or "email").lower()).strip("-")[:48] or "email"
        date_prefix = str(row.get("time") or "")[:10]
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_prefix):
            date_prefix = datetime.now().strftime("%Y-%m-%d")
        clean_body = html_to_markdown(row.get("body") or row.get("snip") or "", room=None)
        content = (
            f"# {row.get('subj') or '(No subject)'}\n\n"
            f"- **From:** {row.get('from') or ''}\n"
            f"- **Date:** {row.get('time') or ''}\n"
            f"- **Source:** {row.get('src')} ({row.get('acct') or ''})\n\n"
            f"---\n\n{clean_body}\n"
        )
        digest = hashlib.sha256((ident + "\0" + content).encode()).hexdigest()[:8]
        name = f"{date_prefix}-{slug}-{digest}.md"
        with NamedTemporaryFile(dir=dest, mode="w", encoding="utf-8", delete=False) as temp:
            temp.write(content)
        try:
            os.replace(temp.name, dest / name)
        finally:
            Path(temp.name).unlink(missing_ok=True)
        rel_path = f"{slot}/{name}"
        file_id = f"{project_id}:{rel_path}"
        if not store.read({"entity": "project_file", "id": file_id}):
            store.apply({
                "entity": "project_file", "op": "insert",
                "data": {"id": file_id, "project": project_id, "path": rel_path, "k": "md", "lock": subfolder == "sources", "t": content},
            }, by="agent")
        return {"path": str(dest / name), "project": project_id, "file": rel_path}

    if folder not in ("Finance", "Archive"):
        raise CommandError("bad_args", "Select an archive folder and message")
    content = "\n".join([
        str(row.get("from") or ""),
        str(row.get("time") or ""),
        str(row.get("subj") or ""),
        html_to_markdown(row.get("body") or row.get("snip") or "", room=None),
    ])
    name = hashlib.sha256((ident + "\0" + content).encode()).hexdigest() + ".txt"
    dest = Path(home).resolve()
    for part in ("Data", "Mail", folder):
        dest /= part
        dest.mkdir(mode=0o700, exist_ok=True)
        if dest.is_symlink():
            raise CommandError("unsafe_path", "Choose a local mail archive")
    with NamedTemporaryFile(dir=dest, mode="w", encoding="utf-8", delete=False) as temp:
        temp.write(content)
    try:
        os.replace(temp.name, dest / name)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    return {"path": str(dest / name)}


MIRROR_EVERY = timedelta(minutes=30)
CALENDAR_EVERY = timedelta(minutes=15)
POLL_SLACK = timedelta(seconds=30)  # polls do not come to the second; without it, one that is early costs a whole round
# Connection rows and the calendar their accounts hold. One Outlook sign-in covers mail and calendar.
CALENDAR_CONNECTIONS = {"gcal": "googlecalendar", "outlook": "outlookcalendar", "ocal": "outlookcalendar"}
SOURCE_NAMES = {"gmail": "Gmail", "outlook": "Outlook", "googlecalendar": "Google Kalender", "outlookcalendar": "Outlook Kalender"}


class MailMonitor:
    """Poll opted-in mailboxes and connected calendars. The connectors own cursors and idempotent upserts."""

    def __init__(self, store, sync, *, notify=None, clock=None):
        self.store, self.sync, self.notify = store, sync, notify
        self.clock = clock or (lambda: datetime.now().astimezone())
        self.lock = asyncio.Lock()
        self._last: dict[str, datetime] = {}  # in memory: an app start mirrors and fetches at once
        self._fetch: asyncio.Task[None] | None = None  # the briefing's own fetch, kept so it can finish in the background

    def _due(self, key: str, every: timedelta, now: datetime) -> bool:
        return key not in self._last or now - self._last[key] >= every - POLL_SLACK

    def _accounts(self, conn: str):
        rows = self.store.read({"entity": "connection", "id": conn})
        for item in rows[0].get("accts", []) if rows else []:
            if item.get("connectedAccountId") and item.get("on") and not item.get("lost"):
                yield item["connectedAccountId"], str(item.get("n") or "")

    def _watched(self) -> list[tuple[str, str, str, str]]:
        """Every account that is fetched on its own: (settings key, toolkit, account, name)."""
        settings = self.store.settings_get()
        mail = [(f"mailWatch.{toolkit}.{account}", toolkit, account, name)
                for toolkit in ("gmail", "outlook") for account, name in self._accounts(toolkit)]
        return [item for item in mail if settings.get(item[0]) is True] + [
            (f"calendarWatch.{toolkit}.{account}", toolkit, account, name)
            for conn, toolkit in CALENDAR_CONNECTIONS.items() for account, name in self._accounts(conn)]

    async def refresh(self, seconds: float) -> list[dict[str, Any]]:
        """Brings mail and calendars up to date for the briefing. What takes longer goes on in the background; each
        source comes back with its last success and whether that is from this fetch."""
        started = datetime.now().astimezone().replace(microsecond=0)
        self._fetch = asyncio.create_task(self.poll(everything=True))
        await asyncio.wait({self._fetch}, timeout=seconds)
        settings = self.store.settings_get()
        found: dict[str, dict[str, Any]] = {}
        for key, toolkit, _account, _name in self._watched():
            success = (settings.get(key + ".status") or {}).get("success")
            if not success and toolkit.endswith("calendar"):
                continue  # never answered: most likely not part of what was granted, the Apps page says so
            item = {"name": SOURCE_NAMES[toolkit], "success": success, "fresh": bool(success) and datetime.fromisoformat(success) >= started}
            known = found.get(item["name"])
            if known is None or known["success"] and (not success or datetime.fromisoformat(success) < datetime.fromisoformat(known["success"])):
                found[item["name"]] = item  # of several accounts, the one that is furthest behind
        return list(found.values())

    async def poll(self, _payload=None, *, everything: bool = False):
        if self.lock.locked() and not everything:
            return
        async with self.lock:
            now = self.clock()
            for key, toolkit, account, name in self._watched():
                if (key, toolkit, account, name) not in self._watched():
                    continue  # switched off while another account was being fetched
                if toolkit in ("gmail", "outlook"):
                    mirror = everything or self._due(key, MIRROR_EVERY, now)
                    result = await self._run(key, toolkit, account, name, mirror=mirror)
                    if mirror and result and not (result.get("mirror") or {}).get("error"):
                        self._last[key] = now
                elif everything or self._due(key, CALENDAR_EVERY, now):
                    self._last[key] = now
                    await self._run(key, toolkit, account, name)

    async def _run(self, key: str, toolkit: str, account: str, name: str, *, mirror: bool = False) -> dict[str, Any] | None:
        status = dict(self.store.settings_get().get(key + ".status") or {})
        result = None
        try:
            async with asyncio.timeout(240 if mirror else 90):
                result = await self.sync({"account": account, "toolkit": toolkit, **({"mirror": True} if mirror else {})})
            status = {"changed": result["changed"], "success": datetime.now().astimezone().isoformat(timespec="seconds")}
        except Exception as exc:
            status["error"] = exc.code if isinstance(exc, CommandError) else "sync_failed"
            status["failures"] = status.get("failures", 0) + 1
            # A calendar that never answered is most likely not part of what was granted: the Apps page says so, no alarm.
            expected = not toolkit.endswith("calendar") or "success" in status
            if status["failures"] == 3 and expected and self.notify is not None:
                self.notify("notify", {
                    "kind": "warn",
                    "title": f"{SOURCE_NAMES[toolkit]} wird gerade nicht aktualisiert",
                    "body": f"{name + ': ' if name else ''}Drei Abrufe nacheinander sind fehlgeschlagen. Tandem versucht es weiter; den Grund zeigt die Seite Apps.",
                })
        self.store.settings_set({key + ".status": status}, by="agent")
        return result


def connector_commands(store: Store, senses: Any, *, cards: Any = None, home: Any = None, draft_fn: Any = None,
                       calendar_locks: defaultdict[tuple[str, str], asyncio.Lock] | None = None) -> dict[str, Any]:
    client = SensesComposioClient(store, senses)
    if calendar_locks is None:
        calendar_locks = defaultdict(asyncio.Lock)
    mail_locks: dict[tuple[str, str], asyncio.Lock] = {}
    body_locks: dict[str, asyncio.Lock] = {}

    async def _ensure_outlook_body(tid: str) -> tuple[str, bool]:
        lock = body_locks.setdefault(tid, asyncio.Lock())
        async with lock:
            rows = store.read({"entity": "thread", "id": tid})
            if not rows:
                return "", False
            return await _hydrate_outlook_body(store, client, rows[0])

    async def _backfill_outlook_bodies(account: str) -> int:
        prefix = f"outlook:{account}:"
        settings = store.settings_get()
        checked = settings.get(OUTLOOK_BODY_CHECKED)
        checked_map = checked if isinstance(checked, dict) else {}
        candidates = [
            row for row in store.read({"entity": "thread"})
            if row.get("src") == "outlook"
            and str(row.get("id") or "").startswith(prefix)
            and len(str(row.get("body") or "")) <= OUTLOOK_PREVIEW
            and (mid := str(settings.get(f"mailMsgId.{row['id']}") or "").strip())
            and checked_map.get(row["id"]) != mid
        ]
        candidates.sort(key=lambda r: str(r.get("time") or ""), reverse=True)
        hydrated = 0
        for row in candidates[:OUTLOOK_HYDRATE_BATCH]:
            try:
                _body, updated = await _ensure_outlook_body(str(row["id"]))
                if updated:
                    hydrated += 1
            except CommandError as error:
                if error.code == "already_trashed":
                    continue
                log.warning("mail: Outlook body backfill stopped (%s)", error.code)
                break
        return hydrated

    async def link(args: dict[str, Any]) -> dict[str, Any]:
        return await client.link(str(args.get("toolkit") or ""), str(args.get("alias") or ""))

    async def status(args: dict[str, Any]) -> dict[str, Any]:
        return await client.link_status(str(args.get("request_id") or ""))

    async def accounts(_args: dict[str, Any]) -> dict[str, Any]:
        return await client.accounts()

    async def disconnect(args: dict[str, Any]) -> dict[str, Any]:
        return await client.disconnect(str(args.get("account") or ""))

    async def sync(args: dict[str, Any]) -> dict[str, Any]:
        toolkit = str(args.get("toolkit") or "").strip().lower()
        account = str(args.get("account") or "").strip()
        if not account:
            raise CommandError("bad_args", "sync requires a connected account id")
        if toolkit in {"gmail", "outlook"}:
            connector = Gmail if toolkit == "gmail" else Outlook
            lock = mail_locks.setdefault((toolkit, account), asyncio.Lock())
            async with lock:
                mailbox = connector(store, client, cards=cards, home=home, draft_fn=draft_fn)
                result: dict[str, Any] = {"changed": len(await mailbox.sync(account))}
                if toolkit == "outlook":
                    hydrated = await _backfill_outlook_bodies(account)
                    if hydrated:
                        result["changed"] += hydrated
                        result["hydrated"] = hydrated
                if args.get("mirror") is True:
                    try:
                        result["mirror"] = await mailbox.reconcile(account)
                        result["changed"] += result["mirror"]["removed"] + result["mirror"]["read"]
                    except CommandError as error:  # the new mail is in; the next mirror tries again
                        result["mirror"] = {"error": error.code}
                return result
        if toolkit in {"googlecalendar", "outlookcalendar"}:
            async with calendar_locks[toolkit, account]:
                return {"changed": len(await CalendarConnector(store, client, toolkit).sync(account))}
        raise CommandError("bad_args", f"Unsupported sync toolkit {toolkit}")

    async def load_older(args: dict[str, Any]) -> dict[str, Any]:
        toolkit = str(args.get("toolkit") or "").strip().lower()
        account = str(args.get("account") or "").strip()
        if toolkit not in {"gmail", "outlook"} or not account:
            raise CommandError("bad_args", "load_older requires toolkit (gmail|outlook) and account")
        backfill_key = f"{toolkit}.backfill.{account}"
        connector = Gmail if toolkit == "gmail" else Outlook
        lock = mail_locks.setdefault((toolkit, account), asyncio.Lock())
        total_changed = 0
        next_token: str | None = None
        async with lock:
            token = str(store.settings_get().get(backfill_key) or "").strip() or None
            for _step in range(3):
                prev_token = token
                changed = await connector(store, client, cards=cards, home=home, draft_fn=draft_fn).sync(
                    account, max_pages=1, page_token=token, backfill=True,
                )
                total_changed += len(changed)
                next_token = str(store.settings_get().get(backfill_key) or "").strip() or None
                token = next_token
                if total_changed > 0 or not next_token or next_token == prev_token:
                    break
        return {"changed": total_changed, "hasMore": bool(next_token), "nextToken": next_token}

    def _is_already_trashed(exc: Exception, src: str) -> bool:
        msg = str(exc).lower()
        if "already_trashed" in msg or "already in trash" in msg or "already trashed" in msg:
            return True
        if src == "gmail":
            return "requested entity was not found" in msg
        if src == "outlook":
            return any(p in msg for p in ("erroritemnotfound", "not found", "already in deleted", "already deleted"))
        return False

    def _delete_thread_local(tid: str) -> None:
        delete_thread_local(store, tid, cards=cards)

    async def trash_mail(args: dict[str, Any]) -> dict[str, Any]:
        """Move an email to Trash / Deleted Items in Gmail or Outlook and remove it locally."""
        if args.get("confirmed") is not True:
            raise CommandError("confirmation_required", "Deleting an email requires explicit confirmation")
        tid = str(args.get("id") or "").strip()
        rows = store.read({"entity": "thread", "id": tid})
        if not rows:
            raise CommandError("not_found", f"No thread {tid}")
        row = rows[0]
        src = str(row.get("src") or "").lower()
        account = str(row.get("acct") or "").strip()
        if src not in {"gmail", "outlook"} or not account:
            raise CommandError("bad_args", "Only connected Gmail or Outlook messages can be deleted here")
        already_trashed = False
        raw_mid = str(store.settings_get().get(f"mailMsgId.{tid}") or "").strip()
        try:
            if not raw_mid:
                raw_conv = tid.split(":")[-1]
                if src == "gmail":
                    fetched = await client.execute("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", account, {"thread_id": raw_conv})
                    msgs = fetched.get("messages") if isinstance(fetched, dict) else []
                    if isinstance(msgs, list) and msgs:
                        raw_mid = str(msgs[-1].get("messageId") or msgs[-1].get("id") or "").strip()
                else:
                    fetched = await client.execute("OUTLOOK_LIST_MESSAGES", account, {"conversation_id": raw_conv})
                    msgs = (fetched.get("value") or fetched.get("messages") or []) if isinstance(fetched, dict) else []
                    if isinstance(msgs, list) and msgs:
                        raw_mid = str(msgs[-1].get("id") or msgs[-1].get("messageId") or "").strip()
                        if raw_mid:
                            store.settings_set({f"mailMsgId.{tid}": raw_mid})
                    else:
                        already_trashed = True
            if not already_trashed and not raw_mid:
                raise CommandError("bad_mail", "Could not resolve provider message id for deletion")
            if not already_trashed:
                card_id = "trash_" + hashlib.sha256(tid.encode("utf-8")).hexdigest()[:16]
                if src == "gmail":
                    slug = "GMAIL_MOVE_TO_TRASH"
                    grant = await client.request_grant(slug, account, card_id)
                    await client.execute(slug, account, {"message_id": raw_mid}, grant=grant)
                else:
                    slug = "OUTLOOK_MOVE_MESSAGE"
                    grant = await client.request_grant(slug, account, card_id)
                    try:
                        await client.execute(slug, account, {"message_id": raw_mid, "destination_id": "deleteditems"}, grant=grant)
                    except Exception as move_exc:
                        if "conversationid" in str(move_exc).lower():
                            fetched = await client.execute("OUTLOOK_LIST_MESSAGES", account, {"conversation_id": tid.split(":")[-1]})
                            msgs = (fetched.get("value") or fetched.get("messages") or []) if isinstance(fetched, dict) else []
                            resolved = str(msgs[-1].get("id") or "").strip() if isinstance(msgs, list) and msgs else ""
                            if not resolved:
                                already_trashed = True
                            else:
                                raw_mid = resolved
                                store.settings_set({f"mailMsgId.{tid}": raw_mid})
                                g2 = await client.request_grant(slug, account, card_id + "_r")
                                await client.execute(slug, account, {"message_id": raw_mid, "destination_id": "deleteditems"}, grant=g2)
                        else:
                            raise
        except Exception as exc:
            if _is_already_trashed(exc, src):
                already_trashed = True
            else:
                raise
        _delete_thread_local(tid)
        return {"ok": True, "id": tid, "src": src, "messageId": raw_mid, "trashed": True, "alreadyTrashed": already_trashed}

    async def trash_mail_batch(args: dict[str, Any]) -> dict[str, Any]:
        """Move multiple Gmail/Outlook emails to Trash / Deleted Items using native batch endpoints with fallback."""
        if args.get("confirmed") is not True:
            raise CommandError("confirmation_required", "Deleting emails requires explicit confirmation")
        raw_ids = args.get("ids")
        if not isinstance(raw_ids, list) or not raw_ids:
            raise CommandError("bad_args", "ids must be a non-empty list")
        ids = list(dict.fromkeys(str(i).strip() for i in raw_ids if str(i).strip()))
        settings = store.settings_get()
        results: list[dict[str, Any]] = []
        trashed = 0
        already = 0
        failed: list[dict[str, str]] = []
        deleted_tids: set[str] = set()

        # Group by (src, account) so Gmail (<=1000/call) and Outlook (<=20/call) use fast native batch endpoints.
        groups: dict[tuple[str, str], list[tuple[str, str]]] = {}
        fallback_tids: list[str] = []
        for tid in ids:
            rows = store.read({"entity": "thread", "id": tid})
            if not rows:
                already += 1
                results.append({"ok": True, "id": tid, "trashed": True, "alreadyTrashed": True})
                continue
            row = rows[0]
            src = str(row.get("src") or "").lower()
            account = str(row.get("acct") or "").strip()
            if src not in {"gmail", "outlook"} or not account:
                err_msg = "Only connected Gmail or Outlook messages can be deleted here"
                failed.append({"id": tid, "error": err_msg})
                results.append({"ok": False, "id": tid, "error": err_msg})
                continue
            raw_mid = str(settings.get(f"mailMsgId.{tid}") or "").strip()
            if raw_mid:
                groups.setdefault((src, account), []).append((tid, raw_mid))
            else:
                fallback_tids.append(tid)

        for (src, account), entries in groups.items():
            chunk_size = 1000 if src == "gmail" else 20
            slug = "GMAIL_BATCH_MODIFY_MESSAGES" if src == "gmail" else "OUTLOOK_BATCH_MOVE_MESSAGES"
            for i in range(0, len(entries), chunk_size):
                chunk = entries[i : i + chunk_size]
                chunk_tids = [t for t, _ in chunk]
                chunk_mids = [m for _, m in chunk]
                card_id = "trashb_" + hashlib.sha256(",".join(chunk_tids).encode("utf-8")).hexdigest()[:16]
                try:
                    grant = await client.request_grant(slug, account, card_id)
                    if src == "gmail":
                        payload = {"messageIds": chunk_mids, "addLabelIds": ["TRASH"], "removeLabelIds": ["INBOX"]}
                    else:
                        payload = {"message_ids": chunk_mids, "destination_id": "deleteditems"}
                    await client.execute(slug, account, payload, grant=grant)
                    for tid, mid in chunk:
                        deleted_tids.add(tid)
                        trashed += 1
                        results.append({"ok": True, "id": tid, "src": src, "messageId": mid, "trashed": True, "alreadyTrashed": False})
                except Exception:
                    # Native batch failed (e.g. stale/already-trashed ID in chunk) -> fall back for just this chunk.
                    fallback_tids.extend(chunk_tids)

        if deleted_tids:
            for tid in deleted_tids:
                _delete_thread_local(tid)

        if fallback_tids:
            sem = asyncio.Semaphore(4)

            async def _run_one(tid: str) -> dict[str, Any]:
                async with sem:
                    try:
                        return await trash_mail({"id": tid, "confirmed": True})
                    except Exception as exc:
                        return {"ok": False, "id": tid, "error": str(exc)}

            for res in await asyncio.gather(*(_run_one(t) for t in fallback_tids)):
                results.append(res)
                if res.get("ok"):
                    if res.get("alreadyTrashed"):
                        already += 1
                    else:
                        trashed += 1
                else:
                    failed.append({"id": res["id"], "error": res.get("error", "unknown error")})

        return {
            "ok": len(failed) == 0,
            "total": len(ids),
            "trashed": trashed,
            "alreadyTrashed": already,
            "failed": failed,
            "results": results,
        }

    def cleanup_propose(args: dict[str, Any]) -> dict[str, Any]:
        """Build a Gmail+Outlook cleanup proposal card (and optionally post it to Chat)."""
        src_filter = str(args.get("src") or "all").strip().lower()
        limit = max(1, min(60, int(args.get("limit") or 25)))
        triage = store.settings_get().get("triage") or {}
        prio_th = int(triage.get("priority", 70))
        fyi_th = int(triage.get("fyi", 0))
        threads = [
            t for t in store.read({"entity": "thread"})
            if str(t.get("src") or "").lower() in {"gmail", "outlook"}
            and (src_filter == "all" or str(t.get("src") or "").lower() == src_filter)
        ]
        noise_kw = ("job", "indeed", "linkedin", "newsletter", "unsubscribe", "rabatt", "sale", "deal", "promo", "werbung", "gutschein", "shop", "digest", "alert")
        keep_kw = ("rechnung", "beleg", "invoice", "receipt", "payment", "zahlung", "mahnung", "frist", "steuer", "confirm you'd like to keep")
        items: list[dict[str, Any]] = []
        for t in threads:
            score = int(t.get("score") or 0)
            subj = str(t.get("subj") or "")
            sender = str(t.get("from") or "")
            snip = str(t.get("snip") or "")
            blob = f"{subj} {sender} {snip}".lower()
            is_keep = any(k in blob for k in keep_kw) or score >= prio_th
            is_noise = (score < fyi_th) or any(k in blob for k in noise_kw)
            suggested = bool(is_noise and not any(k in blob for k in keep_kw))
            reason = "Beleg / wichtig" if any(k in blob for k in keep_kw) else ("Priority" if score >= prio_th else ("Werbung / Job-Alert" if is_noise else "Zur Prüfung"))
            items.append({
                "id": t["id"],
                "src": str(t.get("src") or "").lower(),
                "acct": str(t.get("acct") or ""),
                "from": sender,
                "subj": subj,
                "time": str(t.get("time") or ""),
                "score": score,
                "suggested": suggested,
                "reason": reason,
            })
        items.sort(key=lambda x: (not x["suggested"], x["score"]))
        items = items[:limit]
        card = {
            "id": "cleanup_" + hashlib.sha256(",".join(x["id"] for x in items).encode("utf-8")).hexdigest()[:12],
            "status": "open",
            "srcFilter": src_filter,
            "items": items,
            "suggestedCount": sum(1 for x in items if x["suggested"]),
        }
        if args.get("postToChat"):
            agent_id = str(args.get("agent") or "main")
            now_hm = time.strftime("%H:%M")
            msg_id = "msg_cln_" + hashlib.sha256(f"{card['id']}:{time.time()}".encode("utf-8")).hexdigest()[:10]
            txt = (
                f"Ich habe deine **{len(items)}** aktuellen Mails aus Gmail und Outlook geprüft "
                f"und **{card['suggestedCount']} Aufräum-Kandidaten** vorausgewählt. "
                "Wichtige Mails und Belege bleiben abgewählt."
            )
            card = {
                "kind": "mail_cleanup",
                "id": "cleanup_" + hashlib.sha256(",".join(x["id"] for x in items).encode("utf-8")).hexdigest()[:12],
                "status": "open",
                "srcFilter": src_filter,
                "items": items,
                "suggestedCount": sum(1 for x in items if x["suggested"]),
            }
            store.apply({
                "entity": "message",
                "op": "insert",
                "data": {"id": msg_id, "agent": agent_id, "who": agent_id, "t": now_hm, "text": txt, "card": card},
            }, by="tandem")
        return {"ok": True, "card": card}

    async def draft_with_context(args: dict[str, Any]) -> dict[str, Any]:
        tid = str(args.get("id") or "").strip()
        rows = store.read({"entity": "thread", "id": tid})
        if not rows:
            raise CommandError("not_found", f"No thread {tid}")
        row = rows[0]
        sender = str(row.get("from") or "")
        subj = str(row.get("subj") or "(No subject)")
        body = str(row.get("body") or row.get("snip") or "")
        def message() -> str:
            return str(store.settings_get().get(f"mailMsgId.{tid}") or "")

        def free_card() -> dict[str, Any] | None:
            there = _reply_card(store, tid)[1]
            if _busy(there, "email"):
                raise CommandError("card_busy", "Another card for this mail is waiting or being carried out. Decide it in Prepared for you first.")
            return there

        def kept(there: dict[str, Any]) -> dict[str, Any]:
            return {"ok": True, "cardId": there["id"], "threadId": tid, "cites": [], "styleNotes": [], "priorCount": 0, "aiDrafted": False, "kept": True}

        there = free_card()
        if there and cards is not None and cards.touched(there["id"]):
            return kept(there)
        provider_mid = message()
        if row.get("src") == "outlook" and len(body) <= OUTLOOK_PREVIEW and provider_mid:  # saved before the whole text was fetched
            try:
                body, _ = await _ensure_outlook_body(tid)
            except CommandError as error:
                log.warning("mail: the whole text could not be fetched (%s)", error.code)
        route = str(row.get("route") or "")
        project_name = route.removeprefix("project:") if route.startswith("project:") else None
        if not project_name and route and route not in {"finance", "calendar", "inbox"}:
            # Allow direct project id or name stored in `route`.
            projs = store.read({"entity": "project"})
            hit = next((p for p in projs if p.get("id") == route or str(p.get("name") or "").lower() == route.lower()), None)
            if hit:
                project_name = str(hit["name"])
        project_context, cites = _load_project_context_text(home, store, project_name) if project_name else ("", [])
        style_notes = _load_style_notes(home)
        sender_domain = sender.split("@")[-1].rstrip(">").lower() if "@" in sender else ""
        prior_count = 0
        for other in store.read({"entity": "thread"}):
            if other.get("id") != tid and sender_domain and sender_domain in str(other.get("from") or "").lower():
                prior_count += 1
        why_parts = [f"Kontext-Entwurf für „{subj}“"]
        if cites:
            why_parts.append(f"Quellen: {', '.join(cites[:2])}")
        if style_notes:
            why_parts.append("Stil-Notizen aktiv")
        if prior_count:
            why_parts.append(f"{prior_count} frühere Mail(s) von {sender_domain}")
        draft_body, failed = "", ""
        if draft_fn is not None:
            draft_body, failed = await _ask_for_draft(
                draft_fn, sender=sender, subject=subj, body=html_to_markdown(body)[:DRAFT_ROOM],
                project_name=project_name, project_context=project_context, style_notes=style_notes,
            )
            if draft_body:
                why_parts.append(f"KI-Entwurf ({project_name})" if project_name else "KI-Entwurf")
        if not store.read({"entity": "thread", "id": tid}):
            raise CommandError("not_found", "This mail is no longer in the inbox")
        there = free_card()
        if there and not draft_body and not there.get("draft"):
            raise CommandError("draft_failed", "The chat model wrote no text. Try again, or write the reply yourself.")
        if there and (not draft_body or message() != provider_mid):  # what is there is better, or answers a newer message
            return kept(there)
        ai_drafted = bool(draft_body)
        if not ai_drafted:
            draft_body = f"Hallo,\n\ndanke für Ihre Nachricht zu „{subj}“.\n\n{CHECK_FIRST}\n\nViele Grüße"
        card_id, saved = _save_reply_card(cards, store, {
            "kind": "email",
            "app": str(row.get("src") or "gmail"),
            "src": str(row.get("src") or "gmail"),
            "acct": str(row.get("acct") or ""),
            "agent": "main",
            "thread": tid,
            "to": sender,
            "title": subj,
            "why": " · ".join(why_parts),
            "cta": "Antwort senden",
            "tool": "mail_reply",
            "draft": draft_body,
            "fields": {"thread": tid, "provider_message_id": provider_mid, "mail_time": str(row.get("time") or ""), "cites": cites, "styleNotes": style_notes,
                       **({} if ai_drafted else {"draft_state": failed or "no_answer"})},
        }) if cards is not None else (None, False)
        return {"ok": True, "cardId": card_id, "threadId": tid, "cites": cites, "styleNotes": style_notes, "priorCount": prior_count, "aiDrafted": ai_drafted and saved, "kept": not saved}

    async def _resolve_message_id(tid: str, src: str, account: str) -> tuple[str, bool]:
        """Resolve provider message id for a synced thread. Returns (message_id, already_gone)."""
        raw_mid = str(store.settings_get().get(f"mailMsgId.{tid}") or "").strip()
        if raw_mid:
            return raw_mid, False
        raw_conv = tid.split(":")[-1]
        if src == "gmail":
            fetched = await client.execute("GMAIL_FETCH_MESSAGE_BY_THREAD_ID", account, {"thread_id": raw_conv})
            msgs = fetched.get("messages") if isinstance(fetched, dict) else []
            if isinstance(msgs, list) and msgs:
                mid = str(msgs[-1].get("messageId") or msgs[-1].get("id") or "").strip()
                if mid:
                    store.settings_set({f"mailMsgId.{tid}": mid})
                    return mid, False
            return "", True
        fetched = await client.execute("OUTLOOK_LIST_MESSAGES", account, {"conversation_id": raw_conv})
        msgs = (fetched.get("value") or fetched.get("messages") or []) if isinstance(fetched, dict) else []
        if isinstance(msgs, list) and msgs:
            mid = str(msgs[-1].get("id") or msgs[-1].get("messageId") or "").strip()
            if mid:
                store.settings_set({f"mailMsgId.{tid}": mid})
                return mid, False
        return "", True

    async def _ensure_folder_id(src: str, account: str, folder_name: str, card_id: str) -> str:
        """Find or create a Gmail label / Outlook mail folder matching folder_name (case-insensitive)."""
        want = folder_name.strip()
        want_low = want.lower()
        aliases = {want_low}
        if want_low in {"finance", "finanzen"}:
            aliases.update({"finance", "finanzen"})
        if src == "gmail":
            listed = await client.execute("GMAIL_LIST_LABELS", account, {})
            payload = listed.get("response_data") if isinstance(listed, dict) and isinstance(listed.get("response_data"), dict) else listed
            labels = (payload.get("labels") if isinstance(payload, dict) else None) or []
            for lbl in labels:
                if isinstance(lbl, dict) and str(lbl.get("name") or "").strip().lower() in aliases:
                    lid = str(lbl.get("id") or "").strip()
                    if lid:
                        return lid
            grant = await client.request_grant("GMAIL_CREATE_LABEL", account, card_id + "_lbl")
            created = await client.execute("GMAIL_CREATE_LABEL", account, {"label_name": want}, grant=grant)
            cp = created.get("response_data") if isinstance(created, dict) and isinstance(created.get("response_data"), dict) else created
            lid = str((cp or {}).get("id") or "").strip()
            if not lid:
                raise CommandError("folder_failed", f"Could not create Gmail label {want}")
            return lid

        listed = await client.execute("OUTLOOK_LIST_MAIL_FOLDERS", account, {})
        payload = listed.get("response_data") if isinstance(listed, dict) and isinstance(listed.get("response_data"), dict) else listed
        folders = ((payload.get("value") or payload.get("folders")) if isinstance(payload, dict) else None) or []
        for fld in folders:
            if isinstance(fld, dict) and str(fld.get("displayName") or fld.get("name") or "").strip().lower() in aliases:
                fid = str(fld.get("id") or "").strip()
                if fid:
                    return fid
        grant = await client.request_grant("OUTLOOK_CREATE_MAIL_FOLDER", account, card_id + "_fld")
        created = await client.execute("OUTLOOK_CREATE_MAIL_FOLDER", account, {"display_name": want, "return_existing_if_exists": True}, grant=grant)
        cp = created.get("response_data") if isinstance(created, dict) and isinstance(created.get("response_data"), dict) else created
        fid = str((cp or {}).get("id") or "").strip()
        if not fid:
            raise CommandError("folder_failed", f"Could not create Outlook folder {want}")
        return fid

    async def _older_mail(src: str, account: str, message: str) -> dict[str, Any]:
        """A mail that is not the newest of its thread; only that one is kept here."""
        if src == "gmail":
            found = await client.execute("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", account, {"message_id": message, "format": "full"})
        else:
            found = await client.execute("OUTLOOK_GET_MESSAGE", account, {"message_id": message, "select": ["id", "subject", "from", "receivedDateTime", "body"]})
        found = found.get("response_data") if isinstance(found.get("response_data"), dict) else found
        box = (Gmail if src == "gmail" else Outlook)(store, client)
        mail = {**box._content(found), "time": box._time(found)}
        if not mail["body"]:
            raise CommandError("mail_fetch_failed", "This mail could not be read again, so nothing was filed")
        return mail

    async def file_and_move_mail(args: dict[str, Any]) -> dict[str, Any]:
        """Save a local copy (project/Finance/Archive), move the email into a matching folder out of Inbox, and remove it from local Inbox."""
        tid = str(args.get("id") or "").strip()
        rows = store.read({"entity": "thread", "id": tid})
        row = rows[0] if rows else None
        newest = str(store.settings_get().get(f"mailMsgId.{tid}") or "")
        message = str(args.get("message") or "") or newest  # a card names its mail; meanwhile a newer one may be here
        if row and newest and message != newest:
            row = {**row, **await _older_mail(str(row.get("src") or ""), str(row.get("acct") or ""), message)}
        saved = file_mail(home, store, args, row)
        if not row or args.get("move") is False:
            return {**saved, "moved": False}

        src = str(row.get("src") or "").lower()
        account = str(row.get("acct") or "").strip()
        project_id = str(args.get("project") or "").strip()
        if project_id:
            projs = store.read({"entity": "project", "id": project_id})
            folder_name = str(projs[0]["name"]).strip() if projs else project_id
        else:
            folder_name = str(args.get("folder") or "Archive").strip() or "Archive"

        if src not in {"gmail", "outlook"} or not account:
            _delete_thread_local(tid)
            return {**saved, "moved": True, "removedFromInbox": True, "folderName": folder_name, "alreadyMoved": False}

        already_moved = False
        try:
            raw_mid, already_gone = (message, False) if message else await _resolve_message_id(tid, src, account)
            if already_gone:
                already_moved = True
            else:
                card_id = "file_" + hashlib.sha256(f"{tid}:{folder_name}".encode("utf-8")).hexdigest()[:16]
                dest_id = await _ensure_folder_id(src, account, folder_name, card_id)
                if src == "gmail":
                    slug = "GMAIL_BATCH_MODIFY_MESSAGES"
                    grant = await client.request_grant(slug, account, card_id)
                    await client.execute(slug, account, {
                        "messageIds": [raw_mid],
                        "addLabelIds": [dest_id],
                        "removeLabelIds": ["INBOX"],
                    }, grant=grant)
                else:
                    slug = "OUTLOOK_MOVE_MESSAGE"
                    grant = await client.request_grant(slug, account, card_id)
                    await client.execute(slug, account, {
                        "message_id": raw_mid,
                        "destination_id": dest_id,
                    }, grant=grant)
        except Exception as exc:
            if _is_already_trashed(exc, src):
                already_moved = True
            else:
                return {**saved, "moved": False, "removedFromInbox": False, "folderName": folder_name, "moveError": str(exc),
                        "moveErrorCode": exc.code if isinstance(exc, CommandError) else "outcome_unknown"}

        # Another mail of this thread stays in the inbox, or its reply is still to be written.
        waits = any(job["card"]["thread"] == tid and _message(job) != message for job in _waiting(store).values())
        stays = waits or str(store.settings_get().get(f"mailMsgId.{tid}") or "") not in ("", message)
        if not stays:
            _delete_thread_local(tid)
        return {**saved, "moved": True, "removedFromInbox": not stays, "folderName": folder_name, "alreadyMoved": already_moved}

    async def drive_search(args: dict[str, Any]) -> dict[str, Any]:
        toolkit = str(args.get("toolkit") or "googledrive").strip().lower()
        account = str(args.get("account") or "").strip()
        query = str(args.get("query") or "").strip()
        files = await DriveConnector(client, toolkit).search(account, query)
        return {"files": files}

    def prepare_social_post(args: dict[str, Any]) -> dict[str, Any]:
        """Queue an editable LinkedIn or X post draft in Prepared for you (never posts directly)."""
        if cards is None:
            raise CommandError("not_ready", "Cards store is not configured")
        platform = str(args.get("platform") or "").strip().lower()
        if platform == "twitter":
            platform = "x"
        if platform not in {"linkedin", "x"}:
            raise CommandError("bad_args", "platform must be 'linkedin' or 'x'")
        text = str(args.get("text") or "").strip()
        if not text:
            raise CommandError("bad_args", "text is required")
        limit = 280 if platform == "x" else 3000
        if len(text) > limit:
            raise CommandError("bad_args", f"{platform} post exceeds {limit} characters")
        account = str(args.get("account") or "").strip()
        if not account:
            rows = store.read({"entity": "connection", "id": platform})
            accts = rows[0].get("accts", []) if rows else []
            active = next((a for a in accts if a.get("on") and a.get("connectedAccountId")), None)
            account = str(active.get("connectedAccountId") or "") if active else ""
        if not account.startswith("ca_"):
            raise CommandError("not_connected", f"Connect an active {platform} account first")
        label = "LinkedIn" if platform == "linkedin" else "X"
        title = str(args.get("title") or f"{label} Post Draft").strip()[:120]
        why = str(args.get("why") or f"Prepared {label} post draft — waits for your approval before publishing.").strip()
        url = str(args.get("url") or "").strip()
        tool = "LINKEDIN_CREATE_ARTICLE_OR_URL_SHARE" if (platform == "linkedin" and url) else ("LINKEDIN_CREATE_LINKED_IN_POST" if platform == "linkedin" else "TWITTER_CREATION_OF_A_POST")
        card_id = cards.prepare({
            "kind": "post",
            "app": platform,
            "src": platform,
            "acct": account,
            "agent": str(args.get("agent") or "main"),
            "to": str(args.get("to") or f"{label} Feed"),
            "title": title,
            "why": why,
            "cta": f"Post to {label}",
            "tool": tool,
            "draft": text,
            "fields": {"platform": platform, **({"url": url} if url else {})},
        })
        return {"ok": True, "cardId": card_id, "platform": platform, "tool": tool}

    async def mute_sender(args: dict[str, Any]) -> dict[str, Any]:
        """Unsubscribe (RFC 8058), move past mails to Spam/Trash, and block sender/domain permanently."""
        if args.get("confirmed") is not True:
            raise CommandError("not_approved", "Muting and moving mails requires confirmed=True")
        from tandem_brain.tools.mail import mute_sender_core

        tid = str(args.get("id") or "").strip()
        sender = str(args.get("sender") or "").strip()
        account = str(args.get("account") or "").strip()
        sample_mid = ""
        if tid:
            rows = store.read({"entity": "thread", "id": tid})
            if rows:
                row = rows[0]
                if not sender:
                    sender = str(row.get("from") or "")
                if not account:
                    account = str(row.get("acct") or "")
                sample_mid = str(store.settings_get().get(f"mailMsgId.{tid}") or "")
        if not account or not sender:
            raise CommandError("bad_args", "Provide an imported thread id or both account and sender")
        card_id = "mute_" + hashlib.sha256(f"{account}:{sender}:{time.time():.0f}".encode("utf-8")).hexdigest()[:16]
        return await mute_sender_core(
            store,
            client,
            account=account,
            sender=sender,
            scope=str(args.get("scope") or "sender"),
            mode=str(args.get("mode") or "spam"),
            unsubscribe=args.get("unsubscribe", True) is not False,
            card_id=card_id,
            sample_message_id=sample_mid,
            cards=cards,
        )

    def unmute_sender(args: dict[str, Any]) -> dict[str, Any]:
        """Remove a sender or domain from Tandem's blockedSenders list."""
        target = str(args.get("sender") or "").strip().lower()
        if not target:
            raise CommandError("bad_args", "sender is required")
        current = list(store.settings_get().get("blockedSenders") or [])
        kept = [x for x in current if str(x.get("sender") if isinstance(x, dict) else x).strip().lower() != target]
        store.settings_set({"blockedSenders": kept})
        return {"ok": True, "sender": target, "remaining": len(kept)}

    def blocked_senders(_args: dict[str, Any]) -> dict[str, Any]:
        return {"items": list(store.settings_get().get("blockedSenders") or [])}

    async def ensure_body(args: dict[str, Any]) -> dict[str, Any]:
        """Fetch and persist the full Outlook body for a thread that only has its 255-char preview."""
        tid = str(args.get("id") or "").strip()
        rows = store.read({"entity": "thread", "id": tid})
        if not rows:
            raise CommandError("not_found", f"No thread {tid}")
        try:
            body, updated = await _ensure_outlook_body(tid)
        except CommandError as error:
            log.warning("mail: the whole text could not be fetched (%s)", error.code)
            return {"ok": True, "id": tid, "updated": False, "error": error.code}
        return {"ok": True, "id": tid, "updated": updated, "length": len(body)}

    return {
        **gmail_commands(store, senses, sync_mail=sync),
        "connectors.link": link,
        "connectors.status": status,
        "connectors.accounts": accounts,
        "connectors.disconnect": disconnect,
        "connectors.sync": sync,
        "connectors.load_older": load_older,
        "connectors.file_mail": file_and_move_mail,
        "connectors.trash_mail": trash_mail,
        "connectors.trash_mail_batch": trash_mail_batch,
        "connectors.mute_sender": mute_sender,
        "connectors.unmute_sender": unmute_sender,
        "connectors.blocked_senders": blocked_senders,
        "mail.cleanup_propose": cleanup_propose,
        "mail.draft_with_context": draft_with_context,
        "mail.ensure_body": ensure_body,
        "social.prepare_post": prepare_social_post,
        "connectors.drive_search": drive_search,
    }
