"""M40 · T40.3: Native macOS Everyday Tools (Clipboard, Apple Notes, Reminders).

All AppleScript invocations pass user text via argv (`on run argv`) to prevent any script injection.
"""

from __future__ import annotations

import subprocess
import sys
from typing import Any


def _is_macos() -> bool:
    return sys.platform == "darwin"


def clipboard_read() -> dict[str, Any]:
    if not _is_macos():
        return {"ok": False, "error": "macOS only"}
    res = subprocess.run(["pbpaste"], capture_output=True, text=True, timeout=5, check=False)
    return {"ok": res.returncode == 0, "text": res.stdout[:16_000]}


def clipboard_write(text: str) -> dict[str, Any]:
    if not _is_macos():
        return {"ok": False, "error": "macOS only"}
    res = subprocess.run(["pbcopy"], input=str(text or ""), text=True, capture_output=True, timeout=5, check=False)
    return {"ok": res.returncode == 0, "length": len(str(text or ""))}


def apple_notes_search(query: str, *, limit: int = 10) -> dict[str, Any]:
    if not _is_macos():
        return {"ok": False, "error": "macOS only", "notes": []}
    script = """
on run argv
  set q to item 1 of argv
  set lim to (item 2 of argv) as integer
  set out to {}
  tell application "Notes"
    repeat with n in (notes whose name contains q or body contains q)
      set end of out to (name of n as string)
      if (count of out) >= lim then exit repeat
    end repeat
  end tell
  set AppleScript's text item delimiters to linefeed
  return out as string
end run
"""
    res = subprocess.run(["osascript", "-e", script, str(query or ""), str(max(1, min(30, int(limit))))],
                         capture_output=True, text=True, timeout=10, check=False)
    if res.returncode != 0:
        return {"ok": False, "error": res.stderr.strip(), "notes": []}
    titles = [line.strip() for line in res.stdout.splitlines() if line.strip()]
    return {"ok": True, "notes": titles}


def apple_notes_create(title: str, body: str) -> dict[str, Any]:
    if not _is_macos():
        return {"ok": False, "error": "macOS only"}
    script = """
on run argv
  set t to item 1 of argv
  set b to item 2 of argv
  tell application "Notes"
    make new note with properties {name:t, body:b}
  end tell
  return "ok"
end run
"""
    res = subprocess.run(["osascript", "-e", script, str(title or "Tandem Note"), str(body or "")],
                         capture_output=True, text=True, timeout=10, check=False)
    return {"ok": res.returncode == 0, "error": res.stderr.strip() if res.returncode != 0 else ""}


def reminders_create(title: str, *, list_name: str = "") -> dict[str, Any]:
    if not _is_macos():
        return {"ok": False, "error": "macOS only"}
    script = """
on run argv
  set t to item 1 of argv
  set ln to item 2 of argv
  tell application "Reminders"
    if ln is "" then
      make new reminder with properties {name:t}
    else
      make new reminder at list ln with properties {name:t}
    end if
  end tell
  return "ok"
end run
"""
    res = subprocess.run(["osascript", "-e", script, str(title or "").strip(), str(list_name or "").strip()],
                         capture_output=True, text=True, timeout=10, check=False)
    return {"ok": res.returncode == 0, "error": res.stderr.strip() if res.returncode != 0 else ""}
