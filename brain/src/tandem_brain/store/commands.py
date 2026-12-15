"""The Store's Bridge commands (CONTRACTS §2, §11): store.read, store.apply, settings.get, settings.set."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sys
from typing import Any

from tandem_brain.store import Store

DEFAULT_HOTKEYS: dict[str, Any] = {
    "talk": ["control", "option"],
    "type": ["option", "shift"],
    "area": ["control", "command"],
    "workspace": "Control+Alt+KeyJ" if sys.platform == "darwin" else "Control+Shift+KeyJ",
}


def _clean_chord(val: Any, fallback: list[str]) -> list[str]:
    if isinstance(val, list):
        cleaned = [str(x).strip().lower() for x in val if isinstance(x, str) and x.strip()]
        if len(cleaned) >= 2:
            return cleaned[:3]
    return list(fallback)


def _normalize_hotkeys(raw: Any, legacy_keys: Any = None) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    leg = legacy_keys if isinstance(legacy_keys, dict) else {}
    talk = _clean_chord(src.get("talk") or leg.get("talk"), DEFAULT_HOTKEYS["talk"])
    # senses' default write chord is option+shift on macOS when talk is control+option.
    raw_type = src.get("type") if "type" in src else leg.get("write")
    if raw_type == "off":
        raw_type = None
    type_chord = _clean_chord(raw_type, DEFAULT_HOTKEYS["type"])
    area = _clean_chord(src.get("area") or leg.get("highlight"), DEFAULT_HOTKEYS["area"])
    ws = src.get("workspace")
    workspace = ws.strip() if isinstance(ws, str) and ws.strip() else DEFAULT_HOTKEYS["workspace"]
    return {"talk": talk, "type": type_chord, "area": area, "workspace": workspace}


def _read_settings_json(home: Path | None) -> dict[str, Any]:
    if home is None:
        return {}
    path = Path(home) / "Data" / "settings.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _sync_hotkeys_to_settings_json(home: Path | None, hotkeys: dict[str, Any]) -> None:
    if home is None:
        return
    path = Path(home) / "Data" / "settings.json"
    current = _read_settings_json(home)
    keys = dict(current.get("keys")) if isinstance(current.get("keys"), dict) else {}
    keys["talk"] = list(hotkeys["talk"])
    keys["write"] = list(hotkeys["type"])
    keys["highlight"] = list(hotkeys["area"])
    current["keys"] = keys
    current["hotkeys"] = dict(hotkeys)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_text(json.dumps(current, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def store_commands(store: Store, *, home: Path | str | None = None) -> dict[str, Any]:
    root = Path(home) if home is not None else None

    def settings_get(_args: dict[str, Any]) -> dict[str, Any]:
        values = dict(store.settings_get())
        if root is not None or "hotkeys" in values:
            file_cfg = _read_settings_json(root)
            values["hotkeys"] = _normalize_hotkeys(
                values.get("hotkeys") or file_cfg.get("hotkeys"),
                file_cfg.get("keys"),
            )
        return values

    def settings_set(args: dict[str, Any]) -> dict[str, Any]:
        incoming = args.get("values")
        if isinstance(incoming, dict) and "hotkeys" in incoming:
            merged = dict(incoming)
            normalized = _normalize_hotkeys(incoming.get("hotkeys"), _read_settings_json(root).get("keys"))
            merged["hotkeys"] = normalized
            saved = store.settings_set(merged, by="you")
            _sync_hotkeys_to_settings_json(root, normalized)
            return {**saved, "hotkeys": normalized}
        return store.settings_set(incoming, by="you")

    return {
        "store.read": lambda args: store.read(args),
        "store.apply": lambda args: store.apply(args, by="you"),
        "settings.get": settings_get,
        "settings.set": settings_set,
    }
