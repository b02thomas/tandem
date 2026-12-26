"""Run a command described by HARNESS.toml and translate its output into run events."""

from __future__ import annotations

import asyncio
import json
import os
import re
import tempfile
from collections.abc import AsyncIterator, Mapping, Sequence
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from tandem_brain.harness import LIVE
from tandem_brain.harness.steps import clean_tool_name, format_tool_label, summarize_tool_result
from tandem_brain.safety.policy import profile_for
from tandem_brain.safety.shell import GuardedRequest, open_guarded

# Gemini CLI's own tools (shell, web, files, sub-agents), switched off like `--tools ""` for Claude Code and the
# features.* flags for Codex: a run reaches files and the outside only through Tandem's scoped MCP tools.
GEMINI_BUILTINS = ("run_shell_command", "web_fetch", "google_web_search", "write_file", "replace", "read_file",
                   "read_many_files", "list_directory", "glob", "grep_search", "invoke_agent", "activate_skill",
                   "get_internal_docs", "save_memory")

_PATH = re.compile(r"^\$\.([A-Za-z0-9_.-]+)$")
_EQUALS = re.compile(r"^\$\.([A-Za-z0-9_.-]+)\s*==\s*(['\"])(.*?)\2$")


class CliError(RuntimeError):
    pass


def _error_category(stderr: str) -> str:
    text = stderr.casefold()
    if any(word in text for word in ("usage limit", "rate limit", '"rate_limit"', '"rate_limit_error"', "hit your limit", "limit · resets", "quota", "overloaded", "billing")):
        return "usage_limit"
    if any(word in text for word in ("not logged in", "not signed in", "authentication", "credential", "unauthorized", "api key", "login required")):
        return "auth"
    if any(word in text for word in ("unknown option", "invalid option", "unexpected argument", "requires an argument")):
        return "cli_args"
    if any(word in text for word in ("unknown model", "model not found", "model is not available")):
        return "model_unavailable"
    return "runtime"


def _value(record: Any, path: str) -> Any:
    value = record
    for part in path.split("."):
        value = value.get(part) if isinstance(value, dict) else None
    return value


def _matches(record: dict[str, Any], expression: str) -> tuple[bool, Any]:
    equal = _EQUALS.fullmatch(expression)
    if equal:
        return str(_value(record, equal.group(1))) == equal.group(3), _value(record, equal.group(1))
    path = _PATH.fullmatch(expression)
    if path:
        value = _value(record, path.group(1))
        return bool(value), value
    raise CliError(f"Unsupported JSONL event expression: {expression}")


def _progress_text(value: Any) -> str:
    """Turn CLI JSONL progress payloads (lists/dicts of content blocks) into readable text instead of raw JSON."""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            t = _progress_text(item)
            if t:
                parts.append(t)
        return "\n".join(parts).strip()
    if isinstance(value, dict):
        kind = str(value.get("type") or "")
        for key in ("text", "thinking", "summary", "message"):
            v = value.get(key)
            if isinstance(v, str) and v.strip():
                return v.strip()
        if kind in {"tool_use", "mcp_tool_call", "function_call"}:
            return ""
        return ""
    return ""


def _normalize_step(record: dict[str, Any]) -> dict[str, Any] | None:
    # Codex item events (mcp_tool_call, command_execution, file_change, web_search, etc.)
    item = record.get("item")
    if isinstance(item, dict):
        ev_type = str(record.get("type") or "")
        item_type = str(item.get("type") or "")
        if item_type in {"reasoning", "agent_message", "message", "error"}:
            return None
        if ev_type and ev_type not in {"item.started", "item.completed"}:
            return None
        tool_name = clean_tool_name(item.get("tool") or item.get("name") or item_type)
        raw_args: dict[str, Any] = {}
        if isinstance(item.get("arguments"), dict):
            raw_args = item["arguments"]
        elif isinstance(item.get("input"), dict):
            raw_args = item["input"]
        elif isinstance(item.get("command"), str):
            raw_args = {"command": item["command"]}
        label = format_tool_label(tool_name, raw_args)
        is_done = ev_type == "item.completed"
        is_fail = bool(item.get("error") or item.get("status") in {"failed", "error"} or (isinstance(item.get("exit_code"), int) and item["exit_code"] != 0))
        data = {
            **record,
            "tool": tool_name,
            "label": label,
            "status": ("failed" if is_fail else "done") if is_done else "running",
        }
        if is_done:
            out = item.get("error") or item.get("result") or item.get("aggregated_output") or item.get("output")
            if out is not None:
                data["result"] = summarize_tool_result(tool_name, out, failed=is_fail)
        return data

    # Claude Code stream-json assistant events: extract tool_use blocks; skip text-only assistant chunks
    msg = record.get("message")
    if record.get("type") == "assistant" and isinstance(msg, dict) and isinstance(msg.get("content"), list):
        tool_blocks = [b for b in msg["content"] if isinstance(b, dict) and b.get("type") in {"tool_use", "mcp_tool_call", "function_call"}]
        if not tool_blocks:
            return None
        blk = tool_blocks[-1]
        tool_name = clean_tool_name(blk.get("name") or blk.get("tool"))
        raw_args = blk.get("input") if isinstance(blk.get("input"), dict) else {}
        return {
            **record,
            "tool": tool_name,
            "args": raw_args,
            "label": format_tool_label(tool_name, raw_args),
            "status": "running",
        }

    # Gemini CLI tool_use events
    if record.get("type") == "tool_use":
        tool_name = clean_tool_name(record.get("tool_name") or record.get("name") or record.get("tool"))
        raw_args = record.get("parameters") if isinstance(record.get("parameters"), dict) else (record.get("args") if isinstance(record.get("args"), dict) else {})
        return {
            **record,
            "tool": tool_name,
            "args": raw_args,
            "label": format_tool_label(tool_name, raw_args),
            "status": "running",
        }

    # Generic / scripted harness step records
    tool_name = clean_tool_name(record.get("tool") or record.get("name") or record.get("step"))
    label = str(record.get("label") or "").strip() or (format_tool_label(tool_name, record.get("args") if isinstance(record.get("args"), dict) else None) if tool_name else "")
    return {**record, **({"tool": tool_name} if tool_name else {}), **({"label": label} if label else {})}


def _event(kind: str, record: dict[str, Any], value: Any) -> dict[str, Any] | None:
    if kind == "progress":
        text = _progress_text(value)
        if not text:
            return None
        return {"kind": kind, "data": {"text": text}}
    if kind == "step":
        normalized = _normalize_step(record)
        if normalized is None:
            return None
        return {"kind": kind, "data": normalized}
    if kind == "ask":
        return {"kind": kind, "data": {
            "askId": str(record.get("id", "")), "tool": record.get("tool"),
            "args": record.get("args", {}), "question": record.get("question", "Approve this action?"),
        }}
    if kind == "result":
        data = value if isinstance(value, dict) else record
        return {"kind": kind, "data": data}
    return {"kind": kind, "data": record}


async def run(
    harness: Mapping[str, Any], *, run_dir: Path, task: str, probe: Mapping[str, Any] | None = None,
    mcp_url: str | None = None, run_token: str | None = None, tool_names: Sequence[str] = (),
    model: str | None = None, base_env: Mapping[str, str] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    command = (probe or {}).get("path") or harness.get("command")
    if not isinstance(command, str) or not command:
        raise CliError("Harness command is not configured or installed")
    if probe is not None and not probe.get("installed", bool(probe.get("path"))):
        raise CliError(f"{harness.get('name', 'CLI')} is not installed")
    args = harness.get("args", [])
    if not isinstance(args, list) or not all(isinstance(arg, str) for arg in args):
        raise CliError("Harness args must be a list of strings")
    scope = run_dir / "work"
    coding_folder = harness.get("coding_folder")
    if isinstance(coding_folder, str) and coding_folder.strip():
        candidate = Path(coding_folder).expanduser().resolve()
        if candidate.is_dir():
            scope = candidate
    config_path: str | None = None
    try:
        env = {key: value for key, value in (os.environ if base_env is None else base_env).items() if not key.startswith("TANDEM_")}
        args = list(args)
        if harness.get("mcp"):
            if not mcp_url or not run_token:
                raise CliError("Harness MCP needs a run token and brain URL")
            if harness.get("mcp_format") == "codex":
                env["CODEX_MCP_TOKEN"] = run_token
                config = f'mcp_servers.tandem={{url={json.dumps(mcp_url)},bearer_token_env_var="CODEX_MCP_TOKEN",required=true,default_tools_approval_mode="approve",startup_timeout_sec=30,tool_timeout_sec=660}}'
                insert_at = args.index("-") if "-" in args else len(args)
                args[insert_at:insert_at] = ["-c", config]
            else:
                fd, config_path = tempfile.mkstemp(prefix="tandem-mcp-", suffix=".json")
                os.fchmod(fd, 0o600)
                LIVE.add_file(config_path)
                server = {"headers": {"Authorization": f"Bearer {run_token}"}}
                if harness.get("mcp_format") == "gemini":
                    server.update(httpUrl=mcp_url)
                else:
                    server.update(type="http", url=mcp_url)
                settings: dict[str, Any] = {"mcpServers": {"tandem": server}}
                if harness.get("mcp_format") == "gemini":
                    settings["tools"] = {"exclude": list(GEMINI_BUILTINS)}  # §18: Tandem's scoped tools only
                with os.fdopen(fd, "w", encoding="utf-8") as file:
                    json.dump(settings, file)
                if harness.get("mcp_format") == "gemini":
                    env["GEMINI_CLI_SYSTEM_SETTINGS_PATH"] = config_path
        env.update({key: value for key, value in (probe or {}).get("env", {}).items() if not key.startswith("TANDEM_")})
        claude_tools = ",".join(f"mcp__tandem__{name}" for name in tool_names)
        values = {"scope": str(scope), "task": task, "mcp_config": config_path or "", "model": model or "", "allowed_tools": claude_tools}
        argv = [arg.replace("{scope}", values["scope"]).replace("{task}", task).replace("{mcp_config}", values["mcp_config"]).replace("{model}", values["model"]).replace("{allowed_tools}", values["allowed_tools"]) for arg in args]
        mcp_port = urlparse(mcp_url).port if mcp_url else None
        sandbox_mode = harness.get("sandbox") if isinstance(harness.get("sandbox"), str) else "direct"
        profile = profile_for(sandbox_mode)
        keep_env = frozenset({"CODEX_MCP_TOKEN", "GEMINI_CLI_SYSTEM_SETTINGS_PATH"})
        request = GuardedRequest(
            argv=(command, *argv),
            cwd=scope,
            home=Path.home(),
            profile=profile,
            write_roots=(scope,),
            env=env,
            keep_env=keep_env,
            allow_localhost_ports=(mcp_port,) if mcp_port else (),
            stdin=asyncio.subprocess.PIPE,
        )
        async with open_guarded(request) as (proc, _backend, _stats):
            LIVE.add_child(proc.pid)
            try:
                assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
                proc.stdin.write(task.encode())
                await proc.stdin.drain()
                proc.stdin.close()
                stderr_task = asyncio.create_task(proc.stderr.read())
                events = harness.get("events", {})
                protocol = harness.get("protocol", "jsonl")
                output_category = "runtime"
                async for line in proc.stdout:
                    text = line.decode(errors="replace").rstrip("\r\n")
                    if not text:
                        continue
                    if protocol == "text":
                        yield {"kind": "progress", "data": {"text": text}}
                        continue
                    try:
                        record = json.loads(text)
                    except ValueError:
                        continue
                    if not isinstance(record, dict):
                        continue
                    detected = _error_category(json.dumps(record, ensure_ascii=False))
                    if detected != "runtime" and output_category != "usage_limit":
                        output_category = detected
                    for kind, expression in events.items():
                        matched, value = _matches(record, expression)
                        if matched:
                            ev = _event(kind, record, value)
                            if ev is not None:
                                yield ev
                code = await proc.wait()
                stderr = (await stderr_task).decode(errors="replace")
                if code:
                    category = _error_category(stderr)
                    if category == "runtime" or output_category == "usage_limit":
                        category = output_category
                    raise CliError(f"{harness.get('name', 'CLI')} exited with status {code} ({category})")
            finally:
                LIVE.drop_child(proc.pid)
    finally:
        if config_path:
            try:
                os.unlink(config_path)
            except FileNotFoundError:
                pass
            LIVE.drop_file(config_path)


class CliAdapter:
    def __init__(self, *, agent: dict[str, Any], harness: Mapping[str, Any], run_id: str, run_dir: Path,
                 model: Any = None, tools: Sequence[Any] = (), tool_names: Sequence[str] = (),
                 mcp_url: str | None = None, run_token: str | None = None, probe: Mapping[str, Any] | None = None,
                 **_kwargs: Any):
        self.agent, self.harness, self.run_id = agent, dict(harness), run_id
        self.run_dir, self.model, self.tool_names = Path(run_dir), model or agent.get("model"), tuple(tool_names)
        self.mcp_url, self.run_token, self.probe = mcp_url, run_token, probe
        self.tools = tuple(tools)
        # An agent names its model as senses lists it ("claude:claude-sonnet-5-5", §18); the vendor CLIs take the
        # bare model name. A harness folder of the user's own gets the id unchanged.
        if isinstance(self.model, str) and ":" in self.model and self.harness.get("adapter", self.harness.get("id")) in {"claude-code", "codex", "gemini-cli"}:
            self.model = self.model.split(":", 1)[1]

    def _config(self) -> dict[str, Any]:
        config = dict(self.harness)
        adapter = config.get("adapter", config.get("id", "cli"))
        config["adapter"] = adapter
        config.setdefault("protocol", "jsonl")
        if config["protocol"] not in {"jsonl", "text"}:
            raise CliError(f"Unsupported CLI protocol {config['protocol']}")
        config.setdefault("mcp", True)
        if adapter == "claude-code":
            config["mcp_format"] = "claude"
        elif adapter == "codex":
            config["mcp_format"] = "codex"
        elif adapter == "gemini-cli":
            config["mcp_format"] = "gemini"
        if self.model and "{model}" not in config.get("args", []):
            args = list(config.get("args", []))
            insert_at = args.index("-") if adapter == "codex" and "-" in args else len(args)
            args[insert_at:insert_at] = ["--model" if adapter == "claude-code" else "-m", "{model}"]
            config["args"] = args
        if isinstance(self.agent.get("folder"), str) and self.agent["folder"].strip() and self.agent.get("codingMode", False):
            config["coding_folder"] = self.agent["folder"].strip()
        return config

    async def events(self, task: str, thread_id: str, *, resume: Mapping[str, Any] | None = None) -> AsyncIterator[dict[str, Any]]:
        instructions = self.agent.get("instructions", "").strip()
        prompt = f"{instructions}\n\nTask:\n{task}" if instructions else task
        if resume:
            decision = resume.get("decision", {})
            prompt += f"\n\nThe operator answered {decision.get('type', 'respond')} to the pending approval. Continue from that decision."
        last_text, completed = "", False
        async for event in run(
            self._config(), run_dir=self.run_dir, task=prompt, probe=self.probe, mcp_url=self.mcp_url,
            run_token=self.run_token, tool_names=self.tool_names, model=self.model,
        ):
            if event["kind"] == "progress":
                last_text = event["data"].get("text", "")
            if event["kind"] == "result":
                completed = True
                result = event["data"].get("result")
                if isinstance(result, str):
                    event["data"]["text"] = result
                elif isinstance(result, dict) and isinstance(result.get("text"), str):
                    event["data"]["text"] = result["text"]
                else:
                    event["data"].setdefault("text", last_text)
            yield event
        if not completed:
            yield {"kind": "result", "data": {"text": last_text}}
