"""Thin `tandem` CLI client (Phase 2 M16 + Phase 7 M34):
  - tandem context [--project <slug>] [--json]
  - tandem memory search <query>
  - tandem memory note <text> --source <src>
  - tandem ask <agent> <prompt>
  - tandem run (--agent <id> | --name <name> --harness <h>) --task <task>
  - tandem agent spawn | list | run | status | output | diff | merge | discard | cancel
  - tandem thread new | list | send | read
  - tandem eval run | learn | add | history

Auto-discovers the running local Brain from `~/Tandem/Data/bridge.json` (or `TANDEM_BRAIN_PORT` +
`TANDEM_LAUNCH_TOKEN` / `TANDEM_TOKEN`). Never bypasses Approval-Cards; `sources/` stays read-only.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import time
from typing import Any
import uuid

import httpx
from websockets.sync.client import connect

from tandem_brain.icm import build_context
from tandem_brain.memory import Memory
from tandem_brain.store import Store
from tandem_brain import workspace as ws_mod


def _default_home() -> Path:
    return Path(os.environ.get("TANDEM_HOME") or (Path.home() / "Tandem")).expanduser().resolve()


def _brain_url_and_token(home: Path | None = None) -> tuple[str | None, str | None]:
    port = os.environ.get("TANDEM_BRAIN_PORT")
    token = os.environ.get("TANDEM_LAUNCH_TOKEN") or os.environ.get("TANDEM_TOKEN")
    if port and port.isascii() and port.isdecimal() and len(port) <= 5 and 0 < int(port) < 65536 and token:
        return f"http://127.0.0.1:{port}", token
    ws_home = (home or _default_home()).expanduser().resolve()
    bridge_file = ws_home / "Data" / "bridge.json"
    if bridge_file.is_file():
        try:
            data = json.loads(bridge_file.read_text(encoding="utf-8"))
            b_port = int(data.get("port") or 0)
            b_token = str(data.get("token") or "").strip()
            if 0 < b_port < 65536 and b_token:
                return f"http://127.0.0.1:{b_port}", b_token
        except (OSError, ValueError, TypeError):
            pass
    return None, None


class _BridgeClient:
    def __init__(self, url: str, token: str):
        self.url = url
        self.token = token
        self._ws = None

    def __enter__(self) -> _BridgeClient:
        self._ws = connect(self.url.replace("http://", "ws://", 1) + "/bridge", proxy=None, open_timeout=5, close_timeout=2)
        self._ws.send(json.dumps({"token": self.token}))
        return self

    def __exit__(self, *exc: Any) -> None:
        if self._ws is not None:
            try:
                self._ws.close()
            except Exception:
                pass
            self._ws = None

    def request(self, cmd: str, timeout: float = 60.0, **args: Any) -> Any:
        assert self._ws is not None
        ident = uuid.uuid4().hex
        self._ws.send(json.dumps({"id": ident, "cmd": cmd, "args": args}))
        end = time.monotonic() + timeout
        while True:
            rem = max(0.05, end - time.monotonic())
            raw = self._ws.recv(timeout=rem)
            msg = json.loads(raw)
            if msg.get("id") != ident:
                continue
            if not msg.get("ok"):
                err = msg.get("error") or {}
                raise ValueError(err.get("message") or f"{cmd} failed")
            return msg.get("result")

    def wait_for_run(self, run_id: str, timeout: float = 180.0) -> dict[str, Any]:
        assert self._ws is not None
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            # Check terminal state via store first, then listen briefly for events
            rows = self.request("store.read", entity="run", id=run_id)
            if isinstance(rows, list) and rows:
                row = rows[0]
                if row.get("status") in {"done", "failed", "cancelled", "blocked", "waiting"}:
                    return row
            time.sleep(0.5)
        return {"id": run_id, "status": "running", "note": "Timed out waiting for run completion"}


def _launch(url: str, token: str, ns: argparse.Namespace) -> dict[str, Any]:
    """Use the same authenticated commands, scope and approval flow as the sidebar."""
    with _BridgeClient(url, token) as client:
        if ns.agent:
            agent = ns.agent
        else:
            if ns.harness != "deepagents":
                status = client.request("harness.detect", name=ns.harness)
                if not status.get("ver") or status.get("signedIn") is False:
                    raise ValueError("Check CLI installation and sign-in under Settings → Models")
            created = client.request(
                "agents.create",
                name=ns.name,
                harness=ns.harness,
                role=ns.role,
                project=ns.project,
                model=ns.model,
            )
            agent = created["id"]
        run = client.request("chat.send", agent=agent, text=ns.task, via="cli")
        return {"agent": agent, "runId": run["runId"]}


def _handle_agent_cmd(ns: argparse.Namespace, url: str | None, token: str | None, ws_home: Path) -> tuple[int, str]:
    from websockets.exceptions import WebSocketException

    if not url or not token:
        return 2, json.dumps({"error": "brain_offline", "message": "Tandem Brain offline. Start Tandem.app or set TANDEM_BRAIN_PORT + TANDEM_TOKEN."})
    try:
        with _BridgeClient(url, token) as client:
            sub = ns.agent_cmd
            if sub == "list":
                rows = client.request("store.read", entity="agent") or []
                by_id: dict[str, dict[str, Any]] = {str(r["id"]): r for r in rows if isinstance(r, dict) and r.get("id")}
                try:
                    for item in ws_mod.load(ws_home).agents:
                        aid = str(item.get("id") or "")
                        if aid and not item.get("error"):
                            by_id.setdefault(aid, item)
                except Exception:
                    pass
                agents = sorted(by_id.values(), key=lambda a: (0 if a.get("id") == "main" else 1, str(a.get("name") or a.get("id") or "").casefold()))
                if ns.as_json:
                    return 0, json.dumps({"count": len(agents), "agents": agents}, indent=2, ensure_ascii=False)
                lines = [
                    f"{str(a.get('id') or ''):<18} {str(a.get('name') or ''):<24} {str(a.get('harness') or 'deepagents'):<13} {str(a.get('model') or '')}"
                    + (" [archived]" if a.get("archived") else "")
                    for a in agents
                ]
                return 0, "\n".join(lines) if lines else "(no agents)"

            if sub == "spawn":
                payload: dict[str, Any] = {
                    "name": ns.name,
                    "role": ns.role,
                    "harness": ns.harness,
                }
                if ns.project:
                    payload["project"] = ns.project
                if ns.folder:
                    payload["folder"] = ns.folder
                if ns.model:
                    payload["model"] = ns.model
                if ns.worktree:
                    payload["worktree"] = True
                if ns.sandbox:
                    payload["sandbox"] = ns.sandbox
                if ns.network:
                    payload["network"] = True
                if ns.terminal:
                    payload["terminal"] = True
                created = client.request("agents.create", **payload)
                result: dict[str, Any] = {"ok": True, "agent": created}
                if ns.task and ns.task.strip():
                    sent = client.request("chat.send", agent=created["id"], text=ns.task.strip(), via="cli")
                    result["runId"] = sent.get("runId")
                    result["threadId"] = sent.get("threadId")
                    if ns.wait and sent.get("runId"):
                        result["run"] = client.wait_for_run(sent["runId"])
                return 0, json.dumps(result, indent=2, ensure_ascii=False)

            if sub == "run":
                task_text = " ".join(ns.task).strip()
                if not task_text:
                    return 2, "Task text is required."
                args: dict[str, Any] = {"agent": ns.agent, "text": task_text, "via": "cli"}
                if ns.thread:
                    args["threadId"] = ns.thread
                sent = client.request("chat.send", **args)
                out: dict[str, Any] = {"ok": True, "agent": ns.agent, **sent}
                if ns.wait and sent.get("runId"):
                    out["run"] = client.wait_for_run(sent["runId"])
                return 0, json.dumps(out, indent=2, ensure_ascii=False)

            if sub == "status":
                rows = client.request("store.read", entity="run", id=ns.run_id)
                if not rows:
                    return 1, json.dumps({"error": "not_found", "runId": ns.run_id})
                return 0, json.dumps(rows[0], indent=2, ensure_ascii=False)

            if sub == "output":
                rows = client.request("store.read", entity="run", id=ns.run_id)
                if not rows:
                    return 1, json.dumps({"error": "not_found", "runId": ns.run_id})
                run = rows[0]
                msgs = [m for m in (client.request("store.read", entity="message") or []) if m.get("agent") == run.get("agent")]
                last_reply = next((m for m in reversed(msgs) if m.get("who") != "me"), None)
                return 0, json.dumps({"run": run, "lastMessage": last_reply}, indent=2, ensure_ascii=False)

            if sub == "diff":
                res = client.request("runs.diff", runId=ns.run_id)
                return 0, json.dumps(res, indent=2, ensure_ascii=False)

            if sub == "merge":
                res = client.request("runs.merge_worktree", runId=ns.run_id, confirmed=True, commitMessage=ns.message or "")
                return 0, json.dumps(res, indent=2, ensure_ascii=False)

            if sub == "discard":
                res = client.request("runs.discard_worktree", runId=ns.run_id)
                return 0, json.dumps(res, indent=2, ensure_ascii=False)

            if sub == "cancel":
                res = client.request("runs.cancel", runId=ns.run_id)
                return 0, json.dumps(res, indent=2, ensure_ascii=False)
    except ValueError as exc:
        return 2, str(exc)
    except (OSError, WebSocketException) as exc:
        return 2, f"Bridge error: {exc}"
    return 1, "Unknown agent subcommand"


def _handle_thread_cmd(ns: argparse.Namespace, url: str | None, token: str | None) -> tuple[int, str]:
    from websockets.exceptions import WebSocketException

    if not url or not token:
        return 2, json.dumps({"error": "brain_offline", "message": "Tandem Brain offline. Start Tandem.app or set TANDEM_BRAIN_PORT + TANDEM_TOKEN."})
    try:
        with _BridgeClient(url, token) as client:
            sub = ns.thread_cmd
            if sub == "list":
                res = client.request("chat.threads_list", agent=ns.agent)
                if ns.as_json:
                    return 0, json.dumps(res, indent=2, ensure_ascii=False)
                active = res.get("activeThreadId")
                lines = [
                    f"{'*' if t.get('id') == active else ' '} {t.get('id'):<26} {t.get('title', ''):<40} {t.get('updated_at', '')}"
                    for t in (res.get("threads") or [])
                ]
                return 0, "\n".join(lines) if lines else "(no threads)"

            if sub == "new":
                args: dict[str, Any] = {"agent": ns.agent, "title": ns.title or "Neuer Thread", "switch": True}
                if ns.folder:
                    args["folder"] = ns.folder
                created = client.request("chat.thread_create", **args)
                out: dict[str, Any] = {**created}
                if ns.task and ns.task.strip():
                    tid = created["thread"]["id"]
                    sent = client.request("chat.send", agent=ns.agent, text=ns.task.strip(), threadId=tid, via="cli")
                    out["runId"] = sent.get("runId")
                    if ns.wait and sent.get("runId"):
                        out["run"] = client.wait_for_run(sent["runId"])
                return 0, json.dumps(out, indent=2, ensure_ascii=False)

            if sub == "send":
                msg_text = " ".join(ns.message).strip()
                if not msg_text:
                    return 2, "Message text is required."
                sent = client.request("chat.send", agent=ns.agent, text=msg_text, threadId=ns.thread_id, via="cli")
                out = {"ok": True, "agent": ns.agent, "threadId": ns.thread_id, **sent}
                if ns.wait and sent.get("runId"):
                    out["run"] = client.wait_for_run(sent["runId"])
                return 0, json.dumps(out, indent=2, ensure_ascii=False)

            if sub == "read":
                res = client.request("chat.thread_messages", agent=ns.agent, threadId=ns.thread_id)
                msgs = list(res.get("messages") or [])[-max(1, int(ns.limit or 30)):]
                return 0, json.dumps({"agent": ns.agent, "threadId": ns.thread_id, "count": len(msgs), "messages": msgs}, indent=2, ensure_ascii=False)
    except ValueError as exc:
        return 2, str(exc)
    except (OSError, WebSocketException) as exc:
        return 2, f"Bridge error: {exc}"
    return 1, "Unknown thread subcommand"


def _handle_eval_cmd(ns: argparse.Namespace, url: str | None, token: str | None, ws_home: Path) -> tuple[int, str]:
    from websockets.exceptions import WebSocketException

    from tandem_brain.errors import CommandError
    from tandem_brain.evals import benchmark

    if ns.eval_cmd == "learn":
        new = benchmark.learn(ws_home)
        waiting = [f"{key}  {item['failed']}\n  {' '.join(item['prompt'].split())[:160]}" for key, item in benchmark.open_cases(ws_home).items()]
        return 0, "\n".join([f"{len(new)} new. Say which tool is right: tandem eval add --from <id> --tool <name>", *waiting]) if waiting else "No new failures."
    if ns.eval_cmd == "history":
        return 0, "\n".join(benchmark.line(entry) for entry in benchmark.history(ws_home)[-20:]) or "No results yet."
    try:
        if ns.eval_cmd == "add":
            return 0, benchmark.add(ws_home, prompt=" ".join(ns.prompt), learned=ns.learned, tools=ns.tool, never=ns.never)
        if not url or not token:
            return 2, "Tandem is not running. Start the app first: the benchmark uses its model."
        with _BridgeClient(url, token) as client:
            entry = client.request("evals.run", timeout=3600.0, **({"model": ns.model} if ns.model else {}))
        return (0 if entry["ok"] else 1), benchmark.report(entry)
    except (CommandError, ValueError) as error:
        return 2, str(error)
    except (OSError, WebSocketException):
        return 2, "The connection to Tandem was interrupted. Check `tandem eval history` before starting again."


def run_cli(argv: list[str] | None = None, *, home: Path | None = None) -> tuple[int, str]:
    parser = argparse.ArgumentParser(prog="tandem", description="Tandem local workspace CLI")
    parser.add_argument("--home", default=None, help="Path to Tandem workspace (defaults to $TANDEM_HOME or ~/Tandem)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_ctx = sub.add_parser("context", help="Print assembled 4-layer ICM context for an agent or project")
    p_ctx.add_argument("--project", default=None, help="Optional project slug under Projekte/")
    p_ctx.add_argument("--folder", default=None, help="Optional explicit folder path")
    p_ctx.add_argument("--task", default=None, help="Optional task hint for selective skill & context ranking")
    p_ctx.add_argument("--budget", type=int, default=8000, help="Approximate token budget (default: 8000, 0 = unlimited)")
    p_ctx.add_argument("--no-deliverables", action="store_true", help="Exclude deliverables/, research/, sources/ index")
    p_ctx.add_argument("--attach-thread", default=None, help="Optional persistent threadId to attach this context to")
    p_ctx.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON instead of Markdown")

    p_mem = sub.add_parser("memory", help="Search or append to canonical Tandem Memory")
    mem_sub = p_mem.add_subparsers(dest="mem_cmd", required=True)
    p_ms = mem_sub.add_parser("search", help="Search Memory/buffer.md and Memory/topics/")
    p_ms.add_argument("query", nargs="+")
    p_mn = mem_sub.add_parser("note", help="Append a cited note to Memory/buffer.md")
    p_mn.add_argument("text", nargs="+")
    p_mn.add_argument("--source", required=True, help="Citation source (e.g. cli:claude)")

    p_eval = sub.add_parser("eval", help="Measure how well Tandem picks its tools and learn from its failures")
    eval_sub = p_eval.add_subparsers(dest="eval_cmd", required=True)
    p_eval_run = eval_sub.add_parser("run", help="Run the benchmark in the running app and compare with the best result (uses your model)")
    p_eval_run.add_argument("--model", help="provider:model instead of Tandem's own")
    eval_sub.add_parser("learn", help="Collect failed tool calls of real chats")
    p_eval_add = eval_sub.add_parser("add", help="Say which tool is right for a request or a learned failure")
    p_eval_add.add_argument("prompt", nargs="*")
    p_eval_add.add_argument("--from", dest="learned", metavar="ID")
    p_eval_add.add_argument("--tool", action="append", required=True)
    p_eval_add.add_argument("--never", action="append", default=[])
    eval_sub.add_parser("history", help="Show the last results")

    p_ask = sub.add_parser("ask", help="Run a prompt through a Tandem workspace agent via the local Brain")
    p_ask.add_argument("agent", help="Workspace agent id (e.g. main)")
    p_ask.add_argument("prompt", nargs="+", help="Prompt text")

    job = sub.add_parser("run", help="Start a background task in the workspace sidebar")
    target = job.add_mutually_exclusive_group(required=True)
    target.add_argument("--agent", help="Existing workspace agent ID")
    target.add_argument("--name", help="Create a new folder agent")
    job.add_argument("--harness", choices=["claude-code", "codex", "gemini-cli", "deepagents"])
    job.add_argument("--project")
    job.add_argument("--model")
    job.add_argument("--role", default="Workspace assistant")
    job.add_argument("--task", required=True)

    # Phase 7 M34: `tandem agent ...`
    p_ag = sub.add_parser("agent", help="Spawn, list, run and manage Tandem workspace agents")
    ag_sub = p_ag.add_subparsers(dest="agent_cmd", required=True)

    p_ag_list = ag_sub.add_parser("list", help="List workspace agents")
    p_ag_list.add_argument("--json", action="store_true", dest="as_json")

    p_ag_spawn = ag_sub.add_parser("spawn", help="Create a new agent (folder/worktree/permissions) and optionally run a first task")
    p_ag_spawn.add_argument("--name", required=True)
    p_ag_spawn.add_argument("--role", default="Workspace assistant")
    p_ag_spawn.add_argument("--harness", default="deepagents", choices=["claude-code", "codex", "gemini-cli", "deepagents"])
    p_ag_spawn.add_argument("--project", default=None)
    p_ag_spawn.add_argument("--folder", default=None)
    p_ag_spawn.add_argument("--model", default=None)
    p_ag_spawn.add_argument("--worktree", action="store_true")
    p_ag_spawn.add_argument("--sandbox", default="seatbelt", choices=["seatbelt", "worktree", "direct"], help="OS sandbox mode for coding agents")
    p_ag_spawn.add_argument("--network", action="store_true")
    p_ag_spawn.add_argument("--terminal", action="store_true")
    p_ag_spawn.add_argument("--task", default=None)
    p_ag_spawn.add_argument("--wait", action="store_true")

    p_ag_run = ag_sub.add_parser("run", help="Send a task to an existing agent")
    p_ag_run.add_argument("agent")
    p_ag_run.add_argument("task", nargs="+")
    p_ag_run.add_argument("--thread", default=None)
    p_ag_run.add_argument("--wait", action="store_true")

    for simple_name, help_txt in (
        ("status", "Show run status"),
        ("output", "Show run status and latest agent message"),
        ("diff", "Show git diff of a run's worktree"),
        ("discard", "Discard a run's git worktree"),
        ("cancel", "Cancel a running task"),
    ):
        ps = ag_sub.add_parser(simple_name, help=help_txt)
        ps.add_argument("run_id")

    p_ag_merge = ag_sub.add_parser("merge", help="Merge a run's worktree branch back into its repo")
    p_ag_merge.add_argument("run_id")
    p_ag_merge.add_argument("--message", default=None)

    # Phase 7 M34: `tandem thread ...`
    p_th = sub.add_parser("thread", help="Create, list, send to and read persistent agent threads")
    th_sub = p_th.add_subparsers(dest="thread_cmd", required=True)

    p_th_list = th_sub.add_parser("list", help="List threads for an agent")
    p_th_list.add_argument("agent")
    p_th_list.add_argument("--json", action="store_true", dest="as_json")

    p_th_new = th_sub.add_parser("new", help="Create a new persistent thread for an agent")
    p_th_new.add_argument("agent")
    p_th_new.add_argument("--title", default=None)
    p_th_new.add_argument("--folder", default=None)
    p_th_new.add_argument("--task", default=None)
    p_th_new.add_argument("--wait", action="store_true")

    p_th_send = th_sub.add_parser("send", help="Send a message into a specific thread")
    p_th_send.add_argument("thread_id")
    p_th_send.add_argument("message", nargs="+")
    p_th_send.add_argument("--agent", default="main")
    p_th_send.add_argument("--wait", action="store_true")

    p_th_read = th_sub.add_parser("read", help="Read recent messages of a thread")
    p_th_read.add_argument("thread_id")
    p_th_read.add_argument("--agent", default="main")
    p_th_read.add_argument("--limit", type=int, default=30)

    p_fit = sub.add_parser("fitness", help="Fitness maintenance commands")
    fit_sub = p_fit.add_subparsers(dest="fitness_cmd", required=True)
    p_fit_clean = fit_sub.add_parser("cleanup", help="Remove 0-min rest days and duplicate workouts")
    p_fit_clean.add_argument("--apply", action="store_true", help="Delete matching rows (default: dry-run)")

    p_proj = sub.add_parser("project", help="Project onboarding commands")
    proj_sub = p_proj.add_subparsers(dest="project_cmd", required=True)
    p_proj_ob = proj_sub.add_parser("onboard", help="Create project folder with AGENTS.md and CLAUDE.md (@AGENTS.md)")
    p_proj_ob.add_argument("name")
    p_proj_ob.add_argument("--type", dest="project_type", default="code", choices=["code", "client", "research", "personal"])
    p_proj_ob.add_argument("--goal", default="")
    p_proj_ob.add_argument("--dirs", default="", help="Comma-separated subfolders (default: sources,research,notes)")
    p_proj_ob.add_argument("--no-claude-import", action="store_true")
    p_proj_ob.add_argument("--dry-run", action="store_true")
    p_proj_ob.add_argument("--force", action="store_true")

    ns = parser.parse_args(argv)
    ws_home = Path(ns.home).expanduser().resolve() if ns.home else (home or _default_home())

    if ns.command == "fitness" and ns.fitness_cmd == "cleanup":
        from tandem_brain.fitness import cleanup_workouts
        db_path = ws_home / "Data" / "tandem.db"
        if not db_path.is_file():
            return 2, json.dumps({"error": "db_not_found", "path": str(db_path)})
        store = Store(db_path)
        try:
            report = cleanup_workouts(store, apply=bool(ns.apply))
        finally:
            store.close()
        return 0, json.dumps(report, indent=2, ensure_ascii=False)

    if ns.command == "project" and ns.project_cmd == "onboard":
        from tandem_brain.workspace.project_onboarding import apply_onboarding, plan_project
        dirs = [d.strip() for d in ns.dirs.split(",") if d.strip()] if ns.dirs else None
        plan = plan_project(
            ws_home,
            ns.name,
            project_type=ns.project_type,
            goal=ns.goal,
            dirs=dirs,
            include_claude_import=not ns.no_claude_import,
        )
        if ns.dry_run:
            return 0, json.dumps({k: v for k, v in plan.items() if k != "files"} | {"files": list(plan["files"].keys())}, indent=2, ensure_ascii=False)
        db_path = ws_home / "Data" / "tandem.db"
        store = Store(db_path) if db_path.is_file() else None
        try:
            result = apply_onboarding(ws_home, store, plan, force=bool(ns.force))
        finally:
            if store is not None:
                store.close()
        return 0, json.dumps(result, indent=2, ensure_ascii=False)

    if ns.command == "context":
        db_path = ws_home / "Data" / "tandem.db"
        store = Store(db_path) if db_path.is_file() else None
        try:
            ctx = build_context(
                ws_home,
                project=ns.project,
                folder=ns.folder,
                task=ns.task,
                budget_tokens=int(ns.budget or 0),
                include_deliverables=not bool(ns.no_deliverables),
                store=store,
            )
        finally:
            if store is not None:
                store.close()
        if ns.attach_thread:
            url, token = _brain_url_and_token(ws_home)
            if url and token:
                with _BridgeClient(url, token) as client:
                    client.request("chat.send", agent="main", threadId=ns.attach_thread, text=f"Project context attached ({ctx.get('project') or ns.folder}):\n\n{ctx['text']}", via="cli")
        return 0, (json.dumps(ctx, indent=2, ensure_ascii=False) if ns.as_json else ctx["text"])

    url, token = _brain_url_and_token(ws_home)
    if ns.command == "agent":
        return _handle_agent_cmd(ns, url, token, ws_home)
    if ns.command == "thread":
        return _handle_thread_cmd(ns, url, token)
    if ns.command == "eval":
        return _handle_eval_cmd(ns, url, token, ws_home)

    if ns.command == "run":
        from websockets.exceptions import WebSocketException
        if not url or not token:
            return 2, "Brain offline. Set TANDEM_BRAIN_PORT and TANDEM_TOKEN."
        if not ns.task.strip() or (ns.name is not None and (not ns.name.strip() or not ns.harness)) or (ns.agent and (ns.harness or ns.model or ns.project)):
            return 2, "Choose an existing agent or a new name and harness, and provide a task."
        try:
            return 0, json.dumps(_launch(url, token, ns))
        except ValueError as exc:
            return 2, str(exc)
        except (OSError, WebSocketException):
            return 2, "Bridge interrupted. Check the sidebar before starting another run."

    if ns.command == "memory":
        if ns.mem_cmd == "search":
            query = " ".join(ns.query).strip()
            if url and token:
                r = httpx.get(f"{url}/memory/recall", params={"q": query}, headers={"Authorization": f"Bearer {token}"}, timeout=10.0)
                r.raise_for_status()
                return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)
            mem = Memory(ws_home)
            return 0, json.dumps({"results": mem.recall(query)}, indent=2, ensure_ascii=False)

        if ns.mem_cmd == "note":
            text = " ".join(ns.text).strip()
            if url and token:
                r = httpx.post(f"{url}/memory/note", json={"text": text, "source": ns.source}, headers={"Authorization": f"Bearer {token}"}, timeout=10.0)
                r.raise_for_status()
                return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)
            mem = Memory(ws_home)
            ident = mem.note(text, ns.source)
            return 0, json.dumps({"id": ident}, indent=2, ensure_ascii=False)

    if ns.command == "ask":
        prompt_text = " ".join(ns.prompt).strip()
        if not url or not token:
            return 2, json.dumps({"error": "brain_offline", "message": "tandem ask requires a running local Brain (TANDEM_BRAIN_PORT + TANDEM_LAUNCH_TOKEN)"})
        r = httpx.post(
            f"{url}/voice/chat",
            json={"agent": ns.agent, "text": prompt_text, "via": "cli"},
            headers={"Authorization": f"Bearer {token}"},
            timeout=120.0,
        )
        r.raise_for_status()
        return 0, json.dumps(r.json(), indent=2, ensure_ascii=False)

    return 1, "Unknown command"


def main(argv: list[str] | None = None) -> None:
    code, out = run_cli(argv)
    if out:
        print(out)
    raise SystemExit(code)


if __name__ == "__main__":
    main()
