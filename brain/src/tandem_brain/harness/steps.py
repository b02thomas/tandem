"""Human-readable tool step labels and short summaries for agent chat rendering."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

_MCP_PREFIX_RE = re.compile(r"^mcp__[^_]+__")


def clean_tool_name(raw: Any) -> str:
    name = str(raw or "").strip()
    if not name:
        return ""
    return _MCP_PREFIX_RE.sub("", name)


def _short_path(raw: Any) -> str:
    text = str(raw or "").strip()
    if not text:
        return ""
    text = re.sub(r"^/scope/\d+/", "", text)
    home = str(Path.home())
    if text.startswith(home + "/"):
        text = "~/" + text[len(home) + 1 :]
    elif text == home:
        text = "~"
    parts = [p for p in text.split("/") if p]
    if len(parts) > 3:
        return "…/" + "/".join(parts[-2:])
    return text[:48] + ("…" if len(text) > 48 else "")


def _short_text(raw: Any, limit: int = 44) -> str:
    text = " ".join(str(raw or "").split()).strip()
    if not text:
        return ""
    return text if len(text) <= limit else text[: limit - 1] + "…"


def format_tool_label(raw_tool: Any, args: Mapping[str, Any] | None = None) -> str:
    name = clean_tool_name(raw_tool)
    if not name:
        return "Arbeitet …"
    norm = name.replace("-", "_").replace(".", "_").lower()
    a = args if isinstance(args, Mapping) else {}

    if norm in {"shell_run", "command_execution", "bash", "exec"}:
        cmd = _short_text(a.get("command") or a.get("cmd") or "", 42)
        return f"Terminal: {cmd}" if cmd else "Terminal-Befehl ausführen"
    if norm in {"fs_read", "read_file"}:
        p = _short_path(a.get("file_path") or a.get("path"))
        return f"Liest {p}" if p else "Datei lesen"
    if norm in {"fs_list", "ls", "list_directory"}:
        p = _short_path(a.get("path") or a.get("dir"))
        return f"Prüft Ordner {p}" if p and p != "." else "Ordner prüfen"
    if norm in {"fs_glob", "glob"}:
        pat = _short_text(a.get("pattern"), 32)
        return f"Sucht Dateien ({pat})" if pat else "Dateien suchen"
    if norm in {"fs_search", "grep", "grep_search", "workspace_search_files"}:
        q = _short_text(a.get("query") or a.get("pattern"), 34)
        return f"Durchsucht Dateien nach „{q}“" if q else "Dateien durchsuchen"
    if norm in {"fs_write", "write_file", "create_file"}:
        p = _short_path(a.get("file_path") or a.get("path"))
        return f"Schreibt {p}" if p else "Datei schreiben"
    if norm in {"fs_edit", "edit_file", "edit", "replace"}:
        p = _short_path(a.get("file_path") or a.get("path"))
        return f"Bearbeitet {p}" if p else "Datei bearbeiten"
    if norm in {"fs_delete", "delete_file"}:
        p = _short_path(a.get("file_path") or a.get("path"))
        return f"Löscht {p}" if p else "Datei löschen"
    if norm in {"git_status"}:
        return "Git-Status prüfen"
    if norm in {"git_diff"}:
        return "Git-Änderungen prüfen"
    if norm in {"git_commit"}:
        return "Git-Commit erstellen"
    if norm in {"web_search", "google_web_search"}:
        q = _short_text(a.get("query") or a.get("q"), 36)
        return f"Websuche: {q}" if q else "Im Web suchen"
    if norm in {"web_fetch"}:
        url = _short_text(a.get("url"), 38)
        return f"Lädt {url}" if url else "Webseite laden"
    if norm in {"workspace_list_projects"}:
        return "Projekte prüfen"
    if norm in {"workspace_list_cards"}:
        return "Freigaben prüfen"
    if norm in {"workspace_list_updates"}:
        return "Berichte & Updates prüfen"
    if norm in {"workspace_list_runs"}:
        return "Letzte Läufe prüfen"
    if norm.startswith("mail_"):
        if "search" in norm or "list" in norm:
            q = _short_text(a.get("query") or a.get("q"), 32)
            return f"Sucht E-Mails: {q}" if q else "E-Mails durchsuchen"
        if "read" in norm or "get" in norm:
            return "E-Mail lesen"
        if "draft" in norm or "reply" in norm:
            return "E-Mail-Entwurf vorbereiten"
        return "E-Mail-Aktion"
    if norm.startswith("calendar_"):
        return "Kalender prüfen" if "read" in norm or "list" in norm else "Kalender aktualisieren"
    if norm.startswith("tasks_"):
        return "Aufgaben prüfen" if "list" in norm else "Aufgabe aktualisieren"
    if norm in {"agent_spawn", "agent_run_task"}:
        who = _short_text(a.get("name") or a.get("agent_id"), 28)
        return f"Startet Agent {who}" if who else "Agent starten"
    if norm in {"agent_list"}:
        return "Agenten prüfen"
    if norm in {"agent_status", "agent_read_output"}:
        return "Agent-Ergebnis prüfen"
    if norm in {"orca_agents_list"}:
        return "Aktive Agenten prüfen (Tandem & Orca)"
    if norm in {"orca_agent_send"}:
        return "Nachricht an Orca-Agent senden"
    if norm in {"orca_agent_read"}:
        return "Orca-Agent-Ausgabe lesen"
    if norm in {"stage_open", "browser_read_page"}:
        return "Browser-Seite prüfen"
    if norm.startswith("memory_"):
        return "Memory abrufen" if "read" in norm or "search" in norm or "recall" in norm else "Memory aktualisieren"

    readable = re.sub(r"[._-]+", " ", name).strip()
    return readable[:1].upper() + readable[1:] if readable else "Arbeitet …"


def summarize_tool_result(raw_tool: Any, content: Any, *, failed: bool = False) -> str:
    """Produce a concise, non-JSON status echo for a completed tool call."""
    text = str(content or "").strip()
    if not text:
        return "Fehlgeschlagen" if failed else "Fertig"
    if text.startswith("{") or text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                if parsed.get("ok") is False or parsed.get("error"):
                    err = _short_text(parsed.get("error") or parsed.get("stderr") or "Fehlgeschlagen", 42)
                    return err
                if "returncode" in parsed:
                    rc = int(parsed.get("returncode") or 0)
                    if rc != 0:
                        err = _short_text(parsed.get("stderr") or f"Exit {rc}", 42)
                        return err
                    out_lines = [line for line in str(parsed.get("stdout") or "").splitlines() if line.strip()]
                    return f"{len(out_lines)} Zeilen" if out_lines else "OK"
                if "count" in parsed and isinstance(parsed["count"], int):
                    return f"{parsed['count']} Treffer"
                if "total" in parsed and isinstance(parsed["total"], int):
                    return f"{parsed['total']} Einträge"
                if "path" in parsed and isinstance(parsed["path"], str):
                    return _short_path(parsed["path"])
                return "OK"
            if isinstance(parsed, list):
                return f"{len(parsed)} Einträge"
        except ValueError:
            pass
    first = text.splitlines()[0].strip()
    if failed or first.startswith("Error:"):
        return _short_text(first.removeprefix("Error:").strip(), 44) or "Fehlgeschlagen"
    return _short_text(first, 36)
