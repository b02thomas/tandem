"""Freefall Screen-Agent Engine for Tandem (MIT-inspired by walidboulanouar/freefall).
Bridges DeepAgent & Gemini Live to native macOS `tandem-hands` (AXUIElement-first find,
change-gated ScreenCaptureKit frames, Fast Decision checks, and SafetyGate-guarded actions)."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Callable

from tandem_brain.screen.safety import SafetyGate

HandsRunner = Callable[[list[str], dict[str, str] | None], dict[str, Any]]


def _default_hands_binary() -> str | None:
    env_bin = os.environ.get("TANDEM_HANDS_BIN")
    if env_bin and Path(env_bin).is_file():
        return env_bin
    for candidate in (
        Path("/Applications/Tandem.app/Contents/MacOS/tandem-hands"),
        Path(__file__).resolve().parents[4] / "desktop" / "target" / "release" / "bundle" / "macos" / "Tandem.app" / "Contents" / "MacOS" / "tandem-hands",
        Path(__file__).resolve().parents[4] / "desktop" / "bin" / "tandem-hands",
    ):
        if candidate.is_file():
            return str(candidate)
    return None


def _subprocess_hands(args: list[str], env_extra: dict[str, str] | None = None) -> dict[str, Any]:
    binary = _default_hands_binary()
    if not binary:
        return {"ok": False, "error": "tandem-hands binary not found on this machine"}
    env = {**os.environ, **(env_extra or {})}
    try:
        proc = subprocess.run([binary, *args], capture_output=True, text=True, timeout=20, env=env, check=False)
    except Exception as exc:  # pragma: no cover - OS failure guard
        return {"ok": False, "error": str(exc)}
    raw = (proc.stdout or "").strip()
    if raw:
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            pass
    return {"ok": False, "error": (proc.stderr or raw or f"tandem-hands exited {proc.returncode}").strip()}


class FreefallScreenEngine:
    def __init__(self, *, runner: HandsRunner | None = None, gate: SafetyGate | None = None, cards: Any = None):
        self._run: HandsRunner = runner or _subprocess_hands
        self.gate = gate or SafetyGate()
        self.cards = cards
        self._last_frame_hash: str = ""

    def find(self, query: str, *, target: str = "front", limit: int = 8) -> dict[str, Any]:
        """AXUIElement-first UI element search with password-field masking & target-app isolation."""
        tgt = str(target or "front").strip() or "front"
        lim = max(1, min(25, int(limit or 8)))
        res = self._run(["freefall-find", tgt, str(query or ""), str(lim)], None)
        if not res.get("ok"):
            return {"ok": False, "error": res.get("error", "find failed"), "matches": []}
        matches = []
        for m in res.get("matches", [])[:lim]:
            clean = dict(m)
            if clean.get("secure"):
                clean.pop("value", None)
            matches.append(clean)
        return {"ok": True, "target": tgt, "window": res.get("window"), "matches": matches}

    def frame(self, *, target: str = "screen", max_px: int = 1024) -> dict[str, Any]:
        """Change-gated screen capture: returns changed=False when frame hash matches previous capture."""
        tgt = str(target or "screen").strip() or "screen"
        out_path = str(Path(tempfile.gettempdir()) / f"tandem-ff-{os.getpid()}.jpg")
        args = ["freefall-frame", out_path, tgt, str(max(320, min(2048, int(max_px or 1024))))]
        if self._last_frame_hash:
            args.append(self._last_frame_hash)
        res = self._run(args, None)
        if res.get("hash"):
            self._last_frame_hash = str(res["hash"])
        return res

    def check(self, *, goal: str, step: str = "", target_label: str = "", text: str = "", mode: str = "dry_run") -> dict[str, Any]:
        """Fast Decision check: evaluates risk, approval requirement, and emergency stop state."""
        verdict = self.gate.assess(action=step or goal, target_label=target_label, text=text, mode=mode, approved=False)
        return {
            "ok": True,
            "goal": goal,
            "done": False,
            "risky": verdict.risk == "high",
            "requires_approval": verdict.requires_approval,
            "aborted": self.gate.aborted,
            "paused": self.gate.paused,
            "reason": verdict.reason,
        }

    def act(
        self,
        *,
        action: str,
        target: str = "front",
        target_label: str = "",
        text: str = "",
        control_id: int | None = None,
        x: int | None = None,
        y: int | None = None,
        key: str = "",
        direction: str = "down",
        mode: str = "dry_run",
        approved: bool = False,
        secure_field: bool = False,
    ) -> dict[str, Any]:
        """Safety-gated UI action in dry_run, background (cursor stays put), or drive mode."""
        verdict = self.gate.assess(
            action=action,
            target_label=target_label,
            text=text,
            mode=mode,
            approved=approved,
            secure_field=secure_field,
        )
        if not verdict.allowed:
            card = None
            if verdict.requires_approval and self.cards is not None and hasattr(self.cards, "prepare"):
                card = self.cards.prepare(
                    kind="screen_action",
                    title=f"Approve screen action: {action}",
                    body=verdict.reason,
                    payload={"action": action, "target": target, "target_label": target_label, "text": text, "mode": verdict.mode},
                )
            return {"ok": False, "blocked": True, **verdict.to_dict(), **({"card": card} if card else {})}

        if verdict.dry_run:
            preview = self.find(target_label or text, target=target, limit=3) if (target_label or text) else {"matches": []}
            return {
                "ok": True,
                "dry_run": True,
                "mode": "dry_run",
                "action": action,
                "target": target,
                "target_label": target_label,
                "preview_matches": preview.get("matches", []),
                "note": "Dry-run only — no click or keypress was sent.",
            }

        step = self._build_hands_step(
            action=action, target_label=target_label, text=text, control_id=control_id, x=x, y=y, key=key, direction=direction
        )
        env_extra = {"BG": "1" if verdict.mode == "background" else "0"}
        res = self._run(["act", str(target or "front"), json.dumps([step])], env_extra)
        self.gate.history.append({"action": action, "target": target, "mode": verdict.mode, "ok": bool(res.get("ok"))})
        return {"ok": bool(res.get("ok")), "mode": verdict.mode, "action": action, "result": res}

    def run_task(
        self,
        *,
        goal: str,
        target: str = "front",
        mode: str = "dry_run",
        steps: list[dict[str, Any]] | None = None,
        approved: bool = False,
    ) -> dict[str, Any]:
        """Executes a multi-step Freefall task with per-step SafetyGate & Esc×2 / pause checks."""
        norm_mode = self.gate.normalize_mode(mode)
        if not steps:
            found = self.find(goal, target=target, limit=5)
            return {
                "ok": True,
                "goal": goal,
                "mode": norm_mode,
                "planned": True,
                "matches": found.get("matches", []),
                "note": "Discovered UI targets via AXUIElement; pass concrete steps to execute.",
            }
        executed: list[dict[str, Any]] = []
        for idx, st in enumerate(steps):
            if self.gate.aborted or self.gate.paused:
                return {
                    "ok": False,
                    "stopped": True,
                    "aborted": self.gate.aborted,
                    "paused": self.gate.paused,
                    "step_index": idx,
                    "executed": executed,
                }
            res = self.act(
                action=str(st.get("action") or st.get("do") or "click"),
                target=str(st.get("target") or target),
                target_label=str(st.get("target_label") or st.get("text") or st.get("field") or ""),
                text=str(st.get("value") or st.get("text") or ""),
                control_id=st.get("control_id"),
                x=st.get("x"),
                y=st.get("y"),
                key=str(st.get("key") or ""),
                direction=str(st.get("direction") or "down"),
                mode=norm_mode,
                approved=bool(approved or st.get("approved")),
            )
            executed.append(res)
            if not res.get("ok"):
                return {"ok": False, "goal": goal, "mode": norm_mode, "stopped_at": idx, "executed": executed}
        return {"ok": True, "goal": goal, "mode": norm_mode, "executed": executed}

    @staticmethod
    def _build_hands_step(
        *,
        action: str,
        target_label: str,
        text: str,
        control_id: int | None,
        x: int | None,
        y: int | None,
        key: str,
        direction: str,
    ) -> dict[str, Any]:
        act = action.strip().lower()
        if act in {"click", "click_text"}:
            if control_id is not None:
                return {"do": "click", "id": int(control_id)}
            if x is not None and y is not None:
                return {"do": "click_at", "x": int(x), "y": int(y)}
            return {"do": "click_text", "text": target_label or text}
        if act == "fill":
            return {"do": "fill", "field": target_label, "text": text}
        if act == "type":
            return {"do": "type", "text": text}
        if act in {"press", "key"}:
            return {"do": "key", "key": key or text or "return"}
        if act == "scroll":
            return {"do": "scroll", "direction": direction or "down", "amount": 4}
        return {"do": act, "text": target_label or text}
