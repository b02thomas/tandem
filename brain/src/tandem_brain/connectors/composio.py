"""Composio BYOK Multi-Account Connectors (Phase 2 M14 · CONTRACTS §14):
Priority 1a: Outlook · Priority 1b: Gmail · Priority 2: Google/Outlook Calendar & Google Drive/OneDrive.
Every external write/send action requires an approved Approval-Card and a one-time grant token."""

from __future__ import annotations

from datetime import datetime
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

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.cards import CHECK_FIRST, DRAFT_PLACEHOLDERS, require_finished_reply
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

log = logging.getLogger(__name__)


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

    async def inbox(self, account: str, page: str | None) -> dict[str, Any]:
        args: dict[str, Any] = {"include_payload": True, "max_results": 12}
        if page:
            args["page_token"] = page
        return await self.execute("GMAIL_FETCH_EMAILS", account, args)

    async def outlook_inbox(self, account: str, page: str | None) -> dict[str, Any]:
        args: dict[str, Any] = {"page_token": page} if page else {"top": 15}
        return await self.execute("OUTLOOK_LIST_MESSAGES", account, args)

    async def calendar_events(self, toolkit: str, account: str, time_min: str | None = None) -> dict[str, Any]:
        if toolkit == "outlookcalendar":
            return await self.execute("OUTLOOK_LIST_EVENTS", account, {"filter": f"start/dateTime ge '{time_min}'"} if time_min else {})
        return await self.execute("GOOGLECALENDAR_EVENTS_LIST", account, {"timeMin": time_min} if time_min else {})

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
DEFAULT_MAIL_AUTO_PREPARE: dict[str, Any] = {
    "enabled": True,
    "minScore": 70,
    "requireProject": False,
    "includeFinance": False,
    "llmDraft": True,
}
_BG_DRAFT_TASKS: set[asyncio.Task[Any]] = set()
DRAFT_SECONDS = 180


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
    """The model's reply text, or "" and why there is none: no_model or no_answer."""
    try:
        text = str(await asyncio.wait_for(draft_fn(**mail), DRAFT_SECONDS) or "").strip()
        if text:
            return text, ""
        log.warning("mail draft: the model returned no text")
    except Exception as error:
        log.warning("mail draft failed", exc_info=True)
        if isinstance(error, CommandError) and error.code == "model_required":
            return "", "no_model"
    return "", "no_answer"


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


def _schedule_bg_draft(
    *,
    cards: Any,
    card_id: str,
    draft_fn: Any,
    sender: str,
    subj: str,
    body: str,
    project_name: str | None,
    project_context: str,
    style_notes: list[str],
    cites: list[str],
    base_why: str,
) -> None:
    """Draft a real reply in the background without blocking mail sync; updates the card in place."""
    async def _run() -> None:
        text, state = await _ask_for_draft(
            draft_fn,
            sender=sender,
            subject=subj,
            body=_clean_preview(body, 3500),
            project_name=project_name,
            project_context=project_context,
            style_notes=style_notes,
        )
        card = next((c for c in cards.list() if c["id"] == card_id), None)
        if card is None or card.get("status") not in ("open", "snoozed") or card.get("draft"):
            return  # decided, deleted or answered by the owner in the meantime
        if not text:
            cards.update(card_id, {"fields": {**(card.get("fields") or {}), "draft_state": state}})
            return
        why = f"{base_why} · " + (f"KI-Entwurf ({project_name})" if project_name else "KI-Entwurf")
        if cites:
            why += f" · Quellen: {', '.join(cites[:2])}"
        fields = {key: value for key, value in (card.get("fields") or {}).items() if key != "draft_state"}
        cards.update(card_id, {"draft": text, "why": why, "fields": fields})

    task = asyncio.get_running_loop().create_task(_run())
    _BG_DRAFT_TASKS.add(task)
    task.add_done_callback(_BG_DRAFT_TASKS.discard)


def _html_to_markdown(raw: str) -> str:
    """Convert HTML email bodies into clean readable Markdown (no <!DOCTYPE>, <style>, <head>, or layout tags)."""
    from html.parser import HTMLParser

    text = str(raw or "")
    if not re.search(r"<(?:!doctype|html|body|div|table|style|script|head|meta|p|br)\b", text, re.IGNORECASE):
        return text.strip()
    # Remove HTML comments including Outlook conditional comments (<!--[if !mso]>...<![endif]-->).
    text = re.sub(r"<!--[\s\S]*?-->", "", text)

    class _MDParser(HTMLParser):
        _SKIP = frozenset({"style", "script", "head", "title", "noscript", "svg"})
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
                self.parts.append("\n\n" + "#" * int(t[1]) + " ")
            elif t == "li":
                self.parts.append("\n- ")
            elif t in {"strong", "b"}:
                self.parts.append("**")
            elif t in {"em", "i"}:
                self.parts.append("*")
            elif t == "a":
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
                self.parts.append("**")
            elif t in {"em", "i"}:
                self.parts.append("*")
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
        return _clean_preview(text, limit=50_000)

    out = re.sub(r"\*\*\s*\*\*", "", out)
    out = re.sub(r"[ \t\u00a0]+", " ", out)
    out = "\n".join(line.strip() for line in out.splitlines())
    out = re.sub(r"\n{3,}", "\n\n", out).strip()
    return out


def _clean_preview(raw: str, limit: int = 220) -> str:
    """Turn HTML mail bodies into clean readable preview text without tags, styles, or comments."""
    text = str(raw or "")
    if re.search(r"<(html|body|div|table|style|script|!doctype|head|meta)\b", text, re.IGNORECASE):
        text = re.sub(r"<!--[\s\S]*?-->", " ", text)
        text = re.sub(r"<(style|script|head|title)[^>]*>[\s\S]*?</\1>", " ", text, flags=re.IGNORECASE)
        text = re.sub(r"<br\s*/?>|</p>|</div>|</tr>|</li>", "\n", text, flags=re.IGNORECASE)
        text = re.sub(r"<[^>]+>", " ", text)
        text = html_mod.unescape(text)
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:limit]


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
) -> None:
    """Create an idempotent Prepared card only for genuinely actionable emails (configurable Option B + C).

    - Respects `mailAutoPrepare` settings (`enabled`, `minScore`, `requireProject`, `includeFinance`, `llmDraft`).
    - Automated / noreply / newsletter / transactional mails -> NEVER create a reply card.
    - When `llmDraft` is enabled and `draft_fn` is provided, runs a background LLM draft grounded in project context.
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
    body = str(data.get("body") or data.get("snip") or "")
    reasons_raw = [str(r) for r in (triage.get("reasons") or [])]
    automated = _is_automated_or_promo(sender, body) or any("bulk/newsletter" in r.lower() for r in reasons_raw)
    if automated:
        return
    if is_finance:
        actionable = bool(cfg["includeFinance"])
    elif cfg["requireProject"] and not project_name:
        actionable = False
    else:
        actionable = score >= int(cfg["minScore"])
    if not actionable:
        return
    card_id = "mail_" + hashlib.sha256(rid.encode("utf-8")).hexdigest()[:16]
    if store.read({"entity": "card", "id": card_id}):
        return
    reasons = [str(r) for r in (triage.get("reasons") or [])[:3]]
    bucket = str(triage.get("bucket") or ("priority" if score >= 70 else "reply" if score >= 40 else "fyi"))
    why = f"Neue {src.capitalize()}-E-Mail ({bucket}, Score {score})" + (f": {', '.join(reasons)}" if reasons else "")
    project_context, cites = ("", [])
    if not is_finance and project_name:
        project_context, cites = _load_project_context_text(home, store, project_name)
    use_bg_llm = bool(not is_finance and cfg["llmDraft"] and draft_fn is not None)
    initial_draft = (
        ""
        if is_finance or use_bg_llm
        else f"Hallo,\n\nvielen Dank für die Nachricht zu „{data.get('subj') or ''}“. Ich melde mich kurzfristig dazu.\n\nViele Grüße"
    )
    fields: dict[str, Any] = (
        {"folder": "Finance", "thread": rid, "provider_message_id": provider_message_id}
        if is_finance
        else {
            "thread": rid,
            "provider_message_id": provider_message_id,
            **({"cites": cites} if cites else {}),
            **({"draft_state": "writing"} if use_bg_llm else {}),
        }
    )
    cards.prepare({
        "id": card_id,
        "kind": "file" if is_finance else "email",
        "app": src,
        "src": src,
        "acct": account,
        "agent": "main",
        "thread": rid,
        "provider_message_id": provider_message_id,
        "to": sender,
        "title": str(data.get("subj") or "(No subject)"),
        "why": why,
        "cta": "In Finance ablegen" if is_finance else "Antwort senden",
        "tool": "connectors.file_mail" if is_finance else "mail_reply",
        "draft": initial_draft,
        "fields": fields,
        "orig": {
            "from": sender,
            "meta": f"{src.capitalize()} · {data.get('time') or ''}",
            "text": _clean_preview(body, 1200),
        },
    })
    if use_bg_llm:
        _schedule_bg_draft(
            cards=cards,
            card_id=card_id,
            draft_fn=draft_fn,
            sender=sender,
            subj=str(data.get("subj") or "(No subject)"),
            body=body,
            project_name=project_name,
            project_context=project_context,
            style_notes=_load_style_notes(home),
            cites=cites,
            base_why=why,
        )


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


class Outlook:
    """Priority 1a: Multi-account Outlook mail sync (full body + thread context) and approved sending."""

    def __init__(self, store: Store, client: Any, *, cards: Any = None, home: Any = None, draft_fn: Any = None):
        self.store = store
        self.client = client
        self.cards = cards
        self.home = home
        self.draft_fn = draft_fn

    async def sync(self, account: str, *, max_pages: int = 3, page_token: str | None = None, backfill: bool = False) -> list[dict[str, Any]]:
        cursor = f"outlook.latest.{account}"
        backfill_key = f"outlook.backfill.{account}"
        previous = None if backfill else self.store.settings_get().get(cursor)
        newest = None
        page = page_token
        next_backfill: str | None = None
        seen: set[str] = set()
        threads: dict[str, dict[str, Any]] = {}
        pages = 0

        while pages < max_pages:
            pages += 1
            try:
                result = await self.client.outlook_inbox(account, page)
            except CommandError:
                if pages > 1 and threads:
                    break
                raise
            payload = result.get("response_data") if isinstance(result.get("response_data"), dict) else result
            messages = payload.get("messages") or payload.get("value") or []
            for msg in messages:
                mid = msg.get("id") or msg.get("messageId")
                conv = msg.get("conversationId") or mid
                if not mid or not conv:
                    raise CommandError("bad_mail", "Outlook returned an incomplete message")
                if previous and mid == previous:
                    break
                newest = newest or mid
                threads.setdefault(conv, msg)
            else:
                next_tok = payload.get("next_page_token") or payload.get("nextPageToken")
                if isinstance(next_tok, str) and next_tok and not next_tok.startswith(("http://", "https://")):
                    if next_tok in seen:
                        raise CommandError("bad_mail", "Outlook repeated a page token")
                    seen.add(next_tok)
                    next_backfill = next_tok
                    page = next_tok
                    continue
                next_backfill = None
            break

        changes = []
        project_docs = _load_project_docs(self.home, self.store)
        for conv_id, msg in reversed(threads.items()):
            rid = f"outlook:{account}:{conv_id}"
            mid = str(msg.get("id") or msg.get("messageId") or conv_id)
            sender_obj = msg.get("from", {}).get("emailAddress", {}) if isinstance(msg.get("from"), dict) else {}
            sender = sender_obj.get("address") or sender_obj.get("name") or str(msg.get("sender") or "")
            body_obj = msg.get("body")
            full_body = body_obj.get("content") if isinstance(body_obj, dict) else (msg.get("bodyPreview") or msg.get("snippet") or "")
            snippet = _clean_preview(msg.get("bodyPreview") or str(full_body), 220)
            data = {
                "src": "outlook",
                "acct": account,
                "from": sender,
                "subj": msg.get("subject") or "(No subject)",
                "time": msg.get("receivedDateTime") or msg.get("messageTimestamp") or "",
                "snip": snippet,
                "body": full_body or snippet,
                "unread": not bool(msg.get("isRead", True)),
            }
            rows = self.store.read({"entity": "thread", "id": rid})
            if rows and all(rows[0].get(k) == v for k, v in data.items()):
                continue
            triage = route_message(data, rules=self.store.read({"entity": "triage_rule"}), project_docs=project_docs)
            route = triage["route"]
            data.update(score=triage["score"], why=triage["reasons"], route=None if route == "inbox" else route)
            changes.append(self.store.apply({
                "entity": "thread", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
            if not rows:
                _prepare_mail_card(self.cards, self.store, rid=rid, provider_message_id=mid, src="outlook", account=account, data=data, triage=triage, home=self.home, draft_fn=self.draft_fn)
        updates: dict[str, Any] = {}
        if newest and not backfill:
            updates[cursor] = newest
        if backfill or next_backfill:
            updates[backfill_key] = next_backfill or ""
        for conv_id, msg in threads.items():
            mid = str(msg.get("id") or msg.get("messageId") or "").strip()
            if mid:
                updates[f"mailMsgId.outlook:{account}:{conv_id}"] = mid
        if updates:
            self.store.settings_set(updates)
        return changes

    async def send(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Sending Outlook mail")
        require_finished_reply(card.get("draft") or card.get("body"))
        slug = "OUTLOOK_REPLY_EMAIL" if card.get("thread") else "OUTLOOK_SEND_EMAIL"
        grant = await self.client.request_grant(slug, account, card_id)
        body = card.get("draft") or card.get("body") or ""
        if card.get("thread"):
            fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
            raw_mid = card.get("provider_message_id") or fields.get("provider_message_id") or str(card["thread"]).split(":")[-1]
            args = {"message_id": raw_mid, "comment": body}
        else:
            args = {"to": card.get("to") or "", "subject": card.get("title") or "", "body": body}
        return await self.client.execute(slug, account, args, grant=grant)


class Gmail:
    """Priority 1b: Multi-account Gmail inbox sync (full body when provided) and approved sending."""

    def __init__(self, store: Store, client: Any, *, cards: Any = None, home: Any = None, draft_fn: Any = None):
        self.store = store
        self.client = client
        self.cards = cards
        self.home = home
        self.draft_fn = draft_fn

    async def sync(self, account: str, *, max_pages: int = 3, page_token: str | None = None, backfill: bool = False) -> list[dict[str, Any]]:
        cursor = f"gmail.latest.{account}"
        backfill_key = f"gmail.backfill.{account}"
        previous = None if backfill else self.store.settings_get().get(cursor)
        newest = None
        page = page_token
        next_backfill: str | None = None
        seen: set[str] = set()
        threads: dict[str, dict[str, Any]] = {}
        pages = 0
        while pages < max_pages:
            pages += 1
            result = await self.client.inbox(account, page)
            for msg in result["messages"]:
                mid = msg.get("messageId") or msg.get("id")
                if not mid or not msg.get("threadId"):
                    raise CommandError("bad_mail", "Gmail returned an incomplete message")
                if previous and mid == previous:
                    break
                newest = newest or mid
                threads.setdefault(msg["threadId"], msg)
            else:
                next_tok = result.get("nextPageToken") or result.get("next_page_token")
                if isinstance(next_tok, str) and next_tok and not next_tok.startswith(("http://", "https://")):
                    if next_tok in seen:
                        raise CommandError("bad_mail", "Gmail repeated a page token")
                    seen.add(next_tok)
                    next_backfill = next_tok
                    page = next_tok
                    continue
                next_backfill = None
            break

        changes = []
        project_docs = _load_project_docs(self.home, self.store)
        for thread, msg in reversed(threads.items()):
            rid = f"gmail:{account}:{thread}"
            mid = str(msg.get("messageId") or msg.get("id") or thread)
            labels = msg.get("labelIds") or []
            full_body = msg.get("messageText") or msg.get("body") or msg.get("snippet") or ""
            data = {
                "src": "gmail", "acct": account, "from": msg.get("sender") or "",
                "subj": msg.get("subject") or "(No subject)", "time": msg.get("messageTimestamp") or "",
                "snip": _clean_preview(msg.get("snippet") or str(full_body), 220), "body": full_body,
                "unread": "UNREAD" in labels,
            }
            rows = self.store.read({"entity": "thread", "id": rid})
            if rows and all(rows[0].get(k) == v for k, v in data.items()):
                continue
            triage = route_message(data, rules=self.store.read({"entity": "triage_rule"}), project_docs=project_docs)
            route = triage["route"]
            data.update(score=triage["score"], why=triage["reasons"], route=None if route == "inbox" else route)
            changes.append(self.store.apply({
                "entity": "thread", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
            if not rows:
                _prepare_mail_card(self.cards, self.store, rid=rid, provider_message_id=mid, src="gmail", account=account, data=data, triage=triage, home=self.home, draft_fn=self.draft_fn)
        updates: dict[str, Any] = {}
        if newest and not backfill:
            updates[cursor] = newest
        if backfill or next_backfill:
            updates[backfill_key] = next_backfill or ""
        for thread_id, msg in threads.items():
            mid = str(msg.get("messageId") or msg.get("id") or "").strip()
            if mid:
                updates[f"mailMsgId.gmail:{account}:{thread_id}"] = mid
        if updates:
            self.store.settings_set(updates)
        return changes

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
        grant = await self.client.request_grant(slug, account, card_id)
        body = card.get("draft") or card.get("body") or ""
        if card.get("thread"):
            raw_thread = str(card["thread"]).split(":")[-1]
            args = {"thread_id": raw_thread, "message_body": body, **({"recipient_email": card["to"]} if card.get("to") else {})}
        else:
            args = {"recipient_email": card.get("to") or "", "subject": card.get("title") or "", "body": body}
        return await self.client.execute(slug, account, args, grant=grant)


class CalendarConnector:
    """Priority 2a: Google Calendar & Outlook Calendar sync + approval-gated event creation."""

    def __init__(self, store: Store, client: Any, toolkit: str = "googlecalendar"):
        self.store = store
        self.client = client
        self.toolkit = toolkit

    async def sync(self, account: str) -> list[dict[str, Any]]:
        result = await self.client.calendar_events(self.toolkit, account)
        items = result.get("items") or result.get("events") or result.get("value") or []
        changes = []
        for ev in items:
            eid = ev.get("id")
            if not eid:
                continue
            rid = f"{self.toolkit}:{account}:{eid}"
            start_raw = ev.get("start", {}).get("dateTime") if isinstance(ev.get("start"), dict) else str(ev.get("start") or "")
            end_raw = ev.get("end", {}).get("dateTime") if isinstance(ev.get("end"), dict) else str(ev.get("end") or "")
            day = 0
            start_h = 9.0
            dur_h = max(0.25, float(ev.get("duration_min") or 60.0) / 60.0)
            week = calendar_week(datetime.now().date())
            if start_raw:
                try:
                    dt = datetime.fromisoformat(start_raw.replace("Z", "+00:00"))
                    day = dt.weekday()
                    week = calendar_week(dt.date())
                    start_h = dt.hour + dt.minute / 60.0
                    if end_raw:
                        end_dt = datetime.fromisoformat(end_raw.replace("Z", "+00:00"))
                        delta_h = (end_dt - dt).total_seconds() / 3600.0
                        if 0.25 <= delta_h <= 16.0:
                            dur_h = round(delta_h, 2)
                except ValueError:
                    pass
            attendees = ev.get("attendees") or []
            meet_url = ev.get("onlineMeetingUrl") or (ev.get("onlineMeeting") or {}).get("joinUrl") if isinstance(ev.get("onlineMeeting"), dict) else ev.get("onlineMeetingUrl") or ev.get("hangoutLink")
            data = {
                "src": self.toolkit,
                "wk": week,
                "day": day,
                "start": start_h,
                "dur": dur_h,
                "title": ev.get("summary") or ev.get("subject") or "(Untitled event)",
                "cat": "work" if self.toolkit == "outlookcalendar" else "personal",
                "att": len(attendees) if isinstance(attendees, list) else int(attendees or 0),
                "hopTo": [ev["hangoutLink"]] if ev.get("hangoutLink") else [],
                "hopIn": {"kind": "video", "l": "Join meeting", "url": meet_url} if meet_url else None,
            }
            rows = self.store.read({"entity": "event", "id": rid})
            if rows and all(rows[0].get(k) == v for k, v in data.items()):
                continue
            changes.append(self.store.apply({
                "entity": "event", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
        return changes

    async def create_event(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, f"Creating {self.toolkit} event")
        f = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        title, zone = card.get("title") or f.get("title") or "", f.get("time_zone") or "UTC"
        if self.toolkit == "outlookcalendar":
            slug = "OUTLOOK_CALENDAR_CREATE_EVENT"
            args = {"subject": title, "start_datetime": f.get("start", ""), "end_datetime": f.get("end", ""), "time_zone": zone,
                    "location": f.get("location", ""), "body": f.get("description", ""), "attendees_info": f.get("attendees", [])}
        else:
            slug = "GOOGLECALENDAR_CREATE_EVENT"
            args = {"summary": title, "start_datetime": f.get("start", ""), "end_datetime": f.get("end", ""), "timezone": zone,
                    "location": f.get("location", ""), "description": f.get("description", ""), "attendees": f.get("attendees", [])}
        grant = await self.client.request_grant(slug, account, card_id)
        return await self.client.execute(slug, account, args, grant=grant)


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
            return await sync_mail({"toolkit": "gmail", "account": account})
        gmail = Gmail(store, SensesComposioClient(store, senses))
        return {"changed": len(await gmail.sync(account))}

    return {"gmail.sync": sync}


def file_mail(home, store, args):
    """Save an independent local copy into Archive/Finance or a project's sources/context/research folder."""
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
    row = rows[0]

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
        clean_body = _html_to_markdown(row.get("body") or row.get("snip") or "")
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
        _html_to_markdown(row.get("body") or row.get("snip") or ""),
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


class MailMonitor:
    """Poll only opted-in mailboxes. The connector owns cursors and idempotent upserts."""

    def __init__(self, store, sync):
        self.store, self.sync = store, sync
        self.lock = asyncio.Lock()

    async def poll(self, _payload=None):
        if self.lock.locked():
            return
        async with self.lock:
            for toolkit in ("gmail", "outlook"):
                rows = self.store.read({"entity": "connection", "id": toolkit})
                for item in rows[0].get("accts", []) if rows else []:
                    account = item.get("connectedAccountId")
                    if not account or not item.get("on") or item.get("lost"):
                        continue
                    key = f"mailWatch.{toolkit}.{account}"
                    settings = self.store.settings_get()
                    if settings.get(key) is not True:
                        continue
                    status = dict(settings.get(key + ".status") or {})
                    try:
                        async with asyncio.timeout(90):
                            result = await self.sync({"account": account, "toolkit": toolkit})
                        status = {"changed": result["changed"], "success": datetime.now().astimezone().isoformat(timespec="seconds")}
                    except Exception as exc:
                        status["error"] = exc.code if isinstance(exc, CommandError) else "sync_failed"
                        status["failures"] = status.get("failures", 0) + 1
                    self.store.settings_set({key + ".status": status}, by="agent")


def connector_commands(store: Store, senses: Any, *, cards: Any = None, home: Any = None, draft_fn: Any = None) -> dict[str, Any]:
    client = SensesComposioClient(store, senses)
    mail_locks: dict[tuple[str, str], asyncio.Lock] = {}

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
                return {"changed": len(await connector(store, client, cards=cards, home=home, draft_fn=draft_fn).sync(account))}
        if toolkit in {"googlecalendar", "outlookcalendar"}:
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
        store.apply({"entity": "thread", "op": "delete", "id": tid}, by="you")
        for c in store.read({"entity": "card"}):
            if c.get("thread") == tid and c.get("status") == "open":
                store.apply({"entity": "card", "op": "update", "id": c["id"], "data": {"status": "dismissed"}}, by="you")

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
                store.apply({"entity": "thread", "op": "delete", "id": tid}, by="you")
            for c in store.read({"entity": "card"}):
                if c.get("thread") in deleted_tids and c.get("status") == "open":
                    store.apply({"entity": "card", "op": "update", "id": c["id"], "data": {"status": "dismissed"}}, by="you")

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
        card_id = "mail_" + hashlib.sha256(tid.encode("utf-8")).hexdigest()[:16]
        why_parts = [f"Kontext-Entwurf für „{subj}“"]
        if cites:
            why_parts.append(f"Quellen: {', '.join(cites[:2])}")
        if style_notes:
            why_parts.append("Stil-Notizen aktiv")
        if prior_count:
            why_parts.append(f"{prior_count} frühere Mail(s) von {sender_domain}")
        draft_body, draft_state = "", ""
        if draft_fn is not None:
            draft_body, draft_state = await _ask_for_draft(
                draft_fn,
                sender=sender,
                subject=subj,
                body=_clean_preview(body, 3500),
                project_name=project_name,
                project_context=project_context,
                style_notes=style_notes,
            )
        ai_drafted = bool(draft_body)
        if ai_drafted:
            why_parts.append(f"KI-Entwurf ({project_name})" if project_name else "KI-Entwurf")
        if not draft_body:
            draft_body = (
                f"Hallo,\n\n"
                f"danke für Ihre Nachricht zu „{subj}“."
                + (f" Ich habe die Unterlagen aus {', '.join(cites[:2])} dazu geprüft." if cites else "")
                + f"\n\n{CHECK_FIRST}\n\nViele Grüße"
            )
        provider_mid = str(store.settings_get().get(f"mailMsgId.{tid}") or "")
        fields = {"thread": tid, "provider_message_id": provider_mid, "cites": cites, "styleNotes": style_notes, **({"draft_state": draft_state} if draft_state else {})}
        if cards is not None:
            mine = [c for c in cards.list() if c.get("thread") == tid and str(c.get("id")).startswith(card_id)]
            existing = next((c for c in mine if c.get("status") != "done"), None)
            if existing:
                card_id = existing["id"]
            elif mine:  # the earlier reply was sent, and its card stays in the archive
                card_id = f"{card_id}_{len(mine) + 1}"
            if not existing:
                cards.prepare({
                    "id": card_id,
                    "kind": "email",
                    "app": str(row.get("src") or "gmail"),
                    "src": str(row.get("src") or "gmail"),
                    "acct": str(row.get("acct") or ""),
                    "agent": "main",
                    "thread": tid,
                    "provider_message_id": provider_mid,
                    "to": sender,
                    "title": subj,
                    "why": " · ".join(why_parts),
                    "cta": "Antwort senden",
                    "tool": "mail_reply",
                    "draft": draft_body,
                    "fields": fields,
                    "orig": {
                        "from": sender,
                        "meta": f"{str(row.get('src') or '').capitalize()} · {row.get('time') or ''}",
                        "text": _clean_preview(body, 1200),
                    },
                })
            elif existing.get("status") != "pending" and (ai_drafted or existing.get("status") != "open"):
                kept = {key: value for key, value in (existing.get("fields") or {}).items() if key != "draft_state"}
                cards.update(card_id, {"status": "open", "snooze_until": None, "draft": draft_body, "why": " · ".join(why_parts), "fields": {**kept, **fields}})
        return {"ok": True, "cardId": card_id, "threadId": tid, "cites": cites, "styleNotes": style_notes, "priorCount": prior_count, "aiDrafted": ai_drafted}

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

    async def file_and_move_mail(args: dict[str, Any]) -> dict[str, Any]:
        """Save a local copy (project/Finance/Archive), move the email into a matching folder out of Inbox, and remove it from local Inbox."""
        tid = str(args.get("id") or "").strip()
        rows = store.read({"entity": "thread", "id": tid})
        row = rows[0] if rows else None
        saved = file_mail(home, store, args)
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
            raw_mid, already_gone = await _resolve_message_id(tid, src, account)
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
                return {**saved, "moved": False, "removedFromInbox": False, "folderName": folder_name, "moveError": str(exc)}

        _delete_thread_local(tid)
        return {**saved, "moved": True, "removedFromInbox": True, "folderName": folder_name, "alreadyMoved": already_moved}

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
        "mail.cleanup_propose": cleanup_propose,
        "mail.draft_with_context": draft_with_context,
        "social.prepare_post": prepare_social_post,
        "connectors.drive_search": drive_search,
    }
