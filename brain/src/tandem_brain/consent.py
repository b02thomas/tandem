"""Calls that always need the owner's yes: what deletes, and commands that may change something.

This stands in the code and not in `config/approvals.md`: the owner adds tools there, but deleting asks in every
workspace. Chat and agents (ToolGuard), CLI agents (/mcp) and a live call (VoiceBridge) all ask here."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path, PurePosixPath
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.safety.policy import Verdict, evaluate_command

DELETES = {"delete": "file_path", "fs_delete": "path"}  # the first one comes with Deep Agents
COMMANDS = frozenset({"shell.run", "shell_run"})


def _verdict(args: Mapping[str, Any] | None) -> Verdict:
    args = args or {}
    return evaluate_command(str(args.get("command") or ""), str(args.get("cwd") or "."), home=Path.home())


def needs_yes(tool: str, args: Mapping[str, Any] | None) -> bool:
    return tool in DELETES or (tool in COMMANDS and _verdict(args).level != "safe")


def describe_consent(tool: str, args: Mapping[str, Any], lang: str = "en") -> dict[str, Any] | None:
    """The card's text. Raises for a command that is never allowed, so that nobody is asked about it."""
    de = lang == "de"
    if tool in DELETES:
        path = str(args.get(DELETES[tool]) or "")
        name = PurePosixPath(path).name or path
        return {
            "title": f"{name} löschen" if de else f"Delete {name}",
            "goal": path,
            "why": "Gelöschtes kommt nicht von allein zurück." if de else "What is deleted does not come back by itself.",
            "cta": "Löschen" if de else "Delete",
        }
    if tool not in COMMANDS:
        return None
    verdict, command = _verdict(args), str(args.get("command") or "").strip()
    if verdict.level == "block":
        raise CommandError("blocked", f"Command blocked by Tandem safety policy: {verdict.reason}")
    why = verdict.reason
    if de:
        why = "Das löscht Dateien oder Ordner." if verdict.rule == "rm" else "Dieser Befehl kann etwas auf deinem Mac oder im Netz ändern."
    first = command.splitlines()[0]
    short = first if first == command and len(first) <= 60 else first[:60].rstrip() + " …"
    return {
        "title": f"Befehl ausführen: {short}" if de else f"Run a command: {short}",
        "goal": command,
        "why": why,
        "cta": "Ausführen" if de else "Run",
    }
