"""Composio BYOK Multi-Account Connectors (Phase 2 M14 · CONTRACTS §14):
Priority 1a: Outlook · Priority 1b: Gmail · Priority 2: Google/Outlook Calendar & Google Drive/OneDrive.
Every external write/send action requires an approved Approval-Card and a one-time grant token."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import uuid4

from tandem_brain.calc.calendar import calendar_week
from tandem_brain.errors import CommandError
from tandem_brain.store import Store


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
        return await self.execute("GMAIL_FETCH_EMAILS", account, {"page_token": page} if page else {})

    async def outlook_inbox(self, account: str, page: str | None) -> dict[str, Any]:
        args = {"page_token": page} if page else {"top": 50}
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


class Outlook:
    """Priority 1a: Multi-account Outlook mail sync (full body + thread context) and approved sending."""

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def sync(self, account: str) -> list[dict[str, Any]]:
        cursor = f"outlook.latest.{account}"
        previous = self.store.settings_get().get(cursor)
        newest = page = None
        seen: set[str] = set()
        threads: dict[str, dict[str, Any]] = {}

        while True:
            result = await self.client.outlook_inbox(account, page)
            messages = result.get("messages") or result.get("value") or []
            for msg in messages:
                mid = msg.get("id") or msg.get("messageId")
                conv = msg.get("conversationId") or mid
                if not mid or not conv:
                    raise CommandError("bad_mail", "Outlook returned an incomplete message")
                if mid == previous:
                    break
                newest = newest or mid
                threads.setdefault(conv, msg)
            else:
                page = result.get("nextPageToken") or result.get("@odata.nextLink")
                if page:
                    if page in seen:
                        raise CommandError("bad_mail", "Outlook repeated a page token")
                    seen.add(page)
                    continue
            break

        changes = []
        for conv_id, msg in reversed(threads.items()):
            rid = f"outlook:{account}:{conv_id}"
            sender_obj = msg.get("from", {}).get("emailAddress", {}) if isinstance(msg.get("from"), dict) else {}
            sender = sender_obj.get("address") or sender_obj.get("name") or str(msg.get("sender") or "")
            body_obj = msg.get("body")
            full_body = body_obj.get("content") if isinstance(body_obj, dict) else (msg.get("bodyPreview") or msg.get("snippet") or "")
            snippet = msg.get("bodyPreview") or str(full_body)[:220]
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
            if rows:
                if all(rows[0].get(k) == v for k, v in data.items()):
                    continue
            else:
                data.update(score=0, why=[])
            changes.append(self.store.apply({
                "entity": "thread", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
        if newest:
            self.store.settings_set({cursor: newest})
        return changes

    async def send(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Sending Outlook mail")
        slug = "OUTLOOK_REPLY_EMAIL" if card.get("thread") else "OUTLOOK_SEND_EMAIL"
        grant = await self.client.request_grant(slug, account, card_id)
        body = card.get("draft") or card.get("body") or ""
        if card.get("thread"):
            args = {"message_id": card["thread"], "comment": body}
        else:
            args = {"to": card.get("to") or "", "subject": card.get("title") or "", "body": body}
        return await self.client.execute(slug, account, args, grant=grant)


class Gmail:
    """Priority 1b: Multi-account Gmail inbox sync (full body when provided) and approved sending."""

    def __init__(self, store: Store, client: Any):
        self.store = store
        self.client = client

    async def sync(self, account: str) -> list[dict[str, Any]]:
        cursor = f"gmail.latest.{account}"
        previous = self.store.settings_get().get(cursor)
        newest = page = None
        seen: set[str] = set()
        threads: dict[str, dict[str, Any]] = {}
        while True:
            result = await self.client.inbox(account, page)
            for msg in result["messages"]:
                mid = msg.get("messageId") or msg.get("id")
                if not mid or not msg.get("threadId"):
                    raise CommandError("bad_mail", "Gmail returned an incomplete message")
                if mid == previous:
                    break
                newest = newest or mid
                threads.setdefault(msg["threadId"], msg)
            else:
                page = result.get("nextPageToken")
                if page:
                    if page in seen:
                        raise CommandError("bad_mail", "Gmail repeated a page token")
                    seen.add(page)
                    continue
            break

        changes = []
        for thread, msg in reversed(threads.items()):
            rid = f"gmail:{account}:{thread}"
            labels = msg.get("labelIds") or []
            full_body = msg.get("messageText") or msg.get("body") or msg.get("snippet") or ""
            data = {
                "src": "gmail", "acct": account, "from": msg.get("sender") or "",
                "subj": msg.get("subject") or "(No subject)", "time": msg.get("messageTimestamp") or "",
                "snip": msg.get("snippet") or str(full_body)[:220], "body": full_body,
                "unread": "UNREAD" in labels,
            }
            rows = self.store.read({"entity": "thread", "id": rid})
            if rows:
                if all(rows[0].get(k) == v for k, v in data.items()):
                    continue
            else:
                data.update(score=0, why=[])
            changes.append(self.store.apply({
                "entity": "thread", "op": "update" if rows else "insert", "id": rid, "data": data,
            }, by="agent"))
        if newest:
            self.store.settings_set({cursor: newest})
        return changes

    def send(self, card: dict[str, Any]) -> Any:
        if card.get("approved") is not True:
            raise CommandError("not_approved", "Sending Gmail requires approval")
        if not hasattr(self.client, "request_grant") or not hasattr(self.client, "execute"):
            raise CommandError("not_ready", "Gmail sending is disabled")
        return self._send_approved(card)

    async def _send_approved(self, card: dict[str, Any]) -> dict[str, Any]:
        account, card_id = _require_approval(card, "Sending Gmail")
        slug = "GMAIL_REPLY_TO_THREAD" if card.get("thread") else "GMAIL_SEND_EMAIL"
        grant = await self.client.request_grant(slug, account, card_id)
        body = card.get("draft") or card.get("body") or ""
        if card.get("thread"):
            args = {"thread_id": card["thread"], "message_body": body, **({"recipient_email": card["to"]} if card.get("to") else {})}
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
            day = 0
            start_h = 9.0
            week = calendar_week(datetime.now().date())
            if start_raw:
                try:
                    dt = datetime.fromisoformat(start_raw.replace("Z", "+00:00"))
                    day = dt.weekday()
                    week = calendar_week(dt.date())
                    start_h = dt.hour + dt.minute / 60.0
                except ValueError:
                    pass
            attendees = ev.get("attendees") or []
            data = {
                "src": self.toolkit,
                "wk": week,
                "day": day,
                "start": start_h,
                "dur": float(ev.get("duration_min") or 60.0),
                "title": ev.get("summary") or ev.get("subject") or "(Untitled event)",
                "cat": "work" if self.toolkit == "outlookcalendar" else "personal",
                "att": len(attendees) if isinstance(attendees, list) else int(attendees or 0),
                "hopTo": [ev["hangoutLink"]] if ev.get("hangoutLink") else [],
                "hopIn": {"value": ev["onlineMeetingUrl"]} if ev.get("onlineMeetingUrl") else None,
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


def gmail_commands(store: Store, senses: Any) -> dict[str, Any]:
    async def sync(args: dict[str, Any]) -> dict[str, Any]:
        account = args.get("account")
        rows = store.read({"entity": "connection", "id": "gmail"})
        if not account or not rows or not any(
            x.get("on") and x.get("connectedAccountId") == account for x in rows[0]["accts"]
        ):
            raise CommandError("not_connected", "Choose an enabled Gmail account")
        gmail = Gmail(store, SensesComposioClient(store, senses))
        return {"changed": len(await gmail.sync(account))}

    return {"gmail.sync": sync}


def connector_commands(store: Store, senses: Any) -> dict[str, Any]:
    client = SensesComposioClient(store, senses)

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
        if toolkit == "outlook":
            return {"changed": len(await Outlook(store, client).sync(account))}
        if toolkit == "gmail":
            return {"changed": len(await Gmail(store, client).sync(account))}
        if toolkit in {"googlecalendar", "outlookcalendar"}:
            return {"changed": len(await CalendarConnector(store, client, toolkit).sync(account))}
        raise CommandError("bad_args", f"Unsupported sync toolkit {toolkit}")

    async def drive_search(args: dict[str, Any]) -> dict[str, Any]:
        toolkit = str(args.get("toolkit") or "googledrive").strip().lower()
        account = str(args.get("account") or "").strip()
        query = str(args.get("query") or "").strip()
        files = await DriveConnector(client, toolkit).search(account, query)
        return {"files": files}

    return {
        **gmail_commands(store, senses),
        "connectors.link": link,
        "connectors.status": status,
        "connectors.accounts": accounts,
        "connectors.disconnect": disconnect,
        "connectors.sync": sync,
        "connectors.drive_search": drive_search,
    }
