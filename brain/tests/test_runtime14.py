from datetime import datetime, timezone


import pytest
from tandem_brain.main import _agent_model
from tandem_brain.connectors.composio import MailMonitor
from tandem_brain.errors import CommandError
from tandem_brain.store import Store


def test_deep_agent_serializes_memory_tools_without_changing_internal_names():
    from langchain_core.utils.function_calling import convert_to_openai_tool

    from tandem_brain.harness.adapters.deepagents import _provider_tools
    from tandem_brain.memory import create_tools

    original = create_tools(None)
    adapted, names = _provider_tools(original)
    assert [entry.__name__ for entry in original] == ["memory.note", "memory.recall"]
    assert names == {"memory.note": "memory_note", "memory.recall": "memory_recall"}
    assert [convert_to_openai_tool(entry)["function"]["name"] for entry in adapted] == [
        "memory_note", "memory_recall",
    ]


@pytest.mark.parametrize("toolkit, connector", [("gmail", "Gmail"), ("outlook", "Outlook")])
async def test_manual_and_scheduled_mail_sync_are_serialized(tmp_path, monkeypatch, toolkit, connector):
    import asyncio

    from tandem_brain.connectors import composio

    entered, release = asyncio.Event(), asyncio.Event()
    calls = []

    async def fake_sync(self, account):
        calls.append(account)
        if len(calls) == 1:
            entered.set()
            await release.wait()
        return []

    monkeypatch.setattr(getattr(composio, connector), "sync", fake_sync)
    store = Store(tmp_path / "test.db")
    try:
        commands = composio.connector_commands(store, None)
        store.apply({"entity": "connection", "op": "insert", "data": {
            "id": toolkit, "accts": [{"connectedAccountId": "same", "on": True, "n": "Fixture"}],
            "access": "read",
        }}, by="you")
        sync = commands["connectors.sync"]
        manual_sync = commands.get("gmail.sync") if toolkit == "gmail" else sync
        args = {"toolkit": toolkit, "account": "same"}
        async with asyncio.TaskGroup() as group:
            group.create_task(sync(args))
            await entered.wait()
            group.create_task(manual_sync(args))
            try:
                await asyncio.sleep(0)
                assert calls == ["same"]
            finally:
                release.set()
        assert calls == ["same", "same"]
    finally:
        store.close()


@pytest.mark.parametrize("cli", ["codex", "claude-code", "gemini-cli"])
def test_cli_default_ignores_overlay_model(tmp_path, cli):
    (tmp_path / "Data").mkdir()
    (tmp_path / "Data/settings.json").write_text('{"provider":"other","model":"unavailable"}')
    (tmp_path / "Harnesses" / cli).mkdir(parents=True)
    assert _agent_model({"id": "main"}, {"chat": cli}, tmp_path) == {"harness": cli, "model": None}


async def test_monitor_only_polls_enabled_accounts_and_isolates_failures(tmp_path):
    store = Store(tmp_path / "test.db")
    try:
        accounts = [{"connectedAccountId": x, "on": True, "n": x} for x in ("first", "second", "off")]
        store.apply({"entity": "connection", "op": "insert", "data": {
            "id": "gmail", "accts": accounts, "access": "read"}}, by="you")
        seen = []

        async def sync(args):
            seen.append(args["account"])
            if args["account"] == "first":
                raise CommandError("revoked", "private detail")
            return {"changed": 0}

        monitor = MailMonitor(store, sync)
        await monitor.poll()
        assert not seen
        store.settings_set({"mailWatch.gmail.first": True, "mailWatch.gmail.second": True})
        await monitor.poll()
        assert seen == ["first", "second"]
        settings = store.settings_get()
        assert settings["mailWatch.gmail.first.status"] == {"error": "revoked", "failures": 1}
        assert settings["mailWatch.gmail.second.status"]["changed"] == 0
    finally:
        store.close()


def test_local_filing_is_idempotent_and_does_not_change_provider_state(tmp_path):
    from pathlib import Path
    from tandem_brain.connectors.composio import file_mail

    store = Store(tmp_path / "test.db")
    try:
        row = dict(id="g1", src="gmail", unread=True, subj="../../invoice", time="now",
                   body="Receipt", snip="Receipt", score=0, why=[], **{"from": "a"})
        store.apply({"entity": "thread", "op": "insert", "data": row}, by="agent")
        args = {"id": "g1", "folder": "Finance"}
        first = Path(file_mail(tmp_path, store, args)["path"])
        assert first.parent == tmp_path.resolve() / "Data/Mail/Finance"
        assert "Receipt" in first.read_text()
        assert file_mail(tmp_path, store, args)["path"] == str(first)
        assert store.read({"entity": "thread"})[0]["unread"]
        with pytest.raises(CommandError):
            file_mail(tmp_path, store, {**args, "folder": "../outside"})
    finally:
        store.close()


def test_new_cli_agent_does_not_require_a_deep_agent_default(tmp_path):
    # A fresh workspace has no overlay provider or model yet.
    agent = {"id": "review", "harness": "codex"}
    assert _agent_model(agent, {"chat": "deepagents"}, tmp_path) is None


def test_file_mail_to_project_folder_creates_markdown_and_project_file(tmp_path):
    from pathlib import Path
    from tandem_brain.connectors.composio import file_mail

    store = Store(tmp_path / "test.db")
    try:
        projects_root = tmp_path / "Projekte"
        (projects_root / "Finanzen" / "_raw").mkdir(parents=True)
        store.settings_set({"secondBrain": {"root": str(projects_root), "projects": str(projects_root)}})
        store.apply({"entity": "project", "op": "insert", "data": {
            "id": "finanzen", "name": "Finanzen", "mono": "FI", "kw": ["Finanzen"], "agent": None,
        }}, by="agent")
        store.apply({"entity": "thread", "op": "insert", "data": dict(
            id="g2", src="gmail", acct="ca_1", unread=True, subj="Invoice Q4", time="2026-12-19T09:00:00Z",
            body="Amount due: 120 EUR", snip="Amount due", score=50, why=[], **{"from": "billing@example.com"},
        )}, by="agent")

        res = file_mail(tmp_path, store, {"id": "g2", "project": "finanzen", "subfolder": "sources"})
        saved = Path(res["path"])
        assert saved.exists()
        assert saved.parent == projects_root.resolve() / "Finanzen" / "_raw"
        assert res["file"].startswith("_raw/")
        assert "Invoice Q4" in saved.read_text(encoding="utf-8")
        assert "Amount due: 120 EUR" in saved.read_text(encoding="utf-8")
        assert store.read({"entity": "project_file", "id": f"finanzen:{res['file']}"})
        with pytest.raises(CommandError):
            file_mail(tmp_path, store, {"id": "g2", "project": "finanzen", "subfolder": "../escape"})
    finally:
        store.close()


@pytest.mark.asyncio
async def test_file_mail_command_moves_out_of_inbox_and_removes_local_thread(tmp_path):
    from tandem_brain.connectors.composio import connector_commands

    class FakeSenses:
        def __init__(self):
            self.calls = []

        async def call(self, method, path, body):
            self.calls.append((method, path, body))
            if path == "/composio/grant":
                return {"grant": "g_tok"}
            slug = body.get("slug")
            if slug == "GMAIL_LIST_LABELS":
                return {"labels": [{"id": "INBOX", "name": "INBOX"}]}
            if slug == "GMAIL_CREATE_LABEL":
                return {"id": "lbl_fin", "name": body["arguments"]["label_name"]}
            if slug == "OUTLOOK_LIST_MAIL_FOLDERS":
                return {"value": [{"id": "fld_fin", "displayName": "Finanzen"}]}
            return {"ok": True}

    store = Store(tmp_path / "test.db")
    try:
        projects_root = tmp_path / "Projekte"
        (projects_root / "Steve" / "sources").mkdir(parents=True)
        store.settings_set({
            "secondBrain": {"root": str(projects_root), "projects": str(projects_root)},
            "mailMsgId.gmail:ca_g:t1": "m_g1",
            "mailMsgId.outlook:ca_o:t2": "m_o2",
        })
        store.apply({"entity": "project", "op": "insert", "data": {
            "id": "steve", "name": "Steve", "mono": "ST", "kw": ["Steve"], "agent": None,
        }}, by="agent")
        store.apply({"entity": "thread", "op": "insert", "data": dict(
            id="gmail:ca_g:t1", src="gmail", acct="ca_g", unread=True, subj="Steve Spec", time="2026-12-21T09:00:00Z",
            body="Spec body", snip="Spec body", score=50, why=[], **{"from": "a@example.com"},
        )}, by="agent")
        store.apply({"entity": "card", "op": "insert", "data": dict(
            id="c_g1", kind="email", src="gmail", status="open", thread="gmail:ca_g:t1", title="Steve Spec", why="x",
            goal="Reply", cta="Send", tool="mail_reply", file="",
        )}, by="agent")
        store.apply({"entity": "thread", "op": "insert", "data": dict(
            id="outlook:ca_o:t2", src="outlook", acct="ca_o", unread=True, subj="Rechnung 123", time="2026-12-21T10:00:00Z",
            body="Amount 50 EUR", snip="Amount 50 EUR", score=60, why=[], **{"from": "bill@example.com"},
        )}, by="agent")
        store.apply({"entity": "card", "op": "insert", "data": dict(
            id="c_o2", kind="file", src="outlook", status="open", thread="outlook:ca_o:t2", title="Rechnung 123", why="x",
            goal="Finance", cta="Save", tool="connectors.file_mail", file="",
        )}, by="agent")

        senses = FakeSenses()
        cmds = connector_commands(store, senses, home=tmp_path)

        # 1) Save Gmail thread to project -> creates label "Steve", removes INBOX, deletes thread + dismisses card
        res_g = await cmds["connectors.file_mail"]({"id": "gmail:ca_g:t1", "project": "steve", "subfolder": "sources"})
        assert res_g["moved"] is True
        assert res_g["removedFromInbox"] is True
        assert res_g["folderName"] == "Steve"
        assert not store.read({"entity": "thread", "id": "gmail:ca_g:t1"})
        assert store.read({"entity": "card", "id": "c_g1"})[0]["status"] == "dismissed"
        gmail_mod = [b for _, p, b in senses.calls if p == "/composio/execute" and b.get("slug") == "GMAIL_BATCH_MODIFY_MESSAGES"]
        assert gmail_mod and gmail_mod[0]["arguments"] == {
            "messageIds": ["m_g1"], "addLabelIds": ["lbl_fin"], "removeLabelIds": ["INBOX"],
        }

        # 2) Save Outlook thread to Finance -> reuses existing "Finanzen" folder, moves message, deletes thread + dismisses card
        res_o = await cmds["connectors.file_mail"]({"id": "outlook:ca_o:t2", "folder": "Finance"})
        assert res_o["moved"] is True
        assert res_o["removedFromInbox"] is True
        assert not store.read({"entity": "thread", "id": "outlook:ca_o:t2"})
        assert store.read({"entity": "card", "id": "c_o2"})[0]["status"] == "dismissed"
        outlook_move = [b for _, p, b in senses.calls if p == "/composio/execute" and b.get("slug") == "OUTLOOK_MOVE_MESSAGE"]
        assert outlook_move and outlook_move[0]["arguments"] == {
            "message_id": "m_o2", "destination_id": "fld_fin",
        }
    finally:
        store.close()


@pytest.mark.asyncio
async def test_auto_prepare_gate_and_background_project_llm_draft(tmp_path):
    import asyncio
    from tandem_brain.cards import Cards
    from tandem_brain.connectors.composio import _prepare_mail_card

    store = Store(tmp_path / "test.db")
    try:
        projects_root = tmp_path / "Projekte"
        steve_ctx = projects_root / "Steve" / "context"
        steve_ctx.mkdir(parents=True)
        (projects_root / "Steve" / "AGENTS.md").write_text("Antworte kurz und per Du.", encoding="utf-8")
        (steve_ctx / "status.md").write_text("Launch ist am Freitag.", encoding="utf-8")
        store.settings_set({"secondBrain": {"root": str(projects_root), "projects": str(projects_root)}})
        cards = Cards(tmp_path, store)

        captured = {}

        async def fake_draft(**kwargs):
            captured.update(kwargs)
            await asyncio.sleep(0.01)
            return "Hey Max, der Launch steht wie geplant am Freitag!"

        # 1) Low score (< 70 default) -> no card created
        _prepare_mail_card(
            cards, store, rid="gmail:ca_1:low", provider_message_id="m_low",
            src="gmail", account="ca_1",
            data={"from": "max@example.com", "subj": "Kurzfrage", "body": "Hast du kurz Zeit?", "time": "2026-12-21T10:00:00Z"},
            triage={"score": 45, "bucket": "reply", "route": "inbox", "reasons": ["Contains direct question (+15)"]},
            home=tmp_path, draft_fn=fake_draft,
        )
        assert not store.read({"entity": "card"})

        # 2) Automated / transactional mail -> no card even with high score
        _prepare_mail_card(
            cards, store, rid="gmail:ca_1:auto", provider_message_id="m_auto",
            src="gmail", account="ca_1",
            data={"from": "billing@example.com", "subj": "Rechnung 99", "body": "Vielen Dank für Ihre Zahlung.", "time": "2026-12-21T10:00:00Z"},
            triage={"score": 85, "bucket": "priority", "route": "finance", "reasons": ["Finance"]},
            home=tmp_path, draft_fn=fake_draft,
        )
        assert not store.read({"entity": "card"})

        # 3) Real human priority email matched to project -> creates card & runs background LLM draft
        now = datetime.now(timezone.utc).isoformat()
        store.apply({"entity": "thread", "op": "insert", "data": {
            "id": "gmail:ca_1:proj", "src": "gmail", "acct": "ca_1", "unread": True, "time": now,
            "from": "max@partner.de", "subj": "Wann ist der Steve Launch?", "snip": "", "body": "", "score": 78, "why": []}}, by="agent")
        _prepare_mail_card(
            cards, store, rid="gmail:ca_1:proj", provider_message_id="m_proj",
            src="gmail", account="ca_1",
            data={"from": "max@partner.de", "subj": "Wann ist der Steve Launch?", "body": "Hallo, wann genau starten wir?", "time": now, "unread": True},
            triage={"score": 78, "bucket": "priority", "route": "project:Steve", "reasons": ["Matches project 'Steve' (+28)"]},
            home=tmp_path, draft_fn=fake_draft,
        )
        await asyncio.sleep(0.05)
        all_cards = store.read({"entity": "card"})
        assert len(all_cards) == 1
        c = all_cards[0]
        assert c["draft"] == "Hey Max, der Launch steht wie geplant am Freitag!"
        assert "KI-Entwurf (Steve)" in c["why"]
        assert captured["project_name"] == "Steve"
        assert "Launch ist am Freitag." in captured["project_context"]

        # 4) Custom config: requireProject=True blocks high-score non-project mail
        store.settings_set({"mailAutoPrepare": {"enabled": True, "minScore": 50, "requireProject": True, "includeFinance": False, "llmDraft": True}})
        _prepare_mail_card(
            cards, store, rid="gmail:ca_1:noproj", provider_message_id="m_np",
            src="gmail", account="ca_1",
            data={"from": "someone@example.com", "subj": "Dringend", "body": "Bitte melde dich heute.", "time": now, "unread": True},
            triage={"score": 82, "bucket": "priority", "route": "inbox", "reasons": ["Urgent"]},
            home=tmp_path, draft_fn=fake_draft,
        )
        assert len(store.read({"entity": "card"})) == 1
    finally:
        store.close()


def test_html_email_is_saved_as_clean_markdown(tmp_path):
    from pathlib import Path
    from tandem_brain.connectors.composio import file_mail

    store = Store(tmp_path / "test.db")
    try:
        projects_root = tmp_path / "Projekte"
        (projects_root / "Finanzen" / "sources").mkdir(parents=True)
        store.settings_set({"secondBrain": {"root": str(projects_root), "projects": str(projects_root)}})
        store.apply({"entity": "project", "op": "insert", "data": {
            "id": "finanzen", "name": "Finanzen", "mono": "FI", "kw": ["Finanzen"], "agent": None,
        }}, by="agent")
        html_body = (
            '<!DOCTYPE html><html><head><title>Beleg</title>'
            '<!--[if !mso]><!--><meta charset="UTF-8"><!--<![endif]-->'
            '<style>.x{color:red}</style></head>'
            '<body><h1>Kaufbeleg</h1><p>Vielen Dank für Ihren <strong>Kauf</strong>.</p>'
            '<ul><li>Betrag: 29,00 EUR</li></ul>'
            '<p><a href="https://tradingview.com/billing">Rechnung öffnen</a></p></body></html>'
        )
        store.apply({"entity": "thread", "op": "insert", "data": dict(
            id="gmail:ca_1:tv1", src="gmail", acct="ca_1", unread=True, subj="Ihr Kaufbeleg",
            time="2026-12-19T07:17:12Z", body=html_body, snip="Kaufbeleg", score=50, why=[],
            **{"from": "TradingView <noreply@tradingview.com>"},
        )}, by="agent")

        res = file_mail(tmp_path, store, {"id": "gmail:ca_1:tv1", "project": "finanzen", "subfolder": "sources"})
        text = Path(res["path"]).read_text(encoding="utf-8")
        assert "<!DOCTYPE" not in text
        assert "<style" not in text
        assert "<html" not in text
        assert "# Kaufbeleg" in text
        assert "**Kauf**" in text
        assert "- Betrag: 29,00 EUR" in text
        assert "[Rechnung öffnen](https://tradingview.com/billing)" in text
    finally:
        store.close()


@pytest.mark.asyncio
async def test_social_prepare_post_and_approval_gated_connectors(tmp_path):
    from tandem_brain.cards import Cards
    from tandem_brain.connectors.composio import LinkedInConnector, XConnector, connector_commands

    class FakeClient:
        def __init__(self):
            self.calls = []

        async def request_grant(self, slug, account, card_id):
            self.calls.append(("grant", slug, account, card_id))
            return "grant_1"

        async def execute(self, slug, account, args, *, grant=None):
            self.calls.append(("exec", slug, account, args, grant))
            return {"ok": True, "slug": slug}

    class FakeSenses:
        async def call(self, method, path, body):
            return {"ok": True}

    store = Store(tmp_path / "test.db")
    try:
        cards = Cards(tmp_path, store)
        store.apply({"entity": "connection", "op": "insert", "data": {
            "id": "linkedin", "access": "actions", "accts": [{"n": "Personal", "d": "LinkedIn", "on": True, "connectedAccountId": "ca_li1"}],
        }}, by="you")
        store.apply({"entity": "connection", "op": "insert", "data": {
            "id": "x", "access": "actions", "accts": [{"n": "Main", "d": "X", "on": True, "connectedAccountId": "ca_x1"}],
        }}, by="you")

        cmds = connector_commands(store, FakeSenses(), cards=cards, home=tmp_path)
        res_li = cmds["social.prepare_post"]({"platform": "linkedin", "text": "Hello LinkedIn!", "title": "Launch Post"})
        assert res_li["ok"] is True
        assert res_li["tool"] == "LINKEDIN_CREATE_LINKED_IN_POST"

        res_x = cmds["social.prepare_post"]({"platform": "x", "text": "Hello X!", "title": "Short Update"})
        assert res_x["ok"] is True
        assert res_x["tool"] == "TWITTER_CREATION_OF_A_POST"

        with pytest.raises(CommandError):
            cmds["social.prepare_post"]({"platform": "x", "text": "a" * 281})

        fc = FakeClient()
        li = LinkedInConnector(store, fc)
        x = XConnector(store, fc)

        with pytest.raises(CommandError):
            await li.post({"id": "c1", "acct": "ca_li1", "draft": "Unapproved"})
        with pytest.raises(CommandError):
            await x.post({"id": "c2", "acct": "ca_x1", "draft": "Unapproved"})

        await li.post({"id": res_li["cardId"], "acct": "ca_li1", "draft": "Hello LinkedIn!", "approved": True})
        await x.post({"id": res_x["cardId"], "acct": "ca_x1", "draft": "Hello X!", "approved": True})
        assert ("exec", "LINKEDIN_CREATE_LINKED_IN_POST", "ca_li1", {"commentary": "Hello LinkedIn!"}, "grant_1") in fc.calls
        assert ("exec", "TWITTER_CREATION_OF_A_POST", "ca_x1", {"text": "Hello X!"}, "grant_1") in fc.calls
    finally:
        store.close()
