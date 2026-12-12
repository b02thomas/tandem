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

from tandem_brain.harness import LIVE

_PATH = re.compile(r"^\$\.([A-Za-z0-9_.-]+)$")
_EQUALS = re.compile(r"^\$\.([A-Za-z0-9_.-]+)\s*==\s*(['\"])(.*?)\2$")


class CliError(RuntimeError):
    pass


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


def _event(kind: str, record: dict[str, Any], value: Any) -> dict[str, Any]:
    if kind == "progress":
        return {"kind": kind, "data": {"text": value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)}}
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
    config_path: str | None = None
    try:
        env = {key: value for key, value in (os.environ if base_env is None else base_env).items() if not key.startswith("TANDEM_")}
        args = list(args)
        if harness.get("mcp"):
            if not mcp_url or not run_token:
                raise CliError("Harness MCP needs a run token and brain URL")
            if harness.get("mcp_format") == "codex":
                env["CODEX_MCP_TOKEN"] = run_token
                config = f'mcp_servers.tandem={{url={json.dumps(mcp_url)},bearer_token_env_var="CODEX_MCP_TOKEN",required=true}}'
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
                with os.fdopen(fd, "w", encoding="utf-8") as file:
                    json.dump({"mcpServers": {"tandem": server}}, file)
                if harness.get("mcp_format") == "gemini":
                    env["GEMINI_CLI_SYSTEM_SETTINGS_PATH"] = config_path
        env.update({key: value for key, value in (probe or {}).get("env", {}).items() if not key.startswith("TANDEM_")})
        values = {"scope": str(scope), "task": task, "mcp_config": config_path or "", "model": model or "", "allowed_tools": ",".join(tool_names)}
        argv = [arg.replace("{scope}", values["scope"]).replace("{task}", task).replace("{mcp_config}", values["mcp_config"]).replace("{model}", values["model"]).replace("{allowed_tools}", values["allowed_tools"]) for arg in args]
        proc = await asyncio.create_subprocess_exec(
            command, *argv, cwd=scope, env=env,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        LIVE.add_child(proc.pid)
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        proc.stdin.write(task.encode())
        await proc.stdin.drain()
        proc.stdin.close()
        stderr_task = asyncio.create_task(proc.stderr.read())
        events = harness.get("events", {})
        protocol = harness.get("protocol", "jsonl")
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
            for kind, expression in events.items():
                matched, value = _matches(record, expression)
                if matched:
                    yield _event(kind, record, value)
        code = await proc.wait()
        await stderr_task
        if code:
            raise CliError(f"{harness.get('name', 'CLI')} exited with status {code}")
    finally:
        if "proc" in locals():
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
            LIVE.drop_child(proc.pid)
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

    def _config(self) -> dict[str, Any]:
        config = dict(self.harness)
        adapter = config.get("adapter", config.get("id", "cli"))
        config["adapter"] = adapter
        config.setdefault("protocol", "jsonl")
        config.setdefault("mcp", adapter in {"claude-code", "codex", "gemini-cli"})
        if adapter == "claude-code":
            config["mcp_format"] = "claude"
        elif adapter == "codex":
            config["mcp_format"] = "codex"
        elif adapter == "gemini-cli":
            config["mcp_format"] = "gemini"
        if self.model and "{model}" not in config.get("args", []):
            args = list(config["args"])
            insert_at = args.index("-") if adapter == "codex" and "-" in args else len(args)
            args[insert_at:insert_at] = ["--model" if adapter == "claude-code" else "-m", "{model}"]
            config["args"] = args
        return config

    async def events(self, task: str, thread_id: str, *, resume: Mapping[str, Any] | None = None) -> AsyncIterator[dict[str, Any]]:
        prompt = task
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
                event["data"].setdefault("text", last_text)
            yield event
        if not completed:
            yield {"kind": "result", "data": {"text": last_text}}
