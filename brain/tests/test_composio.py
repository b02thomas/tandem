import pytest

from tandem_brain.connectors.composio import Gmail, SensesComposioClient
from tandem_brain.errors import CommandError
from tandem_brain.store import Store


@pytest.fixture
def store(tmp_path):
    db = Store(tmp_path / "test.db")
    yield db
    db.close()


class FakeComposioClient:
    def __init__(self):
        self.calls = []
        self.pages = {
            None: {"messages": [{"messageId": "m2", "threadId": "a", "subject": "New", "sender": "Pat",
                                 "snippet": "Agenda", "labelIds": ["UNREAD"]}], "nextPageToken": "next"},
            "next": {"messages": [{"messageId": "m1", "threadId": "a", "subject": "Old"},
                                  {"messageId": "m0", "threadId": "b", "subject": "Lunch"}]},
        }

    async def inbox(self, account, page):
        self.calls.append((account, page))
        return self.pages[page]


async def test_two_accounts_paging_replay_and_new_reply(store):
    client = FakeComposioClient()
    gmail = Gmail(store, client)
    assert len(await gmail.sync("ca_work")) == 2
    assert client.calls == [("ca_work", None), ("ca_work", "next")]
    before = store.db.total_changes
    assert await Gmail(store, client).sync("ca_work") == []
    assert store.db.total_changes == before
    assert len(client.calls) == 3
    assert len(await gmail.sync("ca_home")) == 2
    assert len(store.read({"entity": "thread"})) == 4
    client.pages[None]["messages"].insert(0, {"messageId": "m3", "threadId": "a", "subject": "Reply"})
    assert len(await gmail.sync("ca_work")) == 1
    rows = store.read({"entity": "thread"})
    assert sorted((t["acct"], t["subj"]) for t in rows if t["subj"] != "Lunch") == [
        ("ca_home", "New"), ("ca_work", "Reply")]
    with pytest.raises(CommandError, match="approval"):
        gmail.send({"id": "test"})


async def test_incomplete_page_does_not_skip_mail(store):
    client = FakeComposioClient()
    client.pages["next"] = {"messages": [], "nextPageToken": "next"}
    with pytest.raises(CommandError):
        await Gmail(store, client).sync("ca_work")
    assert not store.settings_get()
    assert not store.read({"entity": "thread"})


async def test_senses_uses_install_id_and_exact_account(store):
    class Senses:
        async def call(self, method, path, body):
            assert (method, path) == ("POST", "/composio/execute")
            assert body["account"] == "ca_work" and body["slug"] == "GMAIL_FETCH_EMAILS"
            assert body["user_id"] == store.settings_get()["composioUserId"]
            return {"messages": []}

    await Gmail(store, SensesComposioClient(store, Senses())).sync("ca_work")


async def test_sync_requires_enabled_account_and_send_stays_disabled(store):
    from tandem_brain.connectors.composio import gmail_commands

    sync = gmail_commands(store, None)["gmail.sync"]
    store.apply({"entity": "connection", "op": "insert", "data": {
        "id": "gmail", "access": "read", "accts": [{"on": False, "connectedAccountId": "ca_work"}],
    }})
    for account in ["ca_work", "ca_unknown"]:
        with pytest.raises(CommandError, match="enabled Gmail account"):
            await sync({"account": account})
    with pytest.raises(CommandError, match="disabled"):
        Gmail(store, FakeComposioClient()).send({"approved": True})
