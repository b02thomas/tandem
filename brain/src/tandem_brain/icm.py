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


def build_context(
    home: str | Path,
    *,
    project: str | None = None,
    task: str | None = None,
    active_view: str | None = None,
    store: Any = None,
) -> dict[str, Any]:
    """Assemble the canonical ICM prompt context for agents and `tandem context` CLI (CONTRACTS §15)."""
    root = Path(home).expanduser().resolve()
    profile = load_profile(root, store)
    parts: list[dict[str, str]] = []

    for rel in ("AGENTS.md", "CONTEXT.md", *(config_file(root, n).relative_to(root).as_posix() for n in ("owner.md", "voice.md")), "Memory/AGENTS.md"):
        text = _read_text(root / rel)
        if text:
            parts.append({"source": rel, "content": text})

    matched_skills = select_skills(root, task)
    for skill in matched_skills:
        parts.append({"source": f"Skills/{skill['name']}/SKILL.md", "content": skill["body"]})

    project_files: list[str] = []
    if project and str(project).strip():
        slug = str(project).strip()
        sb_root = Path(profile.get("secondBrainRoot") or "").expanduser() if profile.get("secondBrainRoot") else None
        candidates = [root / "Projekte" / slug]
        if sb_root:
            candidates.insert(0, sb_root / slug)
        if profile.get("projectsRoot"):  # the Second Brain's project folder, e.g. <root>/Projekte (onboarding)
            candidates.insert(0, Path(profile["projectsRoot"]).expanduser() / slug)
        for project_dir in candidates:
            ctx_dir = pick(project_dir, CONTEXT)
            if ctx_dir.is_dir():
                for md in sorted(ctx_dir.glob("*.md"))[:10]:
                    text = _read_text(md, max_chars=4000)
                    if text:
                        rel_name = f"Projekte/{slug}/{ctx_dir.name}/{md.name}"
                        project_files.append(rel_name)
                        parts.append({"source": rel_name, "content": text})
                break

    rendered = "\n\n".join(f"<!-- {p['source']} -->\n{p['content']}" for p in parts)
    if active_view:
        rendered = f"<!-- active_view -->\nActive view: {active_view}\n\n{rendered}"

    return {
        "profile": profile,
        "skills": [s["name"] for s in matched_skills],
        "project": project,
        "projectFiles": project_files,
        "parts": parts,
        "text": rendered,
    }
