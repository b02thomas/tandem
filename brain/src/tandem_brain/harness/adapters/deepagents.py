"""Deep Agents adapter: the provider model and approved tools remain brain-owned (CONTRACTS §3–§5)."""

from __future__ import annotations

import glob
from collections.abc import AsyncIterator, Mapping, Sequence
from pathlib import Path
from typing import Any

from deepagents import create_deep_agent
from deepagents.backends import CompositeBackend, FilesystemBackend
from deepagents.backends.protocol import DeleteResult, EditResult, FileUploadResponse, WriteResult
from deepagents.middleware.filesystem import FilesystemPermission
from langchain.agents.middleware import HumanInTheLoopMiddleware
from langgraph.types import Command

from tandem_brain.folders import ReadOnly


class _GuardedBackend(FilesystemBackend):
    """A scope folder where nothing in a Second Brain's sources/ is ever written, edited or removed (§17). It checks the
    real path a call leads to against the rule Scope uses, so every spelling the disk treats as the same, links and a
    scope above the brain are covered; a folder can be removed when it holds nothing locked."""

    def __init__(self, *, rule: ReadOnly, **kwargs: Any):
        super().__init__(**kwargs)
        self._rule = rule

    def _refusal(self, file_path: str, *, tree: bool = False) -> str | None:
        try:
            target = self._resolve_path(file_path)
        except (OSError, RuntimeError, ValueError):
            return None  # the base call reports the bad path itself
        locked = self._rule.locks_tree(target) if tree and target.is_dir() and not target.is_symlink() else self._rule.locks(target)
        return f"Error: '{file_path}' is in sources/, which is read-only" if locked else None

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


class DeepAgentsAdapter:
    def __init__(self, *, agent: dict[str, Any], run_id: str, run_dir: Path, model: Any, tools: Sequence[Any], checkpointer: Any, scope: Any = None, approved_tools: Sequence[str] = ()):
        self.run_id = run_id
        self.config = {"configurable": {"thread_id": run_id}}
        self.agent = agent
        self.run_dir = Path(run_dir)
        self.tools = tuple(tools)
        self.backend, permissions = _backend(self.run_dir, scope)
        self.permissions = tuple(permissions)
        middleware = []
        if approved_tools:
            middleware.append(HumanInTheLoopMiddleware(interrupt_on={name: True for name in approved_tools}, interrupt_mode="per_call"))
        self.graph = create_deep_agent(
            model=model,
            tools=tools,
            system_prompt=_prompt(agent, scope),
            middleware=middleware,
            backend=self.backend,
            permissions=permissions,
            checkpointer=checkpointer,
        )

    async def events(self, task: str, thread_id: str, *, resume: Mapping[str, Any] | None = None) -> AsyncIterator[dict[str, Any]]:
        source: Any = {"messages": [{"role": "user", "content": task}]}
        if resume:
            source = Command(resume={resume["ask_id"]: resume["decision"]})
        asks = []
        async for chunk in self.graph.astream(source, self.config, stream_mode="updates", version="v2"):
            data = chunk.get("data", chunk) if isinstance(chunk, dict) else chunk
            if not isinstance(data, dict):
                continue
            interrupts = data.get("__interrupt__")
            if interrupts:
                for item in interrupts:
                    value = getattr(item, "value", {})
                    asks.append({"kind": "ask", "data": {
                        "askId": getattr(item, "id", ""),
                        "tool": value.get("name"),
                        "args": value.get("args", {}),
                        "question": value.get("description") or f"Approve {value.get('name', 'this action')}?",
                    }})
                continue
            for node, update in data.items():
                if node == "__interrupt__" or not isinstance(update, dict):
                    continue
                for message in update.get("messages", ()):
                    calls = getattr(message, "tool_calls", None) or (message.get("tool_calls", ()) if isinstance(message, dict) else ())
                    for call in calls:
                        yield {"kind": "step", "data": {"tool": call.get("name"), "args": call.get("args", {})}}
                    content = getattr(message, "content", None)
                    if content is None and isinstance(message, dict):
                        content = message.get("content")
                    if content:
                        yield {"kind": "progress", "data": {"text": _text(content)}}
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
    mounted = f" Your folders:{folders}\nWrite only where your scope allows (by default the project's research/); sources/ is read-only." if folders else ""
    return f"You are {name}, a Tandem workspace agent. Follow the folder instructions below. Work in /work, put deliverables in /files, and read supplied files from /inputs.{mounted} Do not claim a tool action completed unless its result confirms it.\n\n{instructions}"


def _backend(run_dir: Path, scope: Any) -> tuple[CompositeBackend, list[FilesystemPermission]]:
    routes = {}
    read_paths: list[str] = ["/inputs/**", "/work/**", "/files/**"]
    write_paths: list[str] = ["/work/**", "/files/**"]
    if scope is not None:
        rule = getattr(scope, "read_only", None) or ReadOnly({"root": str(scope.second_brain)} if getattr(scope, "second_brain", None) else None)
        write_roots = {Path(path).resolve() for path in scope.write_roots}
        for index, root in enumerate(_scope_folders(scope)):
            prefix = f"/scope/{index}/"
            routes[prefix] = _GuardedBackend(root_dir=str(root), virtual_mode=True, rule=rule)
            read_paths.append(prefix + "**")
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
