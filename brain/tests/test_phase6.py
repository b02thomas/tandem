"""Phase 6 verification tests covering M24–M29."""

from __future__ import annotations

import asyncio
import json
import subprocess
from pathlib import Path

import pytest

from tandem_brain.cards import Cards
from tandem_brain.config import Config
from tandem_brain.connectors.composio import _is_automated_or_promo, _load_project_docs, _prepare_mail_card
from tandem_brain.errors import CommandError
from tandem_brain.events import Hub
from tandem_brain.harness.fs_tools import create_tools as create_fs_tools
from tandem_brain.harness.runner import Harness
from tandem_brain.main import _list_workspace_tools, _workspace_health, compose_modules
from tandem_brain.screen.engine import FreefallScreenEngine
from tandem_brain.server.mcp import CliApprovalHub
from tandem_brain.server.run_tokens import CURRENT_TOKEN, RunTokens
from tandem_brain.store import Store
from tandem_brain.tools.registry import create_registry
from tandem_brain.tools.shell import create_tools as create_shell_tools
from tandem_brain.tools.web import _check_public_url
from tandem_brain.triage.score import score_message
from tandem_brain.workspace import Scope, create_agent, provider_skills


def _store(root: Path) -> Store:
    (root / "Data").mkdir(parents=True, exist_ok=True)
    return Store(root / "Data" / "tandem.db")


def _init_git_repo(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
    subprocess.run(["git", "config", "user.email", "test@tandem.local"], cwd=repo, check=True)
    subprocess.run(["git", "config", "user.name", "Tandem Test"], cwd=repo, check=True)
    (repo / "README.md").write_text("# Demo Repo\nhello world\n", encoding="utf-8")
    subprocess.run(["git", "add", "README.md"], cwd=repo, check=True)
    subprocess.run(["git", "commit", "-q", "-m", "init"], cwd=repo, check=True)


# ---------- M24 ----------

def test_m24_main_scope_reads_second_brain_projects_and_locks_sources(tmp_path: Path):
    home = tmp_path / "Tandem"
    home.mkdir()
    sb = tmp_path / "SecondBrain"
    proj = sb / "Projekte" / "Arbeit"
    (proj / "context").mkdir(parents=True)
    (proj / "sources").mkdir(parents=True)
    (proj / "context" / "notes.md").write_text("Arbeit notes", encoding="utf-8")
    (proj / "sources" / "invoice.pdf").write_text("evidence", encoding="utf-8")

    main_agent = {"id": "main", "name": "Tandem", "harness": "deepagents", "scope": {"read": ["."], "write": ["Prepared", "Memory"]}}
    scoped = Scope(home, main_agent, {"root": str(sb), "projects": str(sb / "Projekte")})
    assert scoped.read(proj / "context" / "notes.md") == "Arbeit notes"
    with pytest.raises(CommandError):
        scoped.write(proj / "sources" / "invoice.pdf", "tampered")


def test_m24_workspace_list_tools_and_real_disk_writes(tmp_path: Path):
    home = tmp_path / "Tandem"
    projects = tmp_path / "Projekte"
    home.mkdir()
    projects.mkdir()
    store = _store(home)
    try:
        store.settings_set({"secondBrain": {"root": str(projects), "projects": str(projects)}})
        fns = {fn.__name__: fn for fn in create_registry(store, home=home).functions}

        created = fns["create_project"](name="Alpha", path="Alpha", keywords=["alpha"])
        assert (projects / "Alpha" / "AGENTS.md").is_file()
        assert (projects / "Alpha" / "research").is_dir()
        assert created["disk_path"] == str((projects / "Alpha").resolve())

        fns["create_folder"](project="alpha", path="research/notes", kind="dir")
        assert (projects / "Alpha" / "research" / "notes").is_dir()

        fns["create_file"](project="alpha", path="research/notes/plan.md", type="md", content="# Plan\n")
        assert (projects / "Alpha" / "research" / "notes" / "plan.md").read_text(encoding="utf-8") == "# Plan\n"

        with pytest.raises(CommandError, match="read-only"):
            fns["create_file"](project="alpha", path="sources/raw.txt", type="md", content="nope")

        listed = fns["workspace.list_projects"]()
        assert listed["count"] == 1
        assert listed["projects"][0]["name"] == "Alpha"
        assert listed["projects"][0]["path"] == str((projects / "Alpha").resolve())
        assert fns["workspace.list_cards"]()["total"] == 0
        assert fns["workspace.list_updates"]()["count"] == 0
        assert fns["workspace.list_runs"]()["count"] == 0
    finally:
        store.close()


# ---------- M25 ----------

def test_m25_create_agent_custom_folder_and_git_worktree(tmp_path: Path):
    home = tmp_path / "Tandem"
    (home / "Harnesses" / "codex").mkdir(parents=True)
    (home / "Harnesses" / "codex" / "HARNESS.toml").write_text('name = "Codex"\nadapter = "codex"\ncommand = "codex"\nprotocol = "jsonl"\n', encoding="utf-8")
    repo = tmp_path / "my-app"
    _init_git_repo(repo)

    res = create_agent(home, {
        "name": "Code Worker",
        "role": "Implements features in worktrees",
        "harness": "codex",
        "folder": str(repo),
        "worktree": True,
        "network": True,
        "terminal": True,
    })
    assert res["id"] == "code-worker"
    agent_md = (home / "Agents" / "code-worker" / "AGENT.md").read_text(encoding="utf-8")
    assert "worktree: true" in agent_md
    assert "network: true" in agent_md
    assert "terminal: true" in agent_md

    # Sensitive directory must be refused
    ssh_dir = tmp_path / ".ssh"
    ssh_dir.mkdir()
    with pytest.raises(CommandError, match="sensitive"):
        create_agent(home, {"name": "Bad", "role": "No", "harness": "codex", "folder": str(ssh_dir)})


# ---------- M26 ----------

@pytest.mark.asyncio
async def test_m26_fs_glob_search_edit_delete_and_sources_lock(tmp_path: Path):
    home = tmp_path / "Tandem"
    sb = tmp_path / "Brain"
    proj = sb / "Proj"
    (proj / "research").mkdir(parents=True)
    (proj / "sources").mkdir(parents=True)
    (proj / "research" / "draft.md").write_text("line one\nalpha target\nline three\n", encoding="utf-8")
    (proj / "sources" / "orig.md").write_text("immutable\n", encoding="utf-8")

    scoped = Scope(home, {"id": "a", "name": "A", "harness": "codex", "scope": {"read": [str(proj)], "write": [str(proj / "research")]}}, str(sb))
    tokens = RunTokens()
    tok = tokens.mint(["fs_glob", "fs_search", "fs_edit", "fs_delete"], scope=scoped)
    fs_fns = {fn.__name__: fn for fn in create_fs_tools(tokens)}
    cur = CURRENT_TOKEN.set(tok)
    try:
        globbed = json.loads(await fs_fns["fs_glob"]("*.md"))
        assert "research/draft.md" in globbed["matches"]

        searched = json.loads(await fs_fns["fs_search"]("alpha target"))
        assert searched["count"] == 1 and searched["matches"][0]["line"] == 2

        edited = json.loads(await fs_fns["fs_edit"]("research/draft.md", "alpha target", "beta updated"))
        assert edited["ok"] is True
        assert "beta updated" in (proj / "research" / "draft.md").read_text(encoding="utf-8")

        from mcp.server.mcpserver.exceptions import ToolError
        with pytest.raises(ToolError, match="read_only|scope_denied"):
            await fs_fns["fs_delete"]("sources/orig.md")

        deleted = json.loads(await fs_fns["fs_delete"]("research/draft.md"))
        assert deleted["ok"] is True and not (proj / "research" / "draft.md").exists()
    finally:
        CURRENT_TOKEN.reset(cur)


@pytest.mark.asyncio
async def test_m26_shell_safety_web_ssrf_and_tasks_calendar(tmp_path: Path):
    home = tmp_path / "Tandem"
    repo = tmp_path / "repo"
    _init_git_repo(repo)
    tokens = RunTokens()
    (git_status, git_diff), (shell_run, _git_commit) = create_shell_tools(home, tokens)

    st = json.loads(await git_status(cwd=str(repo)))
    assert st["ok"] is True
    ok_cmd = json.loads(await shell_run("echo tandem_ok", cwd=str(repo)))
    assert ok_cmd["ok"] is True and "tandem_ok" in ok_cmd["stdout"]

    with pytest.raises(CommandError, match="blocked"):
        await shell_run("sudo rm -rf /", cwd=str(repo))
    with pytest.raises(CommandError, match="blocked"):
        await shell_run("cat ~/.ssh/id_rsa", cwd=str(repo))

    for bad_url in ("http://127.0.0.1:8080", "http://localhost/admin", "http://169.254.169.254/latest", "file:///etc/passwd"):
        with pytest.raises(CommandError):
            _check_public_url(bad_url)

    store = _store(home)
    try:
        fns = {fn.__name__: fn for fn in create_registry(store, home=home).functions}
        t = fns["tasks.create"](title="Check tax receipts", due="2026-12-22", project="finanzen")
        assert fns["tasks.list"](status="open")["count"] == 1
        done = fns["tasks.complete"](task_id=t["id"])
        assert done["status"] == "done"
        assert fns["tasks.list"](status="open")["count"] == 0

        ev = fns["create_event"](title="Sync", day=1, start="10:00", duration_min=30, category="work")
        upd = fns["calendar.update"](event_id=ev["id"], title="Sync Updated")
        assert upd["title"] == "Sync Updated"
        assert fns["calendar.delete"](event_id=ev["id"])["ok"] is True
        with pytest.raises(CommandError, match="blocked"):
            fns["app.open"](target="file:///etc/passwd")
    finally:
        store.close()


# ---------- M27 ----------

@pytest.mark.asyncio
async def test_m27_screen_engine_card_and_cli_approval_hub(tmp_path: Path):
    store = _store(tmp_path)
    try:
        cards = Cards(tmp_path, store)
        engine = FreefallScreenEngine(cards=cards)
        res = engine.act(action="click", target="Mail", target_label="Delete all", mode="drive", approved=False)
        assert res["ok"] is False and res["blocked"] is True and res.get("card")
        assert len(cards.list("open")) == 1

        hub = CliApprovalHub(cards)
        wait_task = asyncio.create_task(hub.request("run_1", "codex-a", "fs_delete", {"path": "research/x.md"}))
        await asyncio.sleep(0.05)
        open_cards = [c for c in cards.list("open") if c.get("tool") == "fs_delete"]
        assert len(open_cards) == 1
        assert hub.resolve(open_cards[0], approved=True) is True
        verdict = await wait_task
        assert verdict["approved"] is True
    finally:
        store.close()


# ---------- M28 ----------

def test_m28_newsletter_filter_and_real_project_docs(tmp_path: Path):
    home = tmp_path / "Tandem"
    (home / "Second Brain").mkdir(parents=True)
    proj_root = tmp_path / "Projekte"
    (proj_root / "Arbeit" / "context").mkdir(parents=True)
    (proj_root / "Arbeit" / "context" / "info.md").write_text("quarterly report work", encoding="utf-8")

    store = _store(home)
    try:
        store.settings_set({"secondBrain": {"root": str(proj_root), "projects": str(proj_root)}})
        docs = _load_project_docs(home, store)
        assert docs is not None and "Arbeit" in docs and "Second Brain" not in docs

        promo_body = "Dear user, shop now https://shop.example.com/?utm_source=promo " + ("x " * 2500) + "\nUnsubscribe here"
        assert _is_automated_or_promo("HILLS <hello@hillseyewear.com>", promo_body) is True

        triage = score_message({"from": "hello@hillseyewear.com", "subj": "Our bestselling frame", "body": promo_body}, project_docs=docs)
        assert not any("Contains direct question" in r for r in triage["reasons"])
        assert any("Bulk/newsletter" in r for r in triage["reasons"])

        cards = Cards(home, store)
        _prepare_mail_card(
            cards, store, rid="gmail:acc:1", provider_message_id="1", src="gmail", account="acc",
            data={"from": "hello@hillseyewear.com", "subj": "Our bestselling frame", "body": promo_body},
            triage=triage,
        )
        assert cards.list("open") == []
    finally:
        store.close()


# ---------- M29 ----------

@pytest.mark.asyncio
async def test_m29_health_tools_and_provider_skills(tmp_path: Path):
    store = _store(tmp_path)
    try:
        config = Config(token="ab" * 32, home=tmp_path, brain_port=4119, senses_port=0)
        modules = compose_modules(config, store, Hub(), senses=None)
        catalog = _list_workspace_tools(tmp_path, modules.tools)
        names = {t["name"] for t in catalog["tools"]}
        assert {"workspace.list_projects", "agent.spawn", "shell.run", "web.search", "tasks.create"} <= names

        health = await _workspace_health(tmp_path, store, None)
        assert health["brain"] is True and isinstance(health["issues"], list)

        skills = provider_skills.listing(tmp_path)
        apps = {spec["app"] for spec in skills["catalog"].values()}
        assert {"gmail", "outlook", "drive", "gcal"} <= apps
    finally:
        store.close()
