"""Start, persist and resume folder-backed harness runs (CONTRACTS §5, §7)."""

from __future__ import annotations

import asyncio
import inspect
import json
import re
import subprocess
import uuid
from collections.abc import AsyncIterator, Callable, Iterable, Mapping, Sequence
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from tandem_brain.approval import OFFERED, ApprovedCall
from tandem_brain.briefing import prompt_block
from tandem_brain.errors import CommandError
from tandem_brain.folders import config_file
from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.harness.fs_tools import run_tool_names
from tandem_brain import workspace
from tandem_brain.server.run_tokens import RunTokens


def _now() -> datetime:
    return datetime.now().astimezone()


class Run:
    def __init__(self, manager: Harness, run_id: str, folder: Path, agent: dict[str, Any], task: str, adapter: Any, *, state: str = "running", ask: dict[str, Any] | None = None, max_steps: int | None = None, scope: Any = None):
        self.manager, self.id, self.folder = manager, run_id, folder
        self.agent, self.task, self.adapter = agent, task, adapter
        self.state, self.ask = state, ask
        self.scope = scope if scope is not None else getattr(adapter, "scope", None)
        self.max_steps = int(max_steps) if max_steps is not None and int(max_steps) > 0 else None
        self.steps_count = 0
        self.last_result: dict[str, Any] | None = None
        self.overrides: dict[str, Any] = {}  # model/scope/thread_id given to start() for this run only; kept across a restart
        self._queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        self._task: asyncio.Task[None] | None = None

    def _save(self) -> None:
        data = {"id": self.id, "agent": self.agent["id"], "task": self.task, "state": self.state, "ask": self.ask}
        if self.overrides:
            data["overrides"] = self.overrides
        (self.folder / "run.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        self.manager._state_changed(self)

    def launch(self, resume: dict[str, Any] | None = None, approval: ApprovedCall | None = None) -> None:
        self.state = "running"
        self._save()
        self._task = asyncio.create_task(self._drive(resume, approval))
        if approval is not None:
            self._task.add_done_callback(lambda _task: self._close(approval))

    def _close(self, approval: ApprovedCall) -> None:
        """Nobody may wait for a call that will not come any more. An adapter that does not report its approved call
        counts as before: by how the run went on."""
        if approval.taken or approval.repeatable or self.state == "cancelled":
            approval.settle(error=asyncio.CancelledError())
        else:
            result = self.last_result or {}
            approval.settle(str(result.get("error") or result.get("text") or self.state), failed=self.state == "failed")

    async def _drive(self, resume: dict[str, Any] | None, approval: ApprovedCall | None = None) -> None:
        CURRENT_RUN.set(self.id)
        OFFERED.set(approval)
        try:
            async for event in self.adapter.events(self.task, self.id, resume=resume):
                kind = event.get("kind")
                if kind == "step":
                    ev_data = event.get("data") if isinstance(event.get("data"), dict) else {}
                    if ev_data.get("status") not in {"done", "failed"}:
                        self.steps_count += 1
                        if self.max_steps is not None and self.steps_count > self.max_steps:
                            raise RuntimeError(f"Stopped after reaching the safety limit of {self.max_steps} tool steps.")
                if kind == "ask":
                    self.ask = event["data"]
                    self.state = "waiting"
                    self._save()
                    emitted = {"runId": self.id, "agent": self.agent["id"], **event}
                    await self._queue.put(emitted)
                    await self.manager._write_event(emitted)
                    return
                emitted = {"runId": self.id, "agent": self.agent["id"], **event}
                await self._queue.put(emitted)
                await self.manager._write_event(emitted)
                if kind == "result":
                    self.last_result = event.get("data") if isinstance(event.get("data"), dict) else {"text": str(event.get("data") or "")}
                    self.state = "done"
                    self.ask = None
                    self._save()
        except asyncio.CancelledError:
            self.last_result = {"status": "cancelled"}
            self.state = "cancelled"
            self.ask = None
            self._save()
            ended = {"runId": self.id, "agent": self.agent["id"], "kind": "result", "data": {"status": "cancelled"}}
            await self._queue.put(ended)
            await self.manager._write_event(ended)  # the chat run row and an automation's log row follow it too
            raise
        except Exception as exc:
            self.last_result = {"status": "failed", "error": str(exc)}
            self.state = "failed"
            self.ask = None
            self._save()
            ended = {"runId": self.id, "agent": self.agent["id"], "kind": "result", "data": {"status": "failed", "error": str(exc)}}
            await self._queue.put(ended)
            await self.manager._write_event(ended)
        finally:
            if self.state != "waiting":
                await self._queue.put(None)
                self.manager._revoke_token(self.id)

    async def events(self) -> AsyncIterator[dict[str, Any]]:
        while True:
            event = await self._queue.get()
            if event is None:
                return
            yield event

    async def answer(self, ask_id: str, decision: str | Mapping[str, Any], *, approval: ApprovedCall | None = None) -> None:
        if self.state != "waiting" or not self.ask or self.ask.get("askId") != ask_id:
            raise CommandError("no_pending_ask", f"Run {self.id} has no pending ask {ask_id}")
        if isinstance(decision, str):
            decision = {"type": {"yes": "approve", "no": "reject", "edit": "edit"}.get(decision, "")}
        if decision.get("type") not in {"approve", "reject", "edit", "respond"}:
            raise CommandError("bad_decision", "Answer with yes, no, edit, or respond")
        if decision["type"] == "edit" and "edited_action" not in decision:
            raise CommandError("bad_decision", "An edit answer needs the approved tool's edited_action")
        self.ask = None
        self.launch({"ask_id": ask_id, "decision": dict(decision)}, approval)

    async def cancel(self, *, superseded: bool = False) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        elif self.state not in {"done", "failed", "cancelled"}:
            self.state = "cancelled"
            self.ask = None
            self._save()
            await self._queue.put({"runId": self.id, "agent": self.agent["id"], "kind": "result", "data": {"status": "cancelled"}})
            await self._queue.put(None)
            # A run that was still going reports its own cancellation from _drive; only a waiting one is reported here.
            data = {"status": "cancelled", **({"superseded": True} if superseded else {})}
            await self.manager._write_event({"runId": self.id, "agent": self.agent["id"], "kind": "result", "data": data})
        self.manager._revoke_token(self.id)


class Harness:
    """The brain's harness factory. `adapter_factories` is injectable for tests and future CLI adapters."""

    def __init__(self, root: str | Path, *, models: Any, tools: Sequence[Callable[..., Any]] = (), allowed_tools: Iterable[str] | None = None, default_model: str | Callable[[dict[str, Any]], str | None] | None = None, adapter_factories: Mapping[str, Callable[..., Any]] | None = None, on_event: Callable[[dict[str, Any]], Any] | None = None, run_tokens: RunTokens | None = None, mcp_url: str | None = None, probes: Mapping[str, Any] | None = None, probe_cli=None, store: Any = None, memory: Any = None, cli_approval_enabled: bool = False, max_steps: int | None = None):
        self.root = Path(root).expanduser().resolve()
        self.state_path = self.root / "Data" / "agent-state.db"
        self.models, self.tools, self.allowed_tools, self.default_model = models, tuple(tools), None if allowed_tools is None else frozenset(allowed_tools), default_model
        self.adapter_factories = dict(adapter_factories or {})
        self.on_event = on_event or (lambda _event: None)
        self.probe_cli = probe_cli
        self.store = store
        self.memory = memory
        self.max_steps = int(max_steps) if max_steps is not None and int(max_steps) > 0 else None
        self.cli_approval_enabled = bool(cli_approval_enabled)
        self.run_tokens, self.mcp_url, self.probes = run_tokens or RunTokens(), mcp_url, dict(probes or {})
        self.checkpointer: AsyncSqliteSaver | None = None
        self._saver_context = None
        self.runs: dict[str, Run] = {}
        self._threads_seen: set[str] = set()
        self._run_tokens: dict[str, str] = {}
        # Called with an agent id whenever one of its runs changes state (§18: agents.list status, `changed` agent).
        self.on_state: Callable[[str], Any] | None = None
        self._states: dict[str, str] = {}

    async def open(self) -> Harness:
        from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self._saver_context = AsyncSqliteSaver.from_conn_string(str(self.state_path))
        self.checkpointer = await self._saver_context.__aenter__()
        await self.checkpointer.setup()
        return self

    async def close(self) -> None:
        if self._saver_context is not None:
            await self._saver_context.__aexit__(None, None, None)
            self._saver_context = None
            self.checkpointer = None

    async def __aenter__(self) -> Harness:
        return await self.open()

    async def __aexit__(self, _type, _value, _tb) -> None:
        await self.close()

    def _model_id(self, agent: dict[str, Any]) -> str:
        configured = self.default_model(agent) if callable(self.default_model) else self.default_model
        model = agent.get("model") or (configured.get("model") if isinstance(configured, dict) else configured)
        if not isinstance(model, str) or ":" not in model or not model.strip():
            raise CommandError("model_required", f"Agent {agent['id']} needs a configured provider:model")
        return model

    async def _configured_agent(self, agent: dict[str, Any], snapshot: workspace.Snapshot, *, task: str = "") -> dict[str, Any]:
        configured = self.default_model(agent) if callable(self.default_model) else self.default_model
        profile = configured if isinstance(configured, dict) else {"model": configured}
        selected = dict(agent)
        explicit_model = selected.get("model")
        if not explicit_model and selected["id"] != "main" and selected.get("harness") not in (None, "deepagents"):
            # §18: a spawned CLI agent without a model runs its own harness's default; the role model (which may also
            # pick a harness) is for the main agent and deepagents agents.
            profile = {}
        selected_harness = selected.get("harness") if explicit_model else profile.get("harness") or selected.get("harness")
        model_id = explicit_model or profile.get("model")
        if model_id:
            if not isinstance(model_id, str) or ":" not in model_id:
                raise CommandError("model_required", f"Agent {agent['id']} needs a configured provider:model")
            list_models = getattr(self.models, "list_models", None)
            if callable(list_models):
                models = await list_models()
                model = next((item for item in models if item.get("id") == model_id), None)
                if model is None:
                    raise CommandError("model_unavailable", f"Configured model {model_id} is not available from Senses")
                if model.get("harnessOnly"):
                    # An agent that names its own harness's model keeps it (§18: chosen in agents.create); a role
                    # model only picks the harness, which then runs its own default.
                    keep = explicit_model and model["harnessOnly"] == selected.get("harness")
                    selected_harness = model["harnessOnly"]
                    model_id = model_id if keep else None
        if selected_harness != selected.get("harness"):
            if not any(item["id"] == selected_harness and not item.get("error") for item in snapshot.harnesses):
                raise CommandError("unknown_harness", f"Agent {agent['id']} references an invalid harness {selected_harness}")
            selected["harness"] = selected_harness
        if model_id:
            selected["model"] = model_id
        else:
            selected.pop("model", None)
        selected.pop("_cli_probe", None)
        if self.probe_cli and selected_harness in ("claude-code", "codex"):
            probe = await self.probe_cli(selected_harness)
            if not probe.get("installed"):
                raise CommandError("cli_missing", f"{selected_harness} is not installed")
            if probe.get("signedIn") is not True:
                raise CommandError("cli_login", f"Check {selected_harness} sign-in under Settings → Models")
            selected["_cli_probe"] = probe
        selected["instructions"] = self._instructions(selected, task=task)
        pinned = self._pinned_context(selected, snapshot)
        if pinned:
            selected["instructions"] = "\n\n".join(part for part in (pinned, selected["instructions"]) if part)
        return selected

    def _effective_second_brain(self, snapshot: workspace.Snapshot) -> dict[str, str] | None:
        """Prefer the Store's saved `secondBrain` setting over stale settings.json (T24.1)."""
        saved = self.store.settings_get().get("secondBrain") if self.store is not None else None
        if isinstance(saved, str) and saved.strip():
            root = str(Path(saved.strip()).expanduser().resolve())
            if Path(root).is_dir():
                return {"root": root, "projects": root}
        if isinstance(saved, dict) and isinstance(saved.get("root"), str) and saved["root"].strip():
            resolved: dict[str, str] = {}
            for key in ("root", "raw", "context", "research", "projects", "agents"):
                val = saved.get(key)
                if isinstance(val, str) and val.strip():
                    resolved[key] = str(Path(val.strip()).expanduser().resolve())
            if resolved.get("root") and Path(resolved["root"]).is_dir():
                return resolved
        return snapshot.second_brain

    def _pinned_context(self, agent: dict[str, Any], snapshot: workspace.Snapshot) -> str:
        """The agent's context file (§18, T19.7), read first in every run and only through its scope: a file the
        scope does not reach is left out (agents.set_context asked for a scope_grant card instead)."""
        context = agent.get("context") or []
        context = [context] if isinstance(context, str) else context
        if not isinstance(context, list) or not context or not isinstance(context[0], str):
            return ""
        try:
            scoped = workspace.scope(self.root, agent, self._effective_second_brain(snapshot))
            if scoped.base is None:
                return ""
            content = scoped.read(scoped.base / context[0]).strip()
        except CommandError:
            return ""
        return f"## Pinned context: {context[0]}\n\n{content[:262_144]}" if content else ""

    def _instructions(self, agent: dict[str, Any], *, task: str = "") -> str:
        sections = []
        total = 0

        def append(label: str, path: Path) -> None:
            nonlocal total
            if not path.is_file():
                return
            try:
                content = path.read_text(encoding="utf-8").strip()
            except (OSError, UnicodeError) as error:
                raise CommandError("workspace_context_unreadable", f"Could not read {path.relative_to(self.root)}") from error
            if not content:
                return
            total += len(content.encode("utf-8"))
            if total > 262_144:
                raise CommandError("workspace_context_too_large", "Workspace instructions exceed 256 KiB")
            sections.append(f"## {label}\n\n{content}")

        append("Workspace rules", self.root / "AGENTS.md")
        append("Workspace context", self.root / "CONTEXT.md")
        # T30.2 MemoryMiddleware: inject compact owner profile, active goals, style rules & relevant memory for main
        # (and any agent explicitly granted Memory read access), keeping confined project agents strictly isolated.
        scope_read = (agent.get("scope") or {}).get("read") if isinstance(agent.get("scope"), dict) else ()
        has_memory_scope = agent.get("id") == "main" and not agent.get("sandboxed")
        if not has_memory_scope and isinstance(scope_read, list):
            has_memory_scope = any(str(p).strip().rstrip("/") in {".", "Memory"} for p in scope_read)
        if has_memory_scope and self.memory is not None and hasattr(self.memory, "recall_for_prompt"):
            try:
                mem_block = self.memory.recall_for_prompt(task, max_bytes=6144)
                if mem_block:
                    mem_size = len(mem_block.encode("utf-8"))
                    if total + mem_size <= 262_144:
                        total += mem_size
                        sections.append(f"## Persistent Memory (auto-loaded)\n\n{mem_block}")
            except Exception:
                pass
        skills = self.root / "Skills"
        if skills.is_dir():
            skills_path = skills.resolve()
            for path in sorted((candidate for candidate in skills.glob("*/SKILL.md") if candidate.resolve().is_relative_to(skills_path)), key=lambda item: item.parent.name.casefold()):
                append(f"Skill: {path.parent.name}", path)
        body = agent.get("instructions")
        if isinstance(body, str) and body.strip():
            sections.append(f"## Agent instructions\n\n{body.strip()}")
        # Last, so everything before it stays the same between runs and can be cached.
        if agent.get("id") == "main" and not agent.get("sandboxed") and self.store is not None:
            briefing = prompt_block(self.store, _now().date())
            if briefing:
                sections.append(briefing)
        sections.append(f"## Now\n\n{_now():%A, %Y-%m-%d, %H:%M (%Z, UTC%:z)}")
        return "\n\n".join(sections)

    def _adapter(self, agent: dict[str, Any], harness: dict[str, Any], run_id: str, folder: Path, second_brain: dict[str, str] | None, *, checkpoint_thread_id: str | None = None) -> Any:
        if self.checkpointer is None:
            raise RuntimeError("Harness.open() must be called before starting runs")
        name = harness.get("adapter") or harness["id"]
        factory = self.adapter_factories.get(name)
        if factory is None and name == "deepagents":
            from tandem_brain.harness.adapters.deepagents import DeepAgentsAdapter

            factory = DeepAgentsAdapter
        is_cli = name in {"claude-code", "codex", "gemini-cli", "cli"} or bool(harness.get("command") and harness.get("protocol") in {"jsonl", "text"})
        if factory is None and is_cli:
            from tandem_brain.harness.adapters.cli import CliAdapter

            factory = CliAdapter
        if factory is None:
            raise CommandError("unknown_harness", f"No adapter is installed for {name}")
        scoped = workspace.scope(self.root, agent, second_brain)
        model = self.models.chat_model(self._model_id(agent)) if name == "deepagents" else None
        available = {getattr(tool, "name", getattr(tool, "__name__", "")): tool for tool in self.tools}
        confined = agent["id"] != "main" or agent.get("sandboxed") is True
        if confined:
            available.pop("mcp_list", None)
            available.pop("mcp_call", None)
        requested = agent.get("tools")
        if requested is not None and (not isinstance(requested, list) or not all(isinstance(item, str) for item in requested)):
            raise CommandError("invalid_agent", f"Agent {agent['id']} tools must be a list of names")
        names = set(available) if requested is None else available.keys() & set(requested)
        # §18: the scope decides the file tools (CLI harnesses only; deepagents has its scoped backend), network and
        # terminal tools. The main agent is the user's own assistant and asks before external actions instead (A2 is
        # the rule for the agents it spawns), while still honoring explicit network/terminal disable toggles.
        names = set(run_tool_names({n: available[n] for n in names}, scoped if is_cli else None,
                                   network=scoped.network, terminal=scoped.terminal, confined=confined))
        if not confined:
            if not scoped.network:
                names = {n for n in names if getattr(available[n], "tandem_reach", None) != "network"}
            if not scoped.terminal:
                names = {n for n in names if getattr(available[n], "tandem_reach", None) != "terminal"}
        approvals = set(approval_tools(self.root))
        if not confined and "mcp_call" in names:
            approvals.add("mcp_call")
        if is_cli and not self.cli_approval_enabled:
            # CLI adapters without an approval transport must not receive approval-gated tools.
            names = names - approvals
        if self.allowed_tools is not None:
            names = names & self.allowed_tools
        tools = tuple(available[name] for name in sorted(names))
        tool_names = tuple(getattr(tool, "name", getattr(tool, "__name__", "")) for tool in tools)
        cli = is_cli
        run_token = None
        if cli and harness.get("mcp", True):
            if not self.mcp_url:
                raise CommandError("harness_unavailable", f"{name} needs a brain MCP URL")
            from tandem_brain.safety.policy import PROFILES
            if not confined and scoped.terminal and (scoped.network or scoped.machine_read):
                token_profile = PROFILES["direct"]
            elif scoped.network:
                token_profile = PROFILES["devbox"]
            else:
                token_profile = PROFILES["workspace"]
            run_token = self.run_tokens.mint(
                tool_names,
                scope=scoped,
                run_id=run_id,
                agent_id=agent["id"],
                approval_tools=(approvals & names) if self.cli_approval_enabled else (),
                profile=token_profile,
            )
            self._run_tokens[run_id] = run_token
        try:
            options = {
                "agent": agent, "run_id": run_id, "run_dir": folder, "model": model, "tools": tools,
                "checkpointer": self.checkpointer, "scope": scoped, "approved_tools": approvals,
            }
            if checkpoint_thread_id:
                try:
                    sig = inspect.signature(factory)
                    if "checkpoint_thread_id" in sig.parameters or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
                        options["checkpoint_thread_id"] = checkpoint_thread_id
                except (TypeError, ValueError):
                    pass
            if cli:
                options.update(harness=harness, tool_names=tool_names, mcp_url=self.mcp_url, run_token=run_token, probe=agent.get("_cli_probe") or self.probes.get(agent.get("harness")))
            adapter = factory(**options)
            if getattr(adapter, "scope", None) is None:
                try:
                    adapter.scope = scoped
                except (AttributeError, TypeError):
                    pass
        except Exception:
            self._revoke_token(run_id)
            raise
        return adapter

    def _state_changed(self, run: Run) -> None:
        if self._states.get(run.id) == run.state:
            return
        self._states[run.id] = run.state
        if self.on_state is not None:
            self.on_state(run.agent["id"])

    def _revoke_token(self, run_id: str) -> None:
        token = self._run_tokens.pop(run_id, None)
        if token:
            self.run_tokens.revoke(token)

    def _prepare_worktree(self, agent: dict[str, Any], run_dir: Path) -> tuple[Path, str | None, str | None]:
        spec = agent.get("scope") or {}
        repo = spec.get("repo") if isinstance(spec, dict) else None
        work = run_dir / "work"
        if not repo:
            work.mkdir(exist_ok=True)
            return work, None, None
        repo_path = Path(str(repo)).expanduser()
        if not repo_path.is_absolute():
            repo_path = (self.root / repo_path).resolve()
        else:
            repo_path = repo_path.resolve()
        if not workspace.git_available():
            raise CommandError("git_missing", "Git is not installed on this Mac — disable worktree isolation on this agent to run directly in the folder")
        check = subprocess.run(["git", "-C", str(repo_path), "rev-parse", "--show-toplevel"], capture_output=True, text=True)
        if check.returncode:
            raise CommandError("invalid_repo", f"scope.repo is not a Git repository: {repo}")
        top = check.stdout.strip() or str(repo_path)
        branch = f"tandem/{agent.get('id', 'agent')}/{run_dir.name[-8:]}"
        worktree = subprocess.run(["git", "-C", top, "worktree", "add", "-b", branch, str(work), "HEAD"], capture_output=True, text=True)
        if worktree.returncode:
            # Fallback to detached if branch name already exists
            worktree = subprocess.run(["git", "-C", top, "worktree", "add", "--detach", str(work), "HEAD"], capture_output=True, text=True)
            branch = None
        if worktree.returncode:
            raise CommandError("worktree_failed", worktree.stderr.strip() or "Could not create the run worktree")
        return work, top, branch

    async def start(self, agent: str, task: str, inputs: Sequence[str] | None = None, *, model: str | None = None, scope: dict[str, Any] | None = None, thread_id: str | None = None, max_steps: int | None = None) -> Run:
        if not isinstance(task, str) or not task.strip():
            raise CommandError("bad_args", "A run needs a task")
        snapshot = workspace.load(self.root)
        entry = next((item for item in snapshot.agents if item["id"] == agent), None)
        if entry is None or entry.get("error"):
            raise CommandError("invalid_agent", f"Agent {agent} is missing or invalid")
        if entry.get("archived") is True:
            raise CommandError("agent_archived", f"Agent {agent} is archived; restore it to start a run")
        entry = await self._configured_agent(entry, snapshot, task=task.strip())
        overrides: dict[str, Any] = {}
        if isinstance(model, str) and model.strip():
            overrides["model"] = model.strip()
        if scope is not None:
            # An automation's folder replaces the agent's own scope for this run only (CONTRACTS §23).
            overrides["scope"] = scope
        if isinstance(thread_id, str) and thread_id.strip():
            overrides["thread_id"] = thread_id.strip()
        # A run with its own scope (an automation) is confined even as main: its sandbox holds (CONTRACTS §23), and
        # an agent cannot reach main's mail, screen or network by writing an automation's "Do:" text.
        entry = {**entry, **overrides, "sandboxed": "scope" in overrides}
        harness_id = entry.get("harness")
        harness_entry = next((item for item in snapshot.harnesses if item["id"] == harness_id), None)
        if harness_entry is None or harness_entry.get("error"):
            raise CommandError("unknown_harness", f"Agent {agent} references an invalid harness")
        run_id = "run_" + uuid.uuid4().hex
        run_dir = self.root / "Agents" / agent / "runs" / run_id
        (run_dir / "inputs").mkdir(parents=True, exist_ok=False)
        (run_dir / "files").mkdir()
        work_dir, repo_top, wt_branch = self._prepare_worktree(entry, run_dir)
        # M25 T25.1: when a run has an isolated Git worktree, point the run's scope to the worktree directory
        # so edits happen safely on the worktree branch instead of mutating the live repo checkout.
        if repo_top is not None:
            cur_scope = dict(entry.get("scope") or {})
            cur_scope["read"] = [str(work_dir)]
            cur_scope["write"] = [str(work_dir)]
            cur_scope["repo"] = repo_top
            if wt_branch:
                cur_scope["branch"] = wt_branch
            overrides["scope"] = cur_scope
            entry = {**entry, "scope": cur_scope}
        (run_dir / "inputs" / "task.md").write_text(task.strip() + "\n", encoding="utf-8")
        effective_sb = self._effective_second_brain(snapshot)
        for source in inputs or ():
            value = workspace.scope(self.root, entry, effective_sb).read(source)
            name = Path(source).name or "input.txt"
            target = run_dir / "inputs" / name
            if target.exists():
                raise CommandError("bad_args", f"Duplicate input name {name}")
            target.write_text(value, encoding="utf-8")
        if overrides.get("thread_id"):
            await self._close_waiting(entry["id"], overrides["thread_id"])
        adapter = self._adapter(entry, harness_entry, run_id, run_dir, effective_sb, checkpoint_thread_id=overrides.get("thread_id"))
        run = Run(self, run_id, run_dir, entry, task.strip(), adapter, max_steps=max_steps or self.max_steps)
        run.overrides = overrides
        run._save()
        self.runs[run_id] = run
        run.launch()
        return run

    async def _close_waiting(self, agent_id: str, thread_id: str) -> None:
        """The conversation goes on, so a run of it that still waits for an approval has lost its place there: resuming
        it would answer the new run's question. Its card stays and can still be approved on its own."""
        for run in list(self.runs.values()):
            if run.state == "waiting" and run.overrides.get("thread_id") == thread_id:
                await run.cancel(superseded=True)
        if thread_id in self._threads_seen:
            return
        self._threads_seen.add(thread_id)
        for descriptor in self.root.glob(f"Agents/{agent_id}/runs/run_*/run.json"):  # left by an earlier start of Tandem
            try:
                saved = json.loads(descriptor.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if saved.get("state") == "waiting" and saved.get("id") not in self.runs and (saved.get("overrides") or {}).get("thread_id") == thread_id:
                descriptor.write_text(json.dumps({**saved, "state": "cancelled", "ask": None}, ensure_ascii=False), encoding="utf-8")
                await self._write_event({"runId": saved["id"], "agent": agent_id, "kind": "result", "data": {"status": "cancelled", "superseded": True}})

    async def restore(self, run_id: str) -> Run:
        if not re.fullmatch(r"run_[a-f0-9]{32}", run_id):
            raise CommandError("bad_args", "Run id is invalid")
        for descriptor in self.root.glob(f"Agents/*/runs/{run_id}/run.json"):
            try:
                saved = json.loads(descriptor.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if saved.get("state") != "waiting":
                raise CommandError("run_not_waiting", f"Run {run_id} has no pending approval")
            snapshot = workspace.load(self.root)
            agent = next((item for item in snapshot.agents if item["id"] == saved.get("agent")), None)
            if agent is None or agent.get("error"):
                raise CommandError("invalid_agent", f"Agent {saved.get('agent')} is missing or invalid")
            if agent.get("archived"):
                raise CommandError("agent_archived", "Archived agents cannot resume approvals")
            agent = await self._configured_agent(agent, snapshot)
            overrides = saved.get("overrides") if isinstance(saved.get("overrides"), dict) else {}
            agent = {**agent, **{key: overrides[key] for key in ("model", "scope") if key in overrides}, "sandboxed": "scope" in overrides}
            harness_entry = next((item for item in snapshot.harnesses if item["id"] == agent.get("harness")), None)
            if harness_entry is None:
                raise CommandError("unknown_harness", f"Agent {agent['id']} references an invalid harness")
            adapter = self._adapter(agent, harness_entry, run_id, descriptor.parent, self._effective_second_brain(snapshot), checkpoint_thread_id=overrides.get("thread_id"))
            run = Run(self, run_id, descriptor.parent, agent, saved["task"], adapter, state="waiting", ask=saved.get("ask"), max_steps=self.max_steps)
            run.overrides = {key: overrides[key] for key in ("model", "scope", "thread_id") if key in overrides}
            self.runs[run_id] = run
            return run
        raise CommandError("not_found", f"No run {run_id}")

    async def recover_interrupted(self, store: Any = None) -> list[dict[str, Any]]:
        """Inspect persisted runs left in `running` state after a crash/restart (P4.02).

        - If an external action for the run was in flight (`started` in ActionJournal), mark `blocked`
          so Tandem never blindly replays a side-effecting action.
        - If a LangGraph checkpoint exists, mark the run `resumable` and resume it cleanly.
        - Otherwise mark `blocked` with a clear reason so no ghost `running` jobs remain.
        """
        from tandem_brain.action_journal import ActionJournal

        journal = ActionJournal(self.root)
        recovered: list[dict[str, Any]] = []
        for descriptor in sorted(self.root.glob("Agents/*/runs/run_*/run.json")):
            try:
                saved = json.loads(descriptor.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if saved.get("state") != "running":
                continue
            run_id = str(saved.get("id") or descriptor.parent.name)
            uncertain = journal.uncertain_for_run(run_id)
            has_checkpoint = False
            if self.checkpointer is not None:
                try:
                    cp_tid = overrides.get("thread_id") or run_id
                    cp = await self.checkpointer.aget_tuple({"configurable": {"thread_id": cp_tid}})
                    has_checkpoint = cp is not None
                except Exception:
                    has_checkpoint = False

            if uncertain:
                reason = f"Blocked after restart: external action {uncertain[0].get('tool', '')} was in flight; verify before retrying."
                saved["state"] = "blocked"
                saved["blockedReason"] = reason
                descriptor.write_text(json.dumps(saved, indent=2), encoding="utf-8")
                if store is not None and any(r.get("id") == run_id for r in store.read({"entity": "run", "id": run_id})):
                    store.apply({"entity": "run", "op": "update", "id": run_id, "data": {"status": "blocked", "note": reason[:240]}}, by="agent")
                recovered.append({"runId": run_id, "outcome": "blocked", "reason": reason})
                continue

            if has_checkpoint:
                try:
                    snapshot = workspace.load(self.root)
                    agent = next((item for item in snapshot.agents if item["id"] == saved.get("agent")), None)
                    if agent is None or agent.get("error") or agent.get("archived"):
                        raise CommandError("invalid_agent", "Agent unavailable for resume")
                    agent = await self._configured_agent(agent, snapshot)
                    overrides = saved.get("overrides") if isinstance(saved.get("overrides"), dict) else {}
                    agent = {**agent, **{k: overrides[k] for k in ("model", "scope") if k in overrides}, "sandboxed": "scope" in overrides}
                    harness_entry = next((item for item in snapshot.harnesses if item["id"] == agent.get("harness")), None)
                    if harness_entry is None:
                        raise CommandError("unknown_harness", "Harness unavailable for resume")
                    adapter = self._adapter(agent, harness_entry, run_id, descriptor.parent, self._effective_second_brain(snapshot))
                    run = Run(self, run_id, descriptor.parent, agent, saved.get("task", ""), adapter, state="running")
                    run.overrides = {k: overrides[k] for k in ("model", "scope") if k in overrides}
                    self.runs[run_id] = run
                    run.launch()
                    recovered.append({"runId": run_id, "outcome": "resumed"})
                    continue
                except Exception as exc:
                    reason = f"Blocked after restart: could not resume checkpoint ({exc})."
            else:
                reason = "Blocked after restart: run was interrupted without a resumable checkpoint."

            saved["state"] = "blocked"
            saved["blockedReason"] = reason
            descriptor.write_text(json.dumps(saved, indent=2), encoding="utf-8")
            if store is not None and any(r.get("id") == run_id for r in store.read({"entity": "run", "id": run_id})):
                store.apply({"entity": "run", "op": "update", "id": run_id, "data": {"status": "blocked", "note": reason[:240]}}, by="agent")
            recovered.append({"runId": run_id, "outcome": "blocked", "reason": reason})
        return recovered

    async def _write_event(self, event: dict[str, Any]) -> None:
        result = self.on_event(event)
        if asyncio.iscoroutine(result):
            await result


def approval_tools(root: str | Path) -> frozenset[str]:
    """Read exact tool names from owner-authored Markdown bullets in `config/approvals.md` (legacy `_config/`)."""
    path = config_file(root, "approvals.md")
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return frozenset()
    names = set()
    for line in lines:
        match = re.fullmatch(r"\s*[-*]\s*`?([A-Za-z][A-Za-z0-9_.-]*)`?\s*", line)
        if match:
            names.add(match.group(1))
    return frozenset(names)
