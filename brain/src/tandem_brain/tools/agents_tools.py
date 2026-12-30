"""Real multi-agent orchestration tools for Tandem Brain (Phase 6 M25 · T25.2).

Gives the main agent (and authorized orchestrators up to depth 2) Orca-style capabilities:
- agent.list: inspect all folder-backed agents and live statuses
- agent.spawn: create a real Agents/<id>/AGENT.md agent on a project, arbitrary folder, or Git worktree,
  and optionally launch an immediate background task
- agent.run_task: dispatch a task to an existing folder agent (optionally waiting briefly for completion)
- agent.status: inspect live state, progress, pending approvals, or errors of a run
- agent.read_output: read final output text, changed files / worktree git diff --stat, and run artifacts
- agent.cancel: cleanly stop a running or waiting agent run
"""

from __future__ import annotations

import asyncio
import json
import subprocess
from collections.abc import Callable, Mapping
from contextvars import ContextVar
from pathlib import Path
from typing import Annotated, Any

from pydantic import Field

from tandem_brain.errors import CommandError
from tandem_brain.folders import RESEARCH, below, pick
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.server.run_tokens import CURRENT_TOKEN
from tandem_brain.workspace import _git_repo_root, _validate_external_folder
from tandem_brain.workspace import load as load_workspace
from tandem_brain.workspace import scope as workspace_scope

SPAWN_TOOL_NAMES = frozenset({"agent.spawn", "agent_spawn"})
# Set strictly for a single approved agent.spawn call by ToolGuard (after HITL approval) or MCP (after approval_gate).
SPAWN_APPROVED: ContextVar[bool] = ContextVar("tandem_spawn_approved", default=False)


def as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def spawn_needs_approval(args: Mapping[str, Any] | None) -> bool:
    """Creating an agent with network or terminal access always needs the owner's approval (T42.5)."""
    if not isinstance(args, Mapping):
        return False
    return as_bool(args.get("network")) or as_bool(args.get("terminal"))


def can_request_spawn(args: Mapping[str, Any] | None, *, scope: Any = None, confined: bool = False) -> bool:
    """Whether an elevated agent.spawn call may ask the owner for approval instead of being refused outright.

    A confined agent without network/terminal must be refused with scope_denied rather than nagging the owner
    with an Approval-Card it can never satisfy.
    """
    if not spawn_needs_approval(args):
        return False
    if not confined:
        return True
    if scope is None:
        return False
    if as_bool((args or {}).get("network")) and not getattr(scope, "network", False):
        return False
    if as_bool((args or {}).get("terminal")) and not getattr(scope, "terminal", False):
        return False
    return True


def describe_spawn_ask(tool: str, args: Mapping[str, Any]) -> dict[str, Any] | None:
    """Card copy when agent.spawn asks the owner for internet or terminal access."""
    if tool not in SPAWN_TOOL_NAMES:
        return None
    name = str(args.get("name") or "New agent").strip() or "New agent"
    rights = []
    if as_bool(args.get("network")):
        rights.append("internet (network)")
    if as_bool(args.get("terminal")):
        rights.append("terminal (shell)")
    rights_text = " and ".join(rights) or "elevated access"
    harness_id = str(args.get("harness_id") or "deepagents").strip() or "deepagents"
    return {
        "kind": "spawn_agent",
        "app": "tandem",
        "title": f"Allow {name} with {rights_text}",
        "goal": f"Create agent {name} ({harness_id}) with {rights_text}.",
        "why": f"Creating an agent with {rights_text} requires your approval.",
        "cta": "Allow",
        "fields": {
            "name": name,
            "harness_id": harness_id,
            "project": str(args.get("project") or ""),
            "folder": str(args.get("folder") or ""),
            "network": as_bool(args.get("network")),
            "terminal": as_bool(args.get("terminal")),
            "worktree": as_bool(args.get("worktree")),
        },
    }


def _second_brain_locations(root: Path, store: Any, harness: Any) -> dict[str, str] | None:
    if harness is not None and hasattr(harness, "_effective_second_brain"):
        return harness._effective_second_brain(load_workspace(root))
    saved = store.settings_get().get("secondBrain") if store is not None else None
    if isinstance(saved, str):
        saved = {"root": saved}
    if not isinstance(saved, dict) or not isinstance(saved.get("root"), str) or not saved["root"].strip():
        saved = load_workspace(root).second_brain
    return saved if isinstance(saved, dict) and saved.get("root") else None


def _project_dir(root: Path, store: Any, harness: Any, project_id: Any) -> Path | None:
    if not isinstance(project_id, str) or not project_id.strip() or store is None:
        return None
    row = next((item for item in store.read({"entity": "project"}) if item.get("id") == project_id), None)
    saved = _second_brain_locations(root, store, harness)
    if row is None or saved is None or not isinstance(row.get("name"), str):
        return None
    brain = Path(saved["root"]).expanduser().resolve()
    projects = Path(saved.get("projects") or saved["root"]).expanduser().resolve()
    folder = (projects / row["name"]).resolve()
    return folder if below(folder, brain) and folder.is_dir() else None


def _caller_context(root: Path, store: Any, harness: Any, run_tokens: Any) -> tuple[bool, Any, str]:
    """Return `(confined, caller_scope, caller_agent_id)` from the active run/token context."""
    token = CURRENT_TOKEN.get()
    run_id = CURRENT_RUN.get()
    run = getattr(harness, "runs", {}).get(run_id) if (run_id and harness is not None) else None
    effective_tokens = run_tokens if run_tokens is not None else getattr(harness, "run_tokens", None)
    token_scope = effective_tokens.scope_for(token) if (token and effective_tokens is not None) else None
    token_meta = effective_tokens.meta_for(token) if (token and effective_tokens is not None) else {}

    if run is not None and isinstance(getattr(run, "agent", None), dict):
        agent_id = str(run.agent.get("id") or "")
        confined = agent_id != "main" or run.agent.get("sandboxed") is True
        scoped = token_scope or getattr(run, "scope", None)
        if scoped is None and confined:
            scoped = workspace_scope(root, run.agent, _second_brain_locations(root, store, harness))
        return confined, scoped, agent_id or "main"

    if token is not None:
        agent_id = str(token_meta.get("agent_id") or "")
        confined = agent_id != "main"
        return confined, token_scope, agent_id or "cli"

    return False, None, "main"


def _path_allowed(target: Path, roots: list[Path]) -> bool:
    return any(below(target, allowed) is not None for allowed in roots)


def _check_spawn_scope(
    root: Path,
    store: Any,
    harness: Any,
    caller_scope: Any,
    *,
    project: str = "",
    folder: str = "",
    worktree: bool = False,
    network: bool = False,
    terminal: bool = False,
    write_mode: str = "",
) -> None:
    """Enforce that a confined caller never spawns an agent with broader rights than its own (T42.5)."""
    wants_network = as_bool(network)
    wants_terminal = as_bool(terminal)
    wants_project = bool(isinstance(project, str) and project.strip())
    wants_folder = bool(isinstance(folder, str) and folder.strip())
    if caller_scope is None:
        if wants_network or wants_terminal or wants_project or wants_folder or worktree:
            raise CommandError("scope_denied", "Cannot grant access without a caller scope")
        return
    if wants_network and not getattr(caller_scope, "network", False):
        raise CommandError("scope_denied", "Cannot create an agent with network access because this agent does not have network access")
    if wants_terminal and not getattr(caller_scope, "terminal", False):
        raise CommandError("scope_denied", "Cannot create an agent with terminal access because this agent does not have terminal access")

    read_roots = list(getattr(caller_scope, "read_roots", ()))
    write_roots = list(getattr(caller_scope, "write_roots", ()))
    readable = read_roots + write_roots
    read_only = getattr(caller_scope, "read_only", None)
    mode = str(write_mode or "").strip().lower()

    req_read: list[Path] = []
    req_write: list[Path] = []
    if wants_project:
        proj_dir = _project_dir(root, store, harness, project)
        if proj_dir is None:
            if not readable:
                raise CommandError("scope_denied", "Cannot grant project access because this agent has no folder access")
            return
        req_read.append(proj_dir)
        req_write.append(proj_dir if mode == "folder" else pick(proj_dir, RESEARCH))
        if worktree:
            git_top = _git_repo_root(proj_dir)
            if git_top is not None:
                req_read.append(git_top)
                req_write.append(git_top)
    elif wants_folder:
        resolved = _validate_external_folder(folder)
        req_read.append(resolved)
        req_write.append(pick(resolved, RESEARCH) if mode == "research_only" else resolved)
        if worktree:
            git_top = _git_repo_root(resolved)
            if git_top is not None:
                req_read.append(git_top)
                req_write.append(git_top)

    for target in req_read:
        if not _path_allowed(target, readable):
            raise CommandError("scope_denied", "Cannot grant folder read access outside this agent's own scope")
    for target in req_write:
        if (read_only is not None and read_only.locks(target)) or not _path_allowed(target, write_roots):
            raise CommandError("scope_denied", "Cannot grant folder write access outside this agent's own scope")


def _check_dispatch_scope(
    root: Path,
    store: Any,
    harness: Any,
    caller_scope: Any,
    target_agent_id: str,
) -> None:
    """Enforce that a confined caller cannot dispatch tasks to main or to a more privileged agent (T42.5)."""
    if target_agent_id == "main":
        raise CommandError("scope_denied", "A confined agent cannot dispatch tasks to main")
    target = next((item for item in load_workspace(root).agents if item["id"] == target_agent_id and not item.get("error")), None)
    if target is None:
        return
    if caller_scope is None:
        raise CommandError("scope_denied", f"Cannot dispatch to {target_agent_id} without a caller scope")
    target_scope = workspace_scope(root, target, _second_brain_locations(root, store, harness))
    if target_scope.network and not getattr(caller_scope, "network", False):
        raise CommandError("scope_denied", f"Cannot dispatch to {target_agent_id} because it has network access this agent lacks")
    if target_scope.terminal and not getattr(caller_scope, "terminal", False):
        raise CommandError("scope_denied", f"Cannot dispatch to {target_agent_id} because it has terminal access this agent lacks")
    readable = list(getattr(caller_scope, "read_roots", ())) + list(getattr(caller_scope, "write_roots", ()))
    writable = list(getattr(caller_scope, "write_roots", ()))
    for target_path in target_scope.read_roots:
        if not _path_allowed(target_path, readable):
            raise CommandError("scope_denied", f"Cannot dispatch to {target_agent_id} because it can read folders outside this agent's scope")
    for target_path in target_scope.write_roots:
        if not _path_allowed(target_path, writable):
            raise CommandError("scope_denied", f"Cannot dispatch to {target_agent_id} because it can write folders outside this agent's scope")


def _has_approved_spawn_card(cards: Any) -> bool:
    run_id = CURRENT_RUN.get()
    if not run_id or cards is None:
        return False
    for tool_name in SPAWN_TOOL_NAMES:
        for card in cards.list({"run": run_id, "tool": tool_name}):
            if card.get("status") == "pending":
                return True
    return False


def _run_depth(harness: Any, run_id: str | None) -> int:
    if not run_id or harness is None:
        return 0
    run = getattr(harness, "runs", {}).get(run_id)
    if run is None:
        return 0
    return int(run.overrides.get("spawn_depth", 0)) if isinstance(getattr(run, "overrides", None), dict) else 0


def _caller_agent_id(harness: Any) -> str:
    run_id = CURRENT_RUN.get()
    if run_id and harness is not None:
        run = getattr(harness, "runs", {}).get(run_id)
        if run is not None and isinstance(run.agent, dict):
            return str(run.agent.get("id") or "")
    return "main"


def _harness_id(root: Path, said: str) -> str:
    """The harness folder a model means: people and models write "Codex" for codex."""
    known = {str(item["id"]): str(item.get("name") or item["id"]) for item in load_workspace(root).harnesses if not item.get("error")}
    wanted = said.strip().casefold()
    match = next((key for key, name in known.items() if wanted in (key.casefold(), name.casefold())), None)
    if match is None:
        raise CommandError("unknown_harness", f"There is no harness {said!r}. Use one of: {', '.join(sorted(known))}")
    return match


def _worktree_stat(run_dir: Path) -> str:
    work = run_dir / "work"
    if not (work / ".git").exists():
        return ""
    proc = subprocess.run(
        ["git", "-C", str(work), "status", "--short"],
        capture_output=True, text=True, timeout=10,
    )
    return proc.stdout.strip() if proc.returncode == 0 else ""


def _read_run_record(home: Path, run_id: str) -> tuple[Path | None, dict[str, Any] | None]:
    for descriptor in home.glob(f"Agents/*/runs/{run_id}/run.json"):
        try:
            data = json.loads(descriptor.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return descriptor.parent, data
        except (OSError, ValueError):
            continue
    return None, None


def create_tools(
    home: Path,
    store: Any,
    *,
    harness: Any,
    chat: Any,
    agent_cmds_getter: Callable[[], dict[str, Callable[[dict[str, Any]], Any]]],
    run_tokens: Any = None,
    cards: Any = None,
) -> tuple[Callable[..., Any], ...]:
    root = Path(home).expanduser().resolve()

    async def agent_list() -> str:
        """List all workspace folder agents with their harness, model, project/folder scope, and current status."""
        cmds = agent_cmds_getter()
        if "agents.list" in cmds:
            res = cmds["agents.list"]({})
            if asyncio.iscoroutine(res):
                res = await res
            agents = res.get("agents", []) if isinstance(res, dict) else []
        else:
            agents = load_workspace(root).agents
        compact = [{
            "id": a.get("id"),
            "name": a.get("name"),
            "description": a.get("description", ""),
            "harness": a.get("harness"),
            "model": a.get("model"),
            "project": a.get("project"),
            "scope": a.get("scope") or {},
            "status": a.get("status", "idle"),
            "archived": bool(a.get("archived")),
        } for a in agents if not a.get("error")]
        return json.dumps({"count": len(compact), "agents": compact}, ensure_ascii=False)

    agent_list.__name__ = agent_list.__qualname__ = "agent.list"

    async def agent_spawn(
        name: Annotated[str, Field(description="Short display name; it must not be taken yet")],
        role: Annotated[str, Field(description="What the agent is for, one or two sentences; it becomes its instructions")],
        harness_id: Annotated[str, Field(description="What runs the agent: codex (OpenAI Codex), claude-code, gemini-cli or deepagents (Tandem's own, the default). Use the one the user names")] = "deepagents",
        project: Annotated[str, Field(description="Project id from workspace_list_projects the agent may read. Leave out if none was named")] = "",
        folder: Annotated[str, Field(description="Absolute path of a code folder outside the projects it works in. Not together with project")] = "",
        worktree: Annotated[bool, Field(description="Work on a separate Git copy of the folder instead of the folder itself")] = False,
        model: Annotated[str, Field(description="Model id as provider:model, only if the user names one. Otherwise leave it out")] = "",
        network: Annotated[bool, Field(description="Internet access, only if the user asked for it (requires owner approval)")] = False,
        terminal: Annotated[bool, Field(description="Shell commands, only if the user asked for them (requires owner approval)")] = False,
        task: Annotated[str, Field(description="First task, started right away. Leave out to only create the agent")] = "",
        write_mode: Annotated[str, Field(description="folder: may write in the whole project or folder. research_only: only in its research folder. Leave out for the safe default")] = "",
    ) -> str:
        """Create a new agent that appears in the app's sidebar, run by Codex, Claude Code, Gemini CLI or Tandem itself, and optionally start its first task."""
        depth = _run_depth(harness, CURRENT_RUN.get())
        if depth >= 2:
            raise CommandError("depth_limit", "Maximum subagent nesting depth (2) reached")
        confined, caller_scope, _ = _caller_context(root, store, harness, run_tokens)
        if confined:
            _check_spawn_scope(
                root,
                store,
                harness,
                caller_scope,
                project=project,
                folder=folder,
                worktree=worktree,
                network=network,
                terminal=terminal,
                write_mode=write_mode,
            )
        if spawn_needs_approval({"network": network, "terminal": terminal}):
            if not SPAWN_APPROVED.get() and not _has_approved_spawn_card(cards):
                raise CommandError("approval_required", "Creating an agent with network or terminal access requires owner approval")
        cmds = agent_cmds_getter()
        create_fn = cmds.get("agents.create")
        if create_fn is None:
            raise CommandError("unavailable", "agents.create command is not wired")
        payload: dict[str, Any] = {
            "name": name,
            "role": role,
            "harness": _harness_id(root, harness_id or "deepagents"),
            "network": bool(network),
            "terminal": bool(terminal),
        }
        if not model and payload["harness"] == "deepagents":
            configured = getattr(harness, "default_model", None)
            configured = configured({"id": "main"}) if callable(configured) else configured
            model = (configured.get("model") if isinstance(configured, dict) else configured) or ""
        if model:
            payload["model"] = model
        if project:
            payload["project"] = project
        if folder:
            payload["folder"] = folder
        if worktree:
            payload["worktree"] = True
        if write_mode:
            payload["write_mode"] = write_mode
        try:
            created = create_fn(payload)
            if asyncio.iscoroutine(created):
                created = await created
        except CommandError as error:
            if error.code == "harness_missing" and error.data.get("install"):
                raise CommandError(error.code, f"{error}. The user can install it with: {error.data['install']}", **error.data) from None
            raise
        agent_id = created["id"]
        result: dict[str, Any] = {"ok": True, "agent_id": agent_id, "created": created}
        if task and task.strip():
            started = await chat.send({"agent": agent_id, "text": task.strip(), "via": "agent"})
            run_id = started["runId"]
            run = harness.runs.get(run_id)
            if run is not None:
                run.overrides["spawn_depth"] = depth + 1
            result["run_id"] = run_id
            result["status"] = run.state if run is not None else "running"
        return json.dumps(result, ensure_ascii=False)

    agent_spawn.__name__ = agent_spawn.__qualname__ = "agent.spawn"

    async def agent_run_task(agent_id: str, task: str, wait_seconds: int = 0) -> str:
        """Start a task on an existing folder agent. Set wait_seconds (0-120) to wait for quick tasks to finish."""
        depth = _run_depth(harness, CURRENT_RUN.get())
        if depth >= 2:
            raise CommandError("depth_limit", "Maximum subagent nesting depth (2) reached")
        confined, caller_scope, _ = _caller_context(root, store, harness, run_tokens)
        if confined:
            _check_dispatch_scope(root, store, harness, caller_scope, agent_id)
        started = await chat.send({"agent": agent_id, "text": task.strip(), "via": "agent"})
        run_id = started["runId"]
        run = harness.runs.get(run_id)
        if run is not None:
            run.overrides["spawn_depth"] = depth + 1
        wait_cap = max(0, min(120, int(wait_seconds or 0)))
        if wait_cap > 0 and run is not None and run._task is not None:
            try:
                await asyncio.wait_for(asyncio.shield(run._task), timeout=wait_cap)
            except asyncio.TimeoutError:
                pass
        state = run.state if run is not None else "running"
        out: dict[str, Any] = {"ok": True, "agent_id": agent_id, "run_id": run_id, "status": state}
        if run is not None and run.last_result is not None:
            out["result"] = run.last_result
        return json.dumps(out, ensure_ascii=False)

    agent_run_task.__name__ = agent_run_task.__qualname__ = "agent.run_task"

    async def agent_status(run_id: str) -> str:
        """Check the current status, progress note, pending approval, or error of a spawned agent run."""
        run = harness.runs.get(run_id)
        store_row = next(iter(store.read({"entity": "run", "id": run_id})), None) if store is not None else None
        run_dir, saved = _read_run_record(root, run_id)
        if run is None and store_row is None and saved is None:
            raise CommandError("not_found", f"No run {run_id}")
        status = run.state if run is not None else (saved.get("state") if saved else store_row.get("status"))
        info: dict[str, Any] = {
            "run_id": run_id,
            "agent": run.agent.get("id") if run is not None else (saved.get("agent") if saved else store_row.get("agent")),
            "status": status,
            "pct": store_row.get("pct") if store_row else (100 if status in {"done", "failed", "cancelled"} else 0),
            "note": store_row.get("note") if store_row else "",
            "ask": run.ask if run is not None else (saved.get("ask") if saved else None),
            "worktree": str(run_dir / "work") if run_dir and (run_dir / "work" / ".git").exists() else "",
        }
        if run is not None and run.last_result is not None:
            info["last_result"] = run.last_result
        return json.dumps(info, ensure_ascii=False)

    agent_status.__name__ = agent_status.__qualname__ = "agent.status"

    async def agent_read_output(run_id: str) -> str:
        """Read the final text output, changed files in the worktree (git status), and deliverables produced by a run."""
        run = harness.runs.get(run_id)
        store_row = next(iter(store.read({"entity": "run", "id": run_id})), None) if store is not None else None
        run_dir, saved = _read_run_record(root, run_id)
        if run is None and store_row is None and saved is None:
            raise CommandError("not_found", f"No run {run_id}")
        files: list[str] = []
        if run_dir and (run_dir / "files").is_dir():
            files = sorted(str(p.relative_to(run_dir / "files")) for p in (run_dir / "files").rglob("*") if p.is_file())
        text = ""
        error = ""
        if run is not None and isinstance(run.last_result, dict):
            text = str(run.last_result.get("text") or "")
            error = str(run.last_result.get("error") or "")
        elif store_row is not None:
            text = str(store_row.get("note") or "")
        return json.dumps({
            "run_id": run_id,
            "agent": run.agent.get("id") if run is not None else (saved.get("agent") if saved else store_row.get("agent")),
            "status": run.state if run is not None else (saved.get("state") if saved else store_row.get("status")),
            "text": text,
            "error": error,
            "files": files,
            "worktree": str(run_dir / "work") if run_dir and (run_dir / "work" / ".git").exists() else "",
            "worktree_changes": _worktree_stat(run_dir) if run_dir else "",
        }, ensure_ascii=False)

    agent_read_output.__name__ = agent_read_output.__qualname__ = "agent.read_output"

    async def agent_cancel(run_id: str) -> str:
        """Cancel a running or waiting subagent run."""
        run = harness.runs.get(run_id)
        if run is None:
            try:
                run = await harness.restore(run_id)
            except CommandError as exc:
                raise CommandError("not_found", f"Cannot cancel run {run_id}: {exc}") from None
        await run.cancel()
        return json.dumps({"ok": True, "run_id": run_id, "status": run.state}, ensure_ascii=False)

    agent_cancel.__name__ = agent_cancel.__qualname__ = "agent.cancel"

    return (agent_list, agent_spawn, agent_run_task, agent_status, agent_read_output, agent_cancel)
