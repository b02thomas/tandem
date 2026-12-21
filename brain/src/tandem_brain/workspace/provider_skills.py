"""Install only bundled instructions. Never replace or delete a user's edited skill."""
import json
from pathlib import Path

from tandem_brain.errors import CommandError
from tandem_brain.tools.mail import PROVIDERS, WRITE_TOOLS

PACKS = {
    "inbox-triage": ("Inbox triage", "Group unread messages by urgency and propose replies.",
                     "Use mail_search to find unread messages. Summarize deadlines with sender and subject. Draft replies in chat."),
    "mail-filing": ("Organize mail", "Group messages by project and preview filing decisions.",
                    "Use mail_history in batches. Group by project, list ambiguous items separately and preview destinations. Request approval per project before mail_organize."),
    "follow-up": ("Follow-up review", "Find unanswered conversations and suggest a short follow-up.",
                  "Ask for a time window. Use mail_search to compare sent messages against replies. Cite each conversation and draft a short follow-up in chat."),
}
CATALOG = {
    **{
        f"{app}-{slug}": {"app": app, "provider": label, "name": name, "description": desc, "steps": steps}
        for app, label in (("gmail", "Gmail"), ("outlook", "Outlook"))
        for slug, (name, desc, steps) in PACKS.items()
    },
    "drive-search-files": {
        "app": "drive", "provider": "Google Drive", "name": "Search & cite Drive files",
        "description": "Search connected Google Drive documents and cite sources without editing originals.",
        "steps": "Use connectors.drive_search to find relevant Drive files by query and summarize findings in research/.",
    },
    "drive-project-sync": {
        "app": "drive", "provider": "Google Drive", "name": "Project reference check",
        "description": "Compare project folder notes against latest Drive documents.",
        "steps": "Search Drive for documents matching the project name and report updates or missing references.",
    },
    "gcal-day-prep": {
        "app": "gcal", "provider": "Google Calendar", "name": "Daily meeting prep",
        "description": "Read today's calendar events and assemble concise meeting prep notes.",
        "steps": "Call calendar.read for today, match attendees against mail_search, and write a brief prep summary.",
    },
    "gcal-schedule-review": {
        "app": "gcal", "provider": "Google Calendar", "name": "Schedule & conflict check",
        "description": "Detect overlapping events and suggest clean reschedule slots before creating changes.",
        "steps": "Call calendar.read for the week, flag overlaps, and propose time adjustments via Approval-Card.",
    },
}


def _content(spec):
    provider = spec["provider"]
    name = spec["name"]
    triggers = [name.lower(), f"triage my {provider.lower()}" if name == "Inbox triage" else f"{provider.lower()} {name.lower()}"]
    return (f"---\nname: {provider} · {name}\ndescription: {spec['description']}\ntriggers: {json.dumps(triggers)}\n---\n"
            f"Use only an enabled {provider} account selected by the user. Ask if unclear. "
            f"{spec['steps']} Never send or modify mail without an approved card.\n").encode()


def _path(home, key):
    directory = Path(home) / "Skills"
    path = directory / key / "SKILL.md"
    if directory.is_symlink() or path.parent.is_symlink() or path.is_symlink():
        raise CommandError("bad_args", "Cannot manage linked skill paths.")
    return path


def listing(home):
    installed, protected = [], []
    for key, spec in CATALOG.items():
        try:
            path = _path(home, key)
            if path.exists():
                if path.is_file() and path.stat().st_size < 4096 and path.read_bytes() == _content(spec):
                    installed.append(key)
                else:
                    protected.append(key)
        except (CommandError, OSError):
            protected.append(key)
    return {"installed": installed, "protected": protected, "catalog": CATALOG,
            "read": ["mail_accounts", *sorted(PROVIDERS.keys() - WRITE_TOOLS)], "write": sorted(WRITE_TOOLS)}


def change(home, args):
    key, install = args.get("id"), args.get("install")
    if not isinstance(key, str) or key not in CATALOG or not isinstance(install, bool):
        raise CommandError("bad_args", "Choose a bundled skill.")
    path = _path(home, key)
    content = _content(CATALOG[key])
    try:
        if install:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as file:
                file.write(content)
        else:
            if not path.is_file() or path.stat().st_size != len(content) or path.read_bytes() != content:
                raise CommandError("bad_args", "Skill has changed. Your file was preserved.")
            path.unlink()
    except OSError as exc:
        raise CommandError("bad_args", "Could not change the skill. Check the workspace folder.") from exc
    return listing(home)
