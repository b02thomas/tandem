"""M39 · T39.3: Skill-Creator tools (`skills.create`, `skills.list`, `skills.test`)."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
import re
from typing import Any
import yaml

from tandem_brain.icm import list_skills, parse_skill


def _safe_slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9-]+", "-", str(name or "").strip().lower()).strip("-")
    if not slug or slug in (".", ".."):
        raise ValueError("Invalid skill name")
    return slug


def create_skill(
    home: str | Path,
    name: str,
    *,
    description: str,
    steps: Sequence[str],
    triggers: Sequence[str] = (),
    project_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Create a valid `SKILL.md` folder under `~/Tandem/Skills/` or `<project>/skills/`."""
    slug = _safe_slug(name)
    base = Path(project_dir).expanduser().resolve() / "skills" if project_dir else Path(home).expanduser().resolve() / "Skills"
    skill_dir = base / slug
    skill_dir.mkdir(parents=True, exist_ok=True)
    target = skill_dir / "SKILL.md"
    fm = {
        "name": slug,
        "description": str(description or slug).strip(),
        "triggers": [str(t).strip().lower() for t in triggers if str(t).strip()],
    }
    body_lines = [
        f"# {slug}",
        "",
        str(description or "").strip(),
        "",
        "## Steps",
        *[f"{i + 1}. {str(s).strip()}" for i, s in enumerate(steps) if str(s).strip()],
        "",
    ]
    content = "---\n" + yaml.safe_dump(fm, sort_keys=False, allow_unicode=True).strip() + "\n---\n\n" + "\n".join(body_lines)
    target.write_text(content, encoding="utf-8")
    return {"ok": True, "name": slug, "path": str(target), "triggers": fm["triggers"]}


def test_skill(home: str | Path, name: str, sample_task: str) -> dict[str, Any]:
    """Validate a skill's YAML frontmatter and check whether its triggers match `sample_task`."""
    slug = _safe_slug(name)
    path = Path(home).expanduser().resolve() / "Skills" / slug / "SKILL.md"
    if not path.is_file():
        return {"ok": False, "error": f"Skill not found: {slug}"}
    parsed = parse_skill(path)
    low = str(sample_task or "").lower()
    matched = [t for t in parsed.get("triggers") or [] if t in low]
    return {
        "ok": True,
        "name": parsed["name"],
        "path": str(path),
        "matchedTriggers": matched,
        "wouldActivate": bool(matched),
        "hasSteps": "## steps" in parsed.get("body", "").lower() or "1." in parsed.get("body", ""),
    }


def list_skill_summaries(home: str | Path) -> list[dict[str, Any]]:
    return [
        {"name": s["name"], "triggers": s["triggers"], "path": s["path"]}
        for s in list_skills(home)
    ]
