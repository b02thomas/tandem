"""ICM Context & Skill Loader (Phase 2 M16 T16.1): selective context assembly without dumping the whole workspace."""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any

import yaml

from tandem_brain.folders import CONTEXT, config_file, pick
from tandem_brain.workspace.onboarding import load_profile

_FM = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)


def _read_text(path: Path, max_chars: int = 8000) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()[:max_chars]
    except OSError:
        return ""


def parse_skill(path: Path) -> dict[str, Any]:
    raw = _read_text(path, max_chars=12_000)
    meta: dict[str, Any] = {}
    body = raw
    m = _FM.match(raw)
    if m:
        try:
            loaded = yaml.safe_load(m.group(1))
            if isinstance(loaded, dict):
                meta = loaded
        except yaml.YAMLError:
            pass
        body = m.group(2).strip()
    triggers = [str(t).strip().lower() for t in (meta.get("triggers") or []) if str(t).strip()]
    return {
        "name": str(meta.get("name") or path.parent.name),
        "path": str(path),
        "triggers": triggers,
        "body": body,
    }


def list_skills(home: str | Path) -> list[dict[str, Any]]:
    skills_dir = Path(home) / "Skills"
    if not skills_dir.is_dir():
        return []
    return [parse_skill(p) for p in sorted(skills_dir.glob("*/SKILL.md"))]


def select_skills(home: str | Path, task: str | None, *, max_skills: int = 3) -> list[dict[str, Any]]:
    """Return only skills whose trigger keywords match `task` (never dumps all skills indiscriminately)."""
    if not task or not str(task).strip():
        return []
    tokens = set(re.findall(r"[a-z0-9äöüß-]+", str(task).lower()))
    low = str(task).lower()
    scored: list[tuple[int, dict[str, Any]]] = []
    for skill in list_skills(home):
        hits = sum(1 for trig in skill["triggers"] if trig in tokens or trig in low)
        if hits > 0:
            scored.append((hits, skill))
    scored.sort(key=lambda item: (-item[0], item[1]["name"]))
    return [skill for _, skill in scored[:max_skills]]


_IGNORE_DIRS = {".git", "node_modules", ".venv", "__pycache__", "target", "dist", "build", ".next"}


def _compact_tree(folder: Path, *, max_entries: int = 40) -> str:
    if not folder.is_dir():
        return ""
    lines: list[str] = []
    for entry in sorted(folder.iterdir(), key=lambda p: (not p.is_dir(), p.name.casefold())):
        if entry.name.startswith(".") or entry.name in _IGNORE_DIRS:
            continue
        if len(lines) >= max_entries:
            lines.append("... (truncated)")
            break
        if entry.is_dir():
            sub_count = sum(1 for c in entry.iterdir() if not c.name.startswith(".") and c.name not in _IGNORE_DIRS)
            lines.append(f"- {entry.name}/ ({sub_count} items)")
        else:
            lines.append(f"- {entry.name}")
    return "\n".join(lines)


def _score_relevance(text: str, task: str | None) -> int:
    if not task or not str(task).strip():
        return 0
    tokens = set(re.findall(r"[a-z0-9äöüß_-]{3,}", str(task).lower()))
    low = text.lower()
    return sum(1 for tok in tokens if tok in low)


def _approx_tokens(text: str) -> int:
    return max(1, len(text) // 4) if text else 0


def build_context(
    home: str | Path,
    *,
    project: str | None = None,
    folder: str | Path | None = None,
    task: str | None = None,
    active_view: str | None = None,
    budget_tokens: int = 0,
    include_deliverables: bool = True,
    store: Any = None,
) -> dict[str, Any]:
    """Assemble the canonical 4-layer ICM prompt context for agents and `tandem context` CLI (CONTRACTS §15, Phase 8 M37)."""
    root = Path(home).expanduser().resolve()
    profile = load_profile(root, store)
    parts: list[dict[str, str]] = []
    used_tokens = 0

    def _add(source: str, content: str) -> bool:
        nonlocal used_tokens
        body = content.strip()
        if not body:
            return False
        toks = _approx_tokens(body)
        if budget_tokens and budget_tokens > 0:
            rem = budget_tokens - used_tokens
            if rem <= 20:
                return False
            if toks > rem:
                body = body[: max(80, rem * 4)] + "\n[budget truncated]"
                toks = _approx_tokens(body)
        parts.append({"source": source, "content": body})
        used_tokens += toks
        return True

    # Layer 1: Rules & Identity
    for rel in ("AGENTS.md", "CONTEXT.md", *(config_file(root, n).relative_to(root).as_posix() for n in ("owner.md", "voice.md")), "Memory/AGENTS.md"):
        text = _read_text(root / rel)
        if text:
            _add(rel, text)

    # Layer 4 (matched early so relevant skill instructions are never starved)
    matched_skills = select_skills(root, task)
    for skill in matched_skills:
        _add(f"Skills/{skill['name']}/SKILL.md", skill["body"])

    # Resolve target project/folder directory
    target_dir: Path | None = None
    label = project or ""
    if folder:
        cand = Path(folder).expanduser().resolve()
        if cand.is_dir():
            target_dir = cand
            label = label or cand.name
    elif project and str(project).strip():
        slug = str(project).strip()
        sb_root = Path(profile.get("secondBrainRoot") or "").expanduser() if profile.get("secondBrainRoot") else None
        candidates = [root / "Projekte" / slug]
        if sb_root:
            candidates.insert(0, sb_root / slug)
        if profile.get("projectsRoot"):
            candidates.insert(0, Path(profile["projectsRoot"]).expanduser() / slug)
        for cand in candidates:
            if cand.is_dir():
                target_dir = cand
                break

    project_files: list[str] = []
    deliverable_index: list[str] = []
    if target_dir is not None:
        # Project AGENTS.md + compact tree
        proj_agents = _read_text(target_dir / "AGENTS.md", max_chars=4000)
        if proj_agents:
            _add(f"{label}/AGENTS.md", proj_agents)
        tree = _compact_tree(target_dir)
        if tree:
            _add(f"{label}/tree", tree)

        # Layer 2: context/*.md ranked by task relevance then recency
        ctx_dir = pick(target_dir, CONTEXT)
        if ctx_dir.is_dir():
            md_files = list(ctx_dir.glob("*.md"))
            scored: list[tuple[int, float, Path, str]] = []
            for md in md_files:
                text = _read_text(md, max_chars=4000)
                if not text:
                    continue
                try:
                    mtime = md.stat().st_mtime
                except OSError:
                    mtime = 0.0
                scored.append((_score_relevance(f"{md.name}\n{text}", task), mtime, md, text))
            scored.sort(key=lambda item: (-item[0], -item[1], item[2].name))
            for _, _, md, text in scored[:10]:
                rel_name = f"Projekte/{label}/{ctx_dir.name}/{md.name}"
                if _add(rel_name, text):
                    project_files.append(rel_name)

        # Layer 3: deliverables/, research/, sources/ compact index
        if include_deliverables:
            for slot in ("deliverables", "research", "sources"):
                sdir = target_dir / slot
                if not sdir.is_dir():
                    continue
                files = sorted(
                    (f for f in sdir.iterdir() if f.is_file() and not f.name.startswith(".")),
                    key=lambda p: p.name.casefold(),
                )[:20]
                if files:
                    lines = [f"- {slot}/{f.name} ({f.stat().st_size} B)" for f in files]
                    deliverable_index.extend(f"{slot}/{f.name}" for f in files)
                    _add(f"{label}/{slot}/index", "\n".join(lines))

    rendered = "\n\n".join(f"<!-- {p['source']} -->\n{p['content']}" for p in parts)
    if active_view:
        rendered = f"<!-- active_view -->\nActive view: {active_view}\n\n{rendered}"

    return {
        "profile": profile,
        "skills": [s["name"] for s in matched_skills],
        "project": label or project,
        "folder": str(target_dir) if target_dir else None,
        "projectFiles": project_files,
        "deliverables": deliverable_index,
        "budgetTokens": budget_tokens,
        "estimatedTokens": used_tokens,
        "parts": parts,
        "text": rendered,
    }
