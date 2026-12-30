"""Agents v2 commands (Phase 3 §18): create with harness, model and project scope (T19.2), the list with status, archive
and restore (T19.6) and a pinned context file (T19.7).

The folder agent stays the source of truth: every command edits `Agents/<id>/AGENT.md`, and only the lines it owns
(`archived`, `context`), so a hand-written frontmatter keeps its comments."""

from __future__ import annotations

import inspect
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import yaml

from tandem_brain.errors import CommandError
from tandem_brain.folders import below
from tandem_brain.harness.detection import models_for
from tandem_brain.safety.policy import SECRET_CATEGORIES
from tandem_brain.workspace import (
    FRONTMATTER,
    MAX_FRONTMATTER_BYTES,
    Scope,
    _validate_external_folder,
    context_path,
    create_agent,
    load,
)

STATUS = ("idle", "running", "waiting_approval", "error")
GRANTS = "agents.grants"  # setting: {card id: {agent, path}} for the scope_grant cards the brain issued


def set_frontmatter(file: Path, key: str, value: Any) -> None:
    """Set (or with None remove) one top-level key of an AGENT.md frontmatter, leaving every other line as it is."""
    text = file.read_text(encoding="utf-8").removeprefix("﻿")
    match = FRONTMATTER.match(text)
    if not match:
        raise CommandError("invalid_agent", f"{file} has no frontmatter")
    lines = match.group(1).split("\n")
    start = next((i for i, line in enumerate(lines) if re.match(rf"{re.escape(key)}\s*:", line)), None)
    if start is not None:
        end = start + 1
        # A block value (a list or mapping on the following lines) belongs to the key; so do its blank lines.
        while end < len(lines) and (lines[end].startswith((" ", "\t", "-")) or not lines[end].strip()):
            end += 1
        del lines[start:end]
    if value is not None:
        lines.insert(len(lines) if start is None else start, f"{key}: {json.dumps(value, ensure_ascii=False)}")
    header = "\n".join(lines).strip("\n")
    if len(header.encode("utf-8")) > MAX_FRONTMATTER_BYTES:
        raise CommandError("bad_args", "The agent's frontmatter would grow too large")
    parsed = yaml.safe_load(header)
    if not isinstance(parsed, dict) or (value is not None and parsed.get(key) != value):
        raise CommandError("invalid_agent", f"Could not update {key} in {file}")
    file.write_text(f"---\n{header}\n---\n{match.group(2)}", encoding="utf-8")


def agent_commands(
    home: str | Path, store: Any, *, senses: Any = None, detect: Callable[[dict[str, Any]], Any] | None = None,
    cards: Any = None, harness: Any = None,
) -> dict[str, Callable[[dict[str, Any]], Any]]:
    root = Path(home).expanduser().resolve()

    async def served_models() -> list[dict[str, Any]]:
        if senses is None:
            return []
        data = await senses.call("GET", "/v1/models", {})
        rows = data.get("data", []) if isinstance(data, dict) else []
        return [row for row in rows if isinstance(row, dict)]

    async def installed(harness_id: str) -> tuple[bool, str]:
        if detect is None:
            return True, ""
        try:
            row = detect({"name": harness_id})
            row = await row if inspect.isawaitable(row) else row
        except CommandError as error:
            if error.code == "unknown_harness":  # no detection settings: built in (deepagents) or the user's own
                return True, ""
            raise
        return bool(row.get("ver")), str(row.get("inst") or "")

    def locations() -> dict[str, str] | None:
        saved = store.settings_get().get("secondBrain") if store is not None else None
        if isinstance(saved, str):
            saved = {"root": saved}
        if not isinstance(saved, dict) or not isinstance(saved.get("root"), str) or not saved["root"].strip():
            saved = load(root).second_brain
        return saved if isinstance(saved, dict) and saved.get("root") else None

    def project_dir(project_id: Any) -> Path | None:
        """The project's folder, only when it is a folder inside the Second Brain (never the brain itself)."""
        if not isinstance(project_id, str) or store is None:
            return None
        row = next((item for item in store.read({"entity": "project"}) if item.get("id") == project_id), None)
        saved = locations()
        if row is None or saved is None or not isinstance(row.get("name"), str):
            return None
        brain = Path(saved["root"]).expanduser().resolve()
        projects = Path(saved.get("projects") or saved["root"]).expanduser().resolve()
        folder = (projects / row["name"]).resolve()
        return folder if below(folder, brain) and folder.is_dir() else None

    def agent(agent_id: Any) -> dict[str, Any]:
        entry = next((item for item in load(root).agents if item["id"] == agent_id), None) if isinstance(agent_id, str) else None
        if entry is None or entry.get("error"):
            raise CommandError("not_found", f"No agent {agent_id}")
        return entry

    def grant_card(entry: dict[str, Any], target: str) -> str:
        if cards is None:
            raise CommandError("scope_denied", "The file is outside the agent's project")
        name = entry.get("name") or entry["id"]
        card_id = cards.prepare({
            "kind": "scope_grant", "agent": entry["id"], "app": "tandem", "cta": "Allow",
            "title": f"Let {name} read {Path(target).name}",
            "goal": f"{name} should start every run with {target}, which is outside its project.",
            "why": "A context file outside the agent's project folder needs your approval (A2).",
            "fields": {"path": target, "access": "read", "context": True},
        })
        # Only a grant the brain issued can widen a scope: approving uses this record, never the card's own fields.
        issued = dict(store.settings_get().get(GRANTS) or {})
        issued[card_id] = {"agent": entry["id"], "path": target}
        store.settings_set({GRANTS: issued}, by="system")
        return card_id

    async def create(args: dict[str, Any]) -> dict[str, str]:
        if not isinstance(args, dict) or "harness" not in args:
            return create_agent(root, args if isinstance(args, dict) else {})
        harness_id = args.get("harness")
        entry = next((h for h in load(root).harnesses if h["id"] == harness_id and not h.get("error")), None)
        state = await installed(harness_id) if entry is not None else (True, "")
        models = models_for(entry, await served_models()) if entry is not None and args.get("model") else []
        folder = project_dir(args.get("project")) if args.get("project") not in (None, "") else None
        outside = None
        if folder is not None and args.get("context") not in (None, "", []):
            value = args["context"][0] if isinstance(args["context"], list) and len(args["context"]) == 1 else args["context"]
            try:
                context_path(folder, value)
            except CommandError as error:
                if error.code != "outside":
                    raise
                outside = error.data["path"]
                args = {key: item for key, item in args.items() if key != "context"}
        result = create_agent(root, args, models=models, installed=state, project_dir=folder)
        if outside:
            result["card"] = grant_card(agent(result["id"]), outside)
        return result

    def status(agent_id: str, open_cards: set[str]) -> str:
        runs = [run for run in getattr(harness, "runs", {}).values() if run.agent.get("id") == agent_id]
        if any(run.state == "running" for run in runs):
            return "running"
        if any(run.state == "waiting" for run in runs) or agent_id in open_cards:
            return "waiting_approval"
        return "error" if runs and runs[-1].state == "failed" else "idle"

    async def listing(_args: dict[str, Any] | None = None) -> dict[str, Any]:
        snapshot = load(root)
        names = {item["id"]: item.get("name", item["id"]) for item in snapshot.harnesses}
        rows = store.read({"entity": "card"}) if store is not None else []
        open_cards = {row.get("agent") for row in rows if row.get("status") == "open"}
        agents = []
        for entry in snapshot.agents:
            context = entry.get("context") or []
            raw_scope = dict(entry.get("scope") or {})
            if entry["id"] == "main":
                raw_read = raw_scope.get("read", [])
                read_list = [raw_read] if isinstance(raw_read, str) else (list(raw_read) if isinstance(raw_read, list) else [])
                raw_scope.setdefault("network", True)
                raw_scope.setdefault("terminal", True)
                raw_scope.setdefault("machine_read", "." in read_list)
            agents.append({
                **entry, "harnessName": names.get(entry.get("harness"), entry.get("harness")), "model": entry.get("model"),
                "project": entry.get("project"), "scope": raw_scope, "archived": entry.get("archived") is True,
                "context": [context] if isinstance(context, str) else context, "status": status(entry["id"], open_cards),
            })
        return {"agents": agents}

    def automations(agent_id: str, *, paused: bool) -> None:
        for row in store.read({"entity": "automation"}):
            if row.get("agent") != agent_id:
                continue
            if paused and row.get("on"):
                store.apply({"entity": "automation", "op": "update", "id": row["id"], "data": {"on": False, "paused_by_archive": True}}, by="system")
            elif not paused and row.get("paused_by_archive"):
                store.apply({"entity": "automation", "op": "update", "id": row["id"], "data": {"on": True, "paused_by_archive": False}}, by="system")

    async def archive(args: dict[str, Any]) -> dict[str, Any]:
        entry = agent(args.get("id"))
        if entry["id"] == "main":
            raise CommandError("bad_args", "Tandem itself cannot be archived")
        set_frontmatter(Path(entry["path"]), "archived", True)
        automations(entry["id"], paused=True)
        # §18: an archived agent runs nothing, so a run in flight (or waiting for an approval) ends now.
        for run in list(getattr(harness, "runs", {}).values()):
            if run.agent.get("id") == entry["id"] and run.state not in {"done", "failed", "cancelled"}:
                await run.cancel()
        return {"id": entry["id"], "archived": True}

    async def restore(args: dict[str, Any]) -> dict[str, Any]:
        entry = agent(args.get("id"))
        set_frontmatter(Path(entry["path"]), "archived", False)
        automations(entry["id"], paused=False)
        return {"id": entry["id"], "archived": False}

    async def set_context(args: dict[str, Any]) -> dict[str, Any]:
        entry = agent(args.get("id"))
        current = entry.get("context") or []
        base = Scope(root, entry).base
        if base is None:
            raise CommandError("bad_args", "This agent has no project folder")
        if args.get("path") in (None, ""):
            set_frontmatter(Path(entry["path"]), "context", None)
            return {"id": entry["id"], "context": []}
        try:
            relative, _ = context_path(base, args["path"])
        except CommandError as error:
            if error.code != "outside":
                raise
            return {"id": entry["id"], "context": current, "card": grant_card(entry, error.data["path"])}
        set_frontmatter(Path(entry["path"]), "context", [relative])
        return {"id": entry["id"], "context": [relative]}

    async def set_model(args: dict[str, Any]) -> dict[str, Any]:
        entry = agent(args.get("id"))
        raw = args.get("model")
        model = raw.strip() if isinstance(raw, str) else None
        if model in ("", "default"):
            model = None
        if model is None:
            if entry.get("harness") in (None, "deepagents"):
                raise CommandError("bad_args", "Deep Agents requires a specific provider:model")
            set_frontmatter(Path(entry["path"]), "model", None)
            return {"id": entry["id"], "model": None}
        if senses is not None:
            harness_id = entry.get("harness") or "deepagents"
            h_entry = next((h for h in load(root).harnesses if h["id"] == harness_id and not h.get("error")), None)
            allowed = models_for(h_entry, await served_models()) if h_entry is not None else []
            if allowed:
                match = next(
                    (m["id"] for m in allowed if m["id"] == model or m["id"].split(":", 1)[-1].casefold() == model.casefold()),
                    None,
                )
                if match is None:
                    raise CommandError("model_unavailable", f"{model} is not available for {harness_id}")
                model = match
        set_frontmatter(Path(entry["path"]), "model", model)
        return {"id": entry["id"], "model": model}

    def _normalize_scope_path(raw: Any, *, writing: bool = False) -> str:
        if not isinstance(raw, str) or not raw.strip() or "\0" in raw:
            raise CommandError("bad_args", "Scope path must be a non-empty string")
        cleaned = raw.strip()
        # Keep workspace-relative entries (e.g. ".", "Prepared", "Memory") when they stay inside workspace
        candidate = Path(cleaned).expanduser()
        if not candidate.is_absolute():
            resolved = (root / candidate).resolve()
            if not resolved.is_relative_to(root):
                raise CommandError("scope_denied", f"Relative scope path escapes workspace: {cleaned}")
            return cleaned
        folder = _validate_external_folder(cleaned)
        return str(folder)

    def _scope_list(raw: Any) -> list[str]:
        if isinstance(raw, str):
            return [raw]
        return [str(item) for item in raw] if isinstance(raw, list) else []

    async def set_scope(args: dict[str, Any]) -> dict[str, Any]:
        entry = agent(args.get("id"))
        valid_keys = (
            "network", "terminal", "machine_read", "worktree",
            "read", "write", "add_read", "remove_read", "add_write", "remove_write",
            "add_project", "allow_secrets",
        )
        if not any(key in args for key in valid_keys):
            raise CommandError("bad_args", "Provide network, terminal, machine_read, worktree, read, write, add_project, or allow_secrets")
        current = dict(entry.get("scope") or {})
        next_scope = dict(current)
        if entry["id"] == "main":
            raw_read = _scope_list(next_scope.get("read"))
            next_scope.setdefault("network", True)
            next_scope.setdefault("terminal", True)
            next_scope.setdefault("machine_read", "." in raw_read)
        for key in ("network", "terminal", "machine_read", "worktree"):
            if key in args:
                val = args[key]
                if not isinstance(val, bool):
                    raise CommandError("bad_args", f"{key} must be a boolean")
                next_scope[key] = val
        if "allow_secrets" in args:
            raw_sec = args["allow_secrets"]
            if not isinstance(raw_sec, list) or not all(isinstance(x, str) for x in raw_sec):
                raise CommandError("bad_args", "allow_secrets must be a list of category names")
            cleaned_sec = sorted({x.strip().lower() for x in raw_sec if x.strip()})
            unknown = [x for x in cleaned_sec if x not in SECRET_CATEGORIES]
            if unknown:
                raise CommandError("bad_args", f"Unknown secret categories: {', '.join(unknown)}")
            prev_sec = set(x.lower() for x in (current.get("allow_secrets") or []) if isinstance(x, str))
            adding = set(cleaned_sec) - prev_sec
            if adding and args.get("confirmed") is not True:
                raise CommandError("approval_required", "Explicit user confirmation is required to unlock protected secret categories")
            if cleaned_sec:
                next_scope["allow_secrets"] = cleaned_sec
            else:
                next_scope.pop("allow_secrets", None)
        if "add_project" in args:
            proj_id = args["add_project"]
            pdir = project_dir(proj_id)
            if pdir is None:
                raise CommandError("bad_args", f"Project folder not found for {proj_id}")
            mode = str(args.get("project_mode") or "read").strip().lower()
            cur_r = _scope_list(next_scope.get("read"))
            if str(pdir) not in cur_r:
                cur_r.append(str(pdir))
            next_scope["read"] = cur_r
            if mode in {"write", "read_write"}:
                cur_w = _scope_list(next_scope.get("write"))
                if str(pdir) not in cur_w:
                    cur_w.append(str(pdir))
                next_scope["write"] = cur_w
        for field in ("read", "write"):
            if field in args:
                raw_vals = args[field]
                if not isinstance(raw_vals, list) or not all(isinstance(item, str) for item in raw_vals):
                    raise CommandError("bad_args", f"{field} must be a list of folder paths")
                normalized = [_normalize_scope_path(item, writing=(field == "write")) for item in raw_vals]
                next_scope[field] = list(dict.fromkeys(normalized))
        if "add_read" in args:
            added = _normalize_scope_path(args["add_read"], writing=False)
            cur = _scope_list(next_scope.get("read"))
            if added not in cur:
                cur.append(added)
            next_scope["read"] = cur
        if "remove_read" in args:
            target = str(args["remove_read"] or "").strip()
            target_resolved = str(Path(target).expanduser().resolve()) if target and Path(target).expanduser().is_absolute() else target
            cur = _scope_list(next_scope.get("read"))
            next_scope["read"] = [p for p in cur if p != target and p != target_resolved]
        if "add_write" in args:
            added = _normalize_scope_path(args["add_write"], writing=True)
            cur = _scope_list(next_scope.get("write"))
            if added not in cur:
                cur.append(added)
            next_scope["write"] = cur
        if "remove_write" in args:
            target = str(args["remove_write"] or "").strip()
            target_resolved = str(Path(target).expanduser().resolve()) if target and Path(target).expanduser().is_absolute() else target
            cur = _scope_list(next_scope.get("write"))
            next_scope["write"] = [p for p in cur if p != target and p != target_resolved]
        set_frontmatter(Path(entry["path"]), "scope", next_scope)
        return {"id": entry["id"], "scope": next_scope}

    return {
        "agents.create": create, "agents.list": listing, "agents.archive": archive, "agents.restore": restore,
        "agents.set_context": set_context, "agents.set_model": set_model, "agents.set_scope": set_scope,
    }


def grant_from_card(home: str | Path, card: dict[str, Any], store: Any) -> dict[str, Any]:
    """An approved scope_grant card (§22): the agent may read that one file from now on, and it is its context. Only
    a card `agents.set_context` issued counts, with the agent and file recorded then (an agent can prepare a card with
    any kind and fields, so the card's own fields decide nothing)."""
    issued = dict(store.settings_get().get(GRANTS) or {})
    grant = issued.pop(str(card.get("id") or ""), None)
    if grant is None:
        raise CommandError("bad_card", "This access request was not issued by Tandem")
    store.settings_set({GRANTS: issued}, by="system")
    path, agent_id = grant["path"], grant["agent"]
    entry = next((item for item in load(home).agents if item["id"] == agent_id), None)
    if entry is None or entry.get("error") or not Path(path).is_file():
        raise CommandError("bad_card", "The agent or the file of this access request is gone")
    file = Path(entry["path"])
    read = (entry.get("scope") or {}).get("read") or []
    read = [read] if isinstance(read, str) else list(read)
    set_frontmatter(file, "scope", {**(entry.get("scope") or {}), "read": read if path in read else [*read, path]})
    set_frontmatter(file, "context", [path])
    return {"status": "granted", "agent": agent_id, "path": path}
