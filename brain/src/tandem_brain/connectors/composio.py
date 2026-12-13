"""Read-only Gmail inbox projection. Each connected account owns a separate watermark."""

from uuid import uuid4

from tandem_brain.errors import CommandError
from tandem_brain.store import Store


class SensesComposioClient:
    def __init__(self, store: Store, senses):
        self.senses = senses
        self.user_id = store.settings_get().get("composioUserId")
        if not self.user_id:
            self.user_id = str(uuid4())
            store.settings_set({"composioUserId": self.user_id})

    async def inbox(self, account, page):
        return await self.senses.call("POST", "/composio/execute", {
            "slug": "GMAIL_FETCH_EMAILS", "user_id": self.user_id, "account": account,
            "arguments": {"page_token": page} if page else {},
        })


class Gmail:
    def __init__(self, store: Store, client):
        self.store = store
        self.client = client

    async def sync(self, account: str):
        cursor = f"gmail.latest.{account}"
        previous = self.store.settings_get().get(cursor)
        newest = page = None
        seen = set()
        threads = {}
        # Gmail lists newest first. Collect the latest message per thread before changing the Store.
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
            data = {
                "src": "gmail", "acct": account, "from": msg.get("sender") or "",
                "subj": msg.get("subject") or "(No subject)", "time": msg.get("messageTimestamp") or "",
                "snip": msg.get("snippet") or "", "body": msg.get("snippet") or "",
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

    def send(self, card):
        if card.get("approved") is not True:
            raise CommandError("not_approved", "Sending Gmail requires approval")
        raise CommandError("not_ready", "Gmail sending is disabled")


def gmail_commands(store, senses):
    async def sync(args):
        account = args.get("account")
        rows = store.read({"entity": "connection", "id": "gmail"})
        if not account or not rows or not any(
            x.get("on") and x.get("connectedAccountId") == account for x in rows[0]["accts"]
        ):
            raise CommandError("not_connected", "Choose an enabled Gmail account")
        gmail = Gmail(store, SensesComposioClient(store, senses))
        return {"changed": len(await gmail.sync(account))}

    return {"gmail.sync": sync}
