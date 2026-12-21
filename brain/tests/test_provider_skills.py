import pytest
from tandem_brain.errors import CommandError
from tandem_brain.icm import select_skills
from tandem_brain.workspace.onboarding import workspace_commands


def test_provider_skill_lifecycle(tmp_path):
    commands = workspace_commands(tmp_path, None)
    change = commands["workspace.skill_change"]
    key = "gmail-inbox-triage"
    change({"id": key, "install": True})
    assert select_skills(tmp_path, "triage my gmail")[0]["name"] == "Gmail · Inbox triage"
    assert workspace_commands(tmp_path, None)["workspace.skill_list"]({})["installed"] == [key]
    change({"id": key, "install": False})
    assert not select_skills(tmp_path, "triage my gmail")
    with pytest.raises(CommandError):
        change({"id": "../unsafe", "install": True})


def test_edited_skill_is_preserved(tmp_path):
    change = workspace_commands(tmp_path, None)["workspace.skill_change"]
    key = "gmail-inbox-triage"
    change({"id": key, "install": True})
    path = tmp_path / "Skills" / key / "SKILL.md"
    path.write_text("custom")
    for install in (False, True):
        with pytest.raises(CommandError):
            change({"id": key, "install": install})
    assert path.read_text() == "custom"


def test_skill_folder_symlink_is_never_followed(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    home = tmp_path / "home"
    home.mkdir()
    (home / "Skills").symlink_to(outside, target_is_directory=True)
    change = workspace_commands(home, None)["workspace.skill_change"]
    with pytest.raises(CommandError):
        change({"id": "gmail-inbox-triage", "install": True})
    assert not list(outside.iterdir())
