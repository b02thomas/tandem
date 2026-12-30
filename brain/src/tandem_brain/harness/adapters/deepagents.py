"""Deep Agents adapter: the provider model and approved tools remain brain-owned (CONTRACTS §3–§5)."""

from __future__ import annotations

import glob
import re
from collections.abc import AsyncIterator, Mapping, Sequence
from pathlib import Path
from typing import Any

from deepagents import create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend
from deepagents.backends.protocol import DeleteResult, EditResult, FileUploadResponse, WriteResult
from deepagents.middleware.filesystem import FilesystemPermission
from deepagents.middleware.subagents import GENERAL_PURPOSE_SUBAGENT
from langchain_core.tools import BaseTool, tool
from langgraph.types import Command

from tandem_brain.folders import ReadOnly
from tandem_brain.harness.adapters.tool_guard import tool_middleware
from tandem_brain.harness.steps import format_tool_label, summarize_tool_result
from tandem_brain.safety.policy import is_secret_path


class _GuardedBackend(FilesystemBackend):
    """A scope folder where nothing in a Second Brain's sources/ is ever written, edited or removed (§17), and
    protected secret paths (~/.ssh, ~/.aws, Keychains, .env, etc.) are never read or written."""

    def __init__(self, *, rule: ReadOnly, allow_secrets: frozenset[str] = frozenset(), **kwargs: Any):
        super().__init__(**kwargs)
        self._rule = rule
        self._allow_secrets = allow_secrets

    def _secret_refusal(self, file_path: str) -> str | None:
        try:
            target = self._resolve_path(file_path)
        except (OSError, RuntimeError, ValueError):
            return None
        return f"Error: '{file_path}' is a protected secret path" if is_secret_path(target, allow_secrets=self._allow_secrets) else None

    def _refusal(self, file_path: str, *, tree: bool = False) -> str | None:
        if (sec := self._secret_refusal(file_path)):
            return sec
        try:
            target = self._resolve_path(file_path)
        except (OSError, RuntimeError, ValueError):
            return None  # the base call reports the bad path itself
        if "sources" in self._allow_secrets:
            return None
        locked = self._rule.locks_tree(target) if tree and target.is_dir() and not target.is_symlink() else self._rule.locks(target)
        return f"Error: '{file_path}' is in sources/, which is read-only" if locked else None

    def read(self, file_path: str, *args: Any, **kwargs: Any) -> Any:
        if (sec := self._secret_refusal(file_path)):
            return sec
        return super().read(file_path, *args, **kwargs)

    def ls(self, path: str) -> Any:
        if (sec := self._secret_refusal(path)):
            return []
        res = super().ls(path)
        if isinstance(res, list):
            return [item for item in res if not (isinstance(item, dict) and self._secret_refusal(str(item.get("path") or "")))]
        return res

    def glob(self, pattern: str, path: str = "/") -> Any:
        if (sec := self._secret_refusal(path)):
            return []
        res = super().glob(pattern, path=path)
        if isinstance(res, list):
            return [item for item in res if not (isinstance(item, dict) and self._secret_refusal(str(item.get("path") or "")))]
        return res

    def grep(self, pattern: str, path: str | None = None, glob: str | None = None) -> Any:
        if path and (sec := self._secret_refusal(path)):
            return sec
        res = super().grep(pattern, path=path, glob=glob)
        if isinstance(res, list):
            return [item for item in res if not (isinstance(item, dict) and self._secret_refusal(str(item.get("path") or "")))]
        return res

    def download_files(self, paths: list[str]) -> Any:
        safe = [p for p in paths if not self._secret_refusal(p)]
        return super().download_files(safe) if safe else []

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=error) if (error := self._refusal(file_path)) else super().write(file_path, content)

    def edit(self, file_path: str, *args: Any, **kwargs: Any) -> EditResult:
        return EditResult(error=error) if (error := self._refusal(file_path)) else super().edit(file_path, *args, **kwargs)

    def delete(self, file_path: str) -> DeleteResult:
        return DeleteResult(error=error) if (error := self._refusal(file_path, tree=True)) else super().delete(file_path)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        allowed = [(path, data) for path, data in files if not self._refusal(path)]
        done = iter(super().upload_files(allowed)) if allowed else iter(())
        return [next(done) if not self._refusal(path) else FileUploadResponse(path=path, error="permission_denied") for path, _ in files]


def _provider_tools(tools: Sequence[Any]) -> tuple[tuple[Any, ...], dict[str, str]]:
    """Alias internal names at the graph boundary, leaving the registry and MCP names intact."""
    mapped, aliases = [], {}
    claimed = set()
    for entry in tools:
        internal = entry.name if isinstance(entry, BaseTool) else entry.__name__
        external = re.sub(r"[^a-zA-Z0-9_-]", "_", internal)
        if external in claimed:
            raise ValueError(f"Duplicate provider tool name: {external}")
        claimed.add(external)
        if internal != external:
            entry = entry.model_copy(update={"name": external}) if isinstance(entry, BaseTool) else tool(external)(entry)
            aliases[internal] = external
        mapped.append(entry)
    return tuple(mapped), aliases


class DeepAgentsAdapter:
    def __init__(self, *, agent: dict[str, Any], run_id: str, run_dir: Path, model: Any, tools: Sequence[Any], checkpointer: Any, scope: Any = None, approved_tools: Sequence[str] = (), checkpoint_thread_id: str | None = None):
        self.run_id = run_id
        self.checkpoint_thread_id = checkpoint_thread_id or run_id
        self.config = {"configurable": {"thread_id": self.checkpoint_thread_id}}
        self.agent = agent
        self.scope = scope
        self.run_dir = Path(run_dir)
        self.tools, aliases = _provider_tools(tools)
        self._aliases = dict(aliases)
        self._reverse_aliases = {external: internal for internal, external in aliases.items()}
        self.backend, permissions = _backend(self.run_dir, scope)
        self.permissions = tuple(permissions)
        approved = [aliases.get(name, name) for name in approved_tools]
        confined = agent.get("id") != "main" or agent.get("sandboxed") is True
        self.graph = create_deep_agent(
            model=model,
            tools=self.tools,
            system_prompt=_prompt(agent, scope),
            middleware=tool_middleware(approved, scope=scope, confined=confined),
            # Deep Agents adds this helper by itself, with every tool but none of the middleware above. Naming it here
            # is the only way its calls need the same approvals.
            subagents=[{**GENERAL_PURPOSE_SUBAGENT, "middleware": tool_middleware(approved, scope=scope, confined=confined)}],
            backend=self.backend,
            permissions=permissions,
            checkpointer=checkpointer,
        )

    async def events(self, task: str, thread_id: str, *, resume: Mapping[str, Any] | None = None) -> AsyncIterator[dict[str, Any]]:
        source: Any = {"messages": [{"role": "user", "content": task}]}
        if resume:
            decision = dict(resume["decision"])
            action = decision.get("edited_action")
            if isinstance(action, Mapping) and "name" in action:  # the model's name for it
                decision["edited_action"] = {**action, "name": self._aliases.get(action["name"], action["name"])}
            source = Command(resume={resume["ask_id"]: decision})
        asks = []
        async for chunk in self.graph.astream(source, self.config, stream_mode="updates", version="v2"):
            data = chunk.get("data", chunk) if isinstance(chunk, dict) else chunk
            if not isinstance(data, dict):
                continue
            interrupts = data.get("__interrupt__")
            if interrupts:
                for item in interrupts:
                    value = getattr(item, "value", {})
                    raw_name = value.get("name")
                    canonical_name = self._reverse_aliases.get(raw_name, raw_name) if isinstance(raw_name, str) else raw_name
                    asks.append({"kind": "ask", "data": {
                        "askId": getattr(item, "id", ""),
                        "tool": canonical_name,
                        "args": value.get("args", {}),
                        "question": value.get("description") or f"Approve {canonical_name or 'this action'}?",
                    }})
                continue
            for node, update in data.items():
                if node == "__interrupt__" or not isinstance(update, dict):
                    continue
                for message in update.get("messages", ()):
                    msg_type = getattr(message, "type", None) or (message.get("type") if isinstance(message, dict) else None)
                    if msg_type == "tool":
                        raw_name = getattr(message, "name", None) or (message.get("name") if isinstance(message, dict) else "")
                        canonical = self._reverse_aliases.get(raw_name, raw_name) if isinstance(raw_name, str) else raw_name
                        raw_content = getattr(message, "content", None)
                        if raw_content is None and isinstance(message, dict):
                            raw_content = message.get("content")
                        text_out = _text(raw_content)
                        status_val = getattr(message, "status", None) or (message.get("status") if isinstance(message, dict) else None)
                        is_fail = status_val == "error" or text_out.startswith("Error:")
                        yield {
                            "kind": "step",
                            "data": {
                                "tool": canonical,
                                "label": format_tool_label(canonical),
                                "status": "failed" if is_fail else "done",
                                "result": summarize_tool_result(canonical, text_out, failed=is_fail),
                            },
                        }
                        continue
                    calls = getattr(message, "tool_calls", None) or (message.get("tool_calls", ()) if isinstance(message, dict) else ())
                    for call in calls:
                        call_name = call.get("name")
                        canonical = self._reverse_aliases.get(call_name, call_name) if isinstance(call_name, str) else call_name
                        call_args = call.get("args", {})
                        yield {
                            "kind": "step",
                            "data": {
                                "tool": canonical,
                                "args": call_args,
                                "label": format_tool_label(canonical, call_args if isinstance(call_args, Mapping) else None),
                                "status": "running",
                            },
                        }
                    if msg_type == "human" or calls:
                        continue
                    content = getattr(message, "content", None)
                    if content is None and isinstance(message, dict):
                        content = message.get("content")
                    text_out = _text(content).strip()
                    if text_out:
                        yield {"kind": "progress", "data": {"text": text_out}}
        if asks:
            for ask in asks:
                yield ask
            return
        state = await self.graph.aget_state(self.config)
        messages = state.values.get("messages", ())
        answer = next((message for message in reversed(messages) if getattr(message, "type", None) == "ai"), None)
        content = getattr(answer, "content", "") if answer else ""
        yield {"kind": "result", "data": {"text": _text(content)}}


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(str(item.get("text", "")) for item in content if isinstance(item, dict) and item.get("type") == "text")
    return str(content or "")


def _scope_folders(scope: Any) -> list[Path]:
    """The agent's folders in the order they are mounted at /scope/<n>/."""
    return list(dict.fromkeys(Path(path).resolve() for path in scope.read_roots + scope.write_roots)) if scope is not None else []


def _prompt(agent: dict[str, Any], scope: Any = None) -> str:
    instructions = agent.get("instructions", "").strip()
    name = agent.get("name", agent["id"])
    folders = "".join(f"\n- /scope/{index}/ is {folder}" for index, folder in enumerate(_scope_folders(scope)))
    mounted = (
        f" Your folders (use these /scope/<n>/ paths with file tools, not raw host paths or /):{folders}"
        "\nWrite only where your scope allows (by default the project's research/); sources/ is read-only."
        if folders else ""
    )
    ws_hint = (
        " To inspect workspace projects, approval cards, updates, or agent runs, prefer calling the workspace_list_projects, "
        "workspace_list_cards, workspace_list_updates, and workspace_list_runs tools directly."
        + (
            " For local Mac folders and installed CLI tools (such as `orca`, `git`, `gh`), you can read your mounted `/scope/<n>/` folders or run `shell_run` directly."
            " When the user asks which agents are running (in Tandem or via Orca CLI), call `orca_agents_list` so an interactive live agent card is shown in chat."
            if getattr(scope, "terminal", False) else ""
        )
        if agent.get("id") == "main" else ""
    )
    return f"You are {name}, a Tandem workspace agent. Follow the folder instructions below. Work in /work, put deliverables in /files, and read supplied files from /inputs.{mounted}{ws_hint} Do not claim a tool action completed unless its result confirms it.\n\n{instructions}"


def _backend(run_dir: Path, scope: Any) -> tuple[CompositeBackend, list[FilesystemPermission]]:
    routes = {}
    # "/work/**" covers what is in the folder, not the folder itself, so listing it needs its own entry.
    read_paths: list[str] = ["/inputs", "/inputs/**", "/work", "/work/**", "/files", "/files/**"]
    write_paths: list[str] = ["/work/**", "/files/**"]
    if scope is not None:
        rule = getattr(scope, "read_only", None) or ReadOnly({"root": str(scope.second_brain)} if getattr(scope, "second_brain", None) else None)
        allow_secrets = frozenset(getattr(scope, "allow_secrets", ()) or ())
        write_roots = {Path(path).resolve() for path in scope.write_roots}
        for index, root in enumerate(_scope_folders(scope)):
            prefix = f"/scope/{index}/"
            routes[prefix] = _GuardedBackend(root_dir=str(root), virtual_mode=True, rule=rule, allow_secrets=allow_secrets)
            read_paths += [prefix.rstrip("/"), prefix, prefix + "**"]
            locked = rule.locks(root)
            if root in write_roots and not locked:
                write_paths.append(prefix + "**")
            elif not locked:
                # A write root inside this folder (§18: <project>/research) is writable here too, under the same name
                # the agent reads it by; the guarded backend still refuses sources/ below it.
                for allowed in write_roots:
                    rest = allowed.relative_to(root).parts if allowed.is_relative_to(root) and allowed != root else ()
                    if rest and not rule.locks(allowed):
                        write_paths.append(prefix + "/".join(glob.escape(part) for part in rest) + "/**")
            if locked:
                write_paths = [path for path in write_paths if not path.startswith(prefix)]
    backend = CompositeBackend(
        default=FilesystemBackend(root_dir=str(run_dir), virtual_mode=True),
        routes=routes,
    )
    permissions = [
        FilesystemPermission(operations=["read"], paths=read_paths, mode="allow"),
        FilesystemPermission(operations=["write"], paths=write_paths, mode="allow"),
        FilesystemPermission(operations=["read", "write"], paths=["/**"], mode="deny"),
    ]
    return backend, permissions
