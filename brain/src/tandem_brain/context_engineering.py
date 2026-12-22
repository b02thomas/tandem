"""M38: Progressive Skill-/Tool-Loading, Context Offloading & Auto-Thread Compression (Phase 9 · T38.1, T38.2)."""

from __future__ import annotations

from collections.abc import Sequence
import hashlib
from pathlib import Path
import re
from typing import Any

# Core tools kept lean on every turn (~15 tools instead of 95+).
CORE_TOOL_PREFIXES = (
    "memory.",
    "tasks.",
    "loops.",
    "skills.",
    "skill.",
    "cards.",
    "workspace.",
    "fs.",
    "news.podcast",
    "read_",
    "search_",
    "list_",
)

# Optional skill-bound tool groups loaded on demand when a skill is activated.
SKILL_TOOL_GROUPS: dict[str, tuple[str, ...]] = {
    "mail": ("mail.", "gmail.", "outlook."),
    "calendar": ("calendar.",),
    "documents": ("doc.", "files."),
    "computer-use": ("screen.", "browser.", "app."),
    "fitness": ("fitness.", "wearables."),
    "finance": ("finance.", "invoice.", "subscription."),
    "coding": ("git.", "shell."),
    "web-research": ("web.", "research."),
    "mac-tools": ("clipboard.", "apple_notes.", "reminders."),
}


def _tool_name(entry: Any) -> str:
    if isinstance(entry, str):
        return entry
    return str(getattr(entry, "name", None) or getattr(entry, "__name__", ""))


def group_for_tool(name: str) -> str | None:
    for group, prefixes in SKILL_TOOL_GROUPS.items():
        if any(name.startswith(p) for p in prefixes):
            return group
    return None


def is_core_tool(name: str) -> bool:
    return any(name.startswith(p) for p in CORE_TOOL_PREFIXES)


def partition_tools(
    tools: Sequence[Any],
    *,
    active_groups: Sequence[str] = (),
) -> tuple[list[Any], dict[str, int]]:
    """Return `(visible_tools, hidden_group_counts)` for Progressive Disclosure.

    Core tools and any explicitly activated skill group are included; all other specialized
    tool groups stay hidden until activated via `skill.activate(group)`.
    """
    active = {str(g).strip().lower() for g in active_groups if str(g).strip()}
    visible: list[Any] = []
    hidden: dict[str, int] = {}
    for entry in tools:
        name = _tool_name(entry)
        group = group_for_tool(name)
        if is_core_tool(name) or group is None or group in active:
            visible.append(entry)
        else:
            hidden[group] = hidden.get(group, 0) + 1
    return visible, hidden


def build_progressive_skill_hint(skills: Sequence[dict[str, Any]], hidden_groups: dict[str, int]) -> str:
    """Compact system prompt section listing available skills and on-demand tool groups."""
    lines = ["## Available Skills & On-Demand Tool Groups"]
    for sk in skills[:20]:
        desc = str(sk.get("description") or "").strip().splitlines()[0][:100] if sk.get("description") else ""
        lines.append(f"- `{sk.get('name')}`" + (f": {desc}" if desc else ""))
    if hidden_groups:
        grp_summary = ", ".join(f"{g} ({n} tools)" for g, n in sorted(hidden_groups.items()))
        lines.append(f"On-demand groups (call `skill.activate(name)` to load): {grp_summary}")
    return "\n".join(lines)


def offload_large_output(
    run_dir: str | Path,
    tool_name: str,
    output: str,
    *,
    threshold_bytes: int = 4096,
    preview_chars: int = 400,
) -> dict[str, Any]:
    """Save large tool outputs (>4 KB) to `runs/<runId>/offload/` and return a compact preview + file path."""
    text = str(output or "")
    raw_bytes = text.encode("utf-8", errors="replace")
    if len(raw_bytes) <= threshold_bytes:
        return {"offloaded": False, "content": text, "bytes": len(raw_bytes)}
    offload_dir = Path(run_dir) / "offload"
    offload_dir.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", tool_name).strip("_")[:40] or "tool"
    digest = hashlib.sha256(raw_bytes).hexdigest()[:10]
    target = offload_dir / f"{slug}-{digest}.txt"
    target.write_text(text, encoding="utf-8")
    preview = text[:preview_chars].rstrip()
    summary = (
        f"{preview}\n\n"
        f"[Output offloaded: {len(raw_bytes)} bytes saved to {target}. "
        f"Read specific sections from that file if needed.]"
    )
    return {
        "offloaded": True,
        "path": str(target),
        "bytes": len(raw_bytes),
        "content": summary,
    }


def estimate_messages_tokens(messages: Sequence[dict[str, Any]]) -> int:
    total_chars = sum(len(str(m.get("content") or m.get("text") or "")) for m in messages)
    return max(0, total_chars // 4)


def compress_thread_messages(
    messages: Sequence[dict[str, Any]],
    *,
    max_tokens: int = 12_000,
    keep_recent: int = 6,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Summarize older thread messages into one compact system note when token budget is exceeded."""
    msgs = list(messages)
    before = estimate_messages_tokens(msgs)
    if before <= max_tokens or len(msgs) <= keep_recent:
        return msgs, {"compressed": False, "beforeTokens": before, "afterTokens": before, "summarizedCount": 0}
    older = msgs[:-keep_recent]
    recent = msgs[-keep_recent:]
    bullets: list[str] = []
    for m in older:
        role = str(m.get("role") or m.get("who") or "msg")
        txt = re.sub(r"\s+", " ", str(m.get("content") or m.get("text") or "")).strip()
        if txt:
            bullets.append(f"- [{role}] {txt[:140]}")
    digest = "Earlier thread summary (compressed to prevent context rot):\n" + "\n".join(bullets[:24])
    compressed = [{"role": "system", "content": digest}, *recent]
    after = estimate_messages_tokens(compressed)
    return compressed, {
        "compressed": True,
        "beforeTokens": before,
        "afterTokens": after,
        "summarizedCount": len(older),
    }
