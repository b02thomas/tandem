"""Project image indexing and scoped asset reading (workspace.read_asset)."""

import base64
import pytest

from tandem_brain.errors import CommandError
from tandem_brain.store import Store
from tandem_brain.workspace.onboarding import read_project_asset, sync_second_brain_projects

# Minimal valid 1x1 PNG
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def test_sync_indexes_images_and_repairs_legacy_code_rows(tmp_path):
    store = Store(tmp_path / "db.sqlite")
    projects_root = tmp_path / "Projekte"
    reisen = projects_root / "Reisen"
    (reisen / "assets").mkdir(parents=True)
    (reisen / "assets" / "map.png").write_bytes(PNG_BYTES)
    (reisen / "context").mkdir(parents=True)
    (reisen / "context" / "overview.md").write_text("# Reisen\n", encoding="utf-8")

    # Simulate an older workspace where map.png was mistakenly stored as k="code"
    store.apply({"entity": "project", "op": "insert", "data": {"id": "reisen", "name": "Reisen", "mono": "RE", "kw": ["Reisen"], "agent": None}}, by="system")
    store.apply({"entity": "project_file", "op": "insert", "data": {"id": "reisen:assets/map.png", "project": "reisen", "path": "assets/map.png", "k": "code", "t": "bad-binary", "lock": False}}, by="system")

    sync_second_brain_projects(projects_root, store)

    row = store.read({"entity": "project_file", "id": "reisen:assets/map.png"})[0]
    assert row["k"] == "img"
    assert "map.png" in row["t"]


def test_read_project_asset_returns_data_url_and_blocks_traversal(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    projects_root = tmp_path / "Projekte"
    reisen = projects_root / "Reisen"
    other = projects_root / "Secret"
    (reisen / "assets").mkdir(parents=True)
    (reisen / "research").mkdir(parents=True)
    other.mkdir(parents=True)
    (reisen / "assets" / "map.png").write_bytes(PNG_BYTES)
    (reisen / "AGENTS.md").write_text("# Rules\n", encoding="utf-8")
    (other / "private.png").write_bytes(PNG_BYTES)

    store = Store(tmp_path / "db.sqlite")
    store.settings_set({"secondBrain": {"root": str(tmp_path), "projects": str(projects_root)}}, by="you")
    sync_second_brain_projects(projects_root, store)

    res = read_project_asset(home, store, {"project": "reisen", "path": "assets/map.png"})
    assert res["mime"] == "image/png"
    assert res["dataUrl"].startswith("data:image/png;base64,")
    assert res["path"] == "assets/map.png"
    assert res["size"] == len(PNG_BYTES)

    # Relative path from a markdown file in research/
    rel_res = read_project_asset(home, store, {"project": "reisen", "path": "../assets/map.png", "base": "research/plan.md"})
    assert rel_res["path"] == "assets/map.png"

    # Path traversal outside project folder must be blocked
    with pytest.raises(CommandError) as exc:
        read_project_asset(home, store, {"project": "reisen", "path": "../Secret/private.png"})
    assert exc.value.code == "forbidden"

    # Non-image files must be rejected
    with pytest.raises(CommandError) as exc2:
        read_project_asset(home, store, {"project": "reisen", "path": "AGENTS.md"})
    assert exc2.value.code == "bad_args"
