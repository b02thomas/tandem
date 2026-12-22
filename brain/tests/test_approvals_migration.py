"""Existing workspaces get the mail write tools in approvals.md once; an owner's later removal sticks."""

from pathlib import Path

from tandem_brain.calendar_service import WRITE_TOOLS as CALENDAR_WRITE_TOOLS
from tandem_brain.harness import approval_tools
from tandem_brain.tools.mail import WRITE_TOOLS
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, ensure_approval_tools

NAMES = sorted(WRITE_TOOLS)


def test_template_already_lists_every_mail_write_tool(tmp_path):
    assert WRITE_TOOLS <= approval_tools(TEMPLATE_ROOT)
    (tmp_path / "_config").mkdir()
    (tmp_path / "_config" / "approvals.md").write_text((TEMPLATE_ROOT / "config" / "approvals.md").read_text())
    assert ensure_approval_tools(tmp_path, NAMES) == []


def test_old_workspace_gets_them_once_and_keeps_its_own_lines(tmp_path):
    (tmp_path / "_config").mkdir()
    path = tmp_path / "_config" / "approvals.md"
    path.write_text("# Approval-required tools\n\n- `create_event`\n- `mail_send`\n")
    added = ensure_approval_tools(tmp_path, NAMES)
    assert "mail_send" not in added and set(added) == WRITE_TOOLS - {"mail_send"}
    assert WRITE_TOOLS | {"create_event"} <= approval_tools(tmp_path)
    path.write_text(path.read_text().replace("- `mail_trash`\n", ""))
    assert ensure_approval_tools(tmp_path, NAMES) == []
    assert "mail_trash" not in approval_tools(tmp_path)


def test_no_approvals_file_is_left_alone(tmp_path):
    assert ensure_approval_tools(tmp_path, NAMES) == []
    assert not (tmp_path / "_config").exists()


def test_calendar_changes_are_added_once_beside_the_mail_section(tmp_path):
    names = sorted(CALENDAR_WRITE_TOOLS - {"create_event"})
    assert CALENDAR_WRITE_TOOLS <= approval_tools(TEMPLATE_ROOT)
    (tmp_path / "config").mkdir()
    path = tmp_path / "config" / "approvals.md"
    path.write_text("# Approval-required tools\n\n- `create_event`\n")
    ensure_approval_tools(tmp_path, NAMES)
    assert ensure_approval_tools(tmp_path, names, "calendar") == names
    assert WRITE_TOOLS | CALENDAR_WRITE_TOOLS <= approval_tools(tmp_path)
    path.write_text(path.read_text().replace("- `calendar.delete`\n", ""))
    assert ensure_approval_tools(tmp_path, names, "calendar") == []
    assert "calendar.delete" not in approval_tools(tmp_path)
