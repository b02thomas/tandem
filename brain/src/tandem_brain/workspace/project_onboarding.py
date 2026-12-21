"""Project Onboarding (Phase 8 M36): generate AGENTS.md + CLAUDE.md (@AGENTS.md import) + CONTEXT.md and standard
project folders (`sources/` read-only, `research/`, `notes/`).

One shared core powers both:
1. `tandem project onboard <name>` (CLI)
2. Tandem Chat / UI Approval-Cards (`kind: "project_onboard"`) — never writes to disk before approval.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from tandem_brain.errors import CommandError

CARD_KIND = "project_onboard"
PROJECT_TYPES = ("code", "client", "research", "personal")
DEFAULT_DIRS = ("sources", "research", "notes")
OPTIONAL_DIRS = ("decisions", "assets")
ALLOWED_DIRS = frozenset(DEFAULT_DIRS + OPTIONAL_DIRS)


def slugify_project(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").strip().lower()).strip("-")
    if not slug:
        raise CommandError("bad_args", "Project name must contain letters or digits")
    return slug


def _one_line(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _agents_md(slug: str, name: str, project_type: str, goal: str, dirs: list[str]) -> str:
    safe_name = _one_line(name)
    goal_line = _one_line(goal) or "Describe the main outcome of this project."
    dir_lines = [
        f"- `{d}/` — read-only source material; never edit or delete" if d == "sources" else f"- `{d}/`"
        for d in dirs
    ]
    return "\n".join([
        f"# {safe_name} — AGENTS.md",
        "",
        f"> Type: `{project_type}` · Project folder: `projects/{slug}/`",
        "",
        "## Goal",
        goal_line,
        "",
        "## Structure",
        *dir_lines,
        "",
        "## Working Rules",
        "- Read `CONTEXT.md` and this `AGENTS.md` before making changes.",
        "- Never edit or delete files in `sources/`.",
        "- Store drafts, findings, and outputs in `research/` or `notes/`.",
        "- Ask for approval before destructive or external actions.",
        "",
    ])


def _claude_md() -> str:
    return "\n".join([
        "@AGENTS.md",
        "",
        "# Claude-specific notes",
        "- Follow the shared rules imported from `AGENTS.md` (keep one source of truth).",
        "",
    ])


def _context_md(slug: str, name: str, project_type: str, goal: str) -> str:
    safe_name = _one_line(name)
    goal_line = _one_line(goal) or "Pending initial brief."
    return "\n".join([
        f"# {safe_name} — CONTEXT.md",
        "",
        f"- Slug: `{slug}`",
        f"- Type: `{project_type}`",
        f"- Goal: {goal_line}",
        "- Status: active",
        "",
    ])


def plan_project(
    home: str | Path,
    name: str,
    *,
    project_type: str = "code",
    goal: str = "",
    dirs: list[str] | tuple[str, ...] | None = None,
    include_claude_import: bool = True,
) -> dict[str, Any]:
    """Build an onboarding plan without touching the filesystem."""
    root = Path(home).expanduser().resolve()
    clean_name = str(name or "").strip()
    slug = slugify_project(clean_name)
    ptype = project_type if project_type in PROJECT_TYPES else "code"
    chosen_dirs = [d.strip("/").lower() for d in (dirs or DEFAULT_DIRS) if d and d.strip("/").lower() in ALLOWED_DIRS]
    if not chosen_dirs:
        chosen_dirs = list(DEFAULT_DIRS)
    # Deduplicate preserving order
    chosen_dirs = list(dict.fromkeys(chosen_dirs))

    projects_root = (root / "projects").resolve()
    target_dir = (projects_root / slug).resolve()
    if not target_dir.is_relative_to(projects_root):
        raise CommandError("blocked", "Project path escapes projects/ directory")
    files: dict[str, str] = {
        "AGENTS.md": _agents_md(slug, clean_name, ptype, goal, chosen_dirs),
        "CONTEXT.md": _context_md(slug, clean_name, ptype, goal),
    }
    if include_claude_import:
        files["CLAUDE.md"] = _claude_md()

    existing_files = [rel for rel in files if (target_dir / rel).exists()]
    return {
        "slug": slug,
        "name": clean_name,
        "type": ptype,
        "goal": goal.strip(),
        "path": str(target_dir),
        "dirs": chosen_dirs,
        "files": files,
        "existing": existing_files,
        "include_claude_import": bool(include_claude_import),
    }


def prepare_card(cards: Any, plan: dict[str, Any]) -> str:
    """Create a Prepared approval card before writing any project files."""
    file_list = ", ".join(plan["files"].keys())
    return cards.prepare({
        "kind": CARD_KIND,
        "app": "tandem",
        "agent": "main",
        "tool": "project.onboard",
        "cta": "Accept & create",
        "title": f"Onboard project: {plan['name']}",
        "why": f"Creates projects/{plan['slug']}/ with {file_list} and folders {', '.join(plan['dirs'])}.",
        "fields": {
            "slug": plan["slug"],
            "name": plan["name"],
            "type": plan["type"],
            "goal": plan["goal"],
            "dirs": plan["dirs"],
            "include_claude_import": plan["include_claude_import"],
            "files": list(plan["files"].keys()),
        },
    })


def apply_onboarding(
    home: str | Path,
    store: Any | None,
    plan: dict[str, Any],
    *,
    force: bool = False,
) -> dict[str, Any]:
    """Write planned directories and files safely (skips existing files unless force=True)."""
    projects_root = (Path(home).expanduser().resolve() / "projects").resolve()
    target_dir = (Path(plan["path"]) if plan.get("path") else projects_root / plan["slug"]).resolve()
    if not target_dir.is_relative_to(projects_root):
        raise CommandError("blocked", "Project path escapes projects/ directory")
    target_dir.mkdir(parents=True, exist_ok=True)
    created_dirs: list[str] = []
    for rel_dir in plan["dirs"]:
        dpath = target_dir / rel_dir
        if not dpath.exists():
            dpath.mkdir(parents=True, exist_ok=True)
            created_dirs.append(rel_dir)

    written_files: list[str] = []
    skipped_files: list[str] = []
    for rel_file, content in plan["files"].items():
        fpath = target_dir / rel_file
        if fpath.exists() and not force:
            skipped_files.append(rel_file)
            continue
        fpath.write_text(content, encoding="utf-8")
        written_files.append(rel_file)

    if store is not None:
        slug = plan["slug"]
        proj_data = {"id": slug, "name": plan["name"], "path": str(target_dir), "k": plan["type"]}
        existing = store.read({"entity": "project", "id": slug})
        try:
            if existing:
                store.apply({"entity": "project", "op": "update", "id": slug, "data": {"name": plan["name"]}}, by="you")
            else:
                store.apply({"entity": "project", "op": "insert", "data": proj_data}, by="you")
        except Exception:
            # Project schema variations must not break disk onboarding.
            pass

    return {
        "status": "onboarded",
        "slug": plan["slug"],
        "path": str(target_dir),
        "created_dirs": created_dirs,
        "written_files": written_files,
        "skipped_files": skipped_files,
    }


def execute_card(home: str | Path, store: Any, card: dict[str, Any]) -> dict[str, Any]:
    """Execute an approved `project_onboard` card."""
    fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
    name = str(fields.get("name") or fields.get("slug") or "").strip()
    if not name:
        raise CommandError("bad_card", "project_onboard card is missing project name")
    plan = plan_project(
        home,
        name,
        project_type=str(fields.get("type") or "code"),
        goal=str(fields.get("goal") or ""),
        dirs=fields.get("dirs") if isinstance(fields.get("dirs"), list) else None,
        include_claude_import=bool(fields.get("include_claude_import", True)),
    )
    return apply_onboarding(home, store, plan, force=bool(fields.get("force", False)))
