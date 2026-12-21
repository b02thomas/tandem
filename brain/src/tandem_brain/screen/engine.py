"""Freefall Screen-Agent Engine for Tandem (MIT-inspired by walidboulanouar/freefall + Notchling patterns).
Bridges DeepAgent & Gemini Live to native macOS `tandem-hands` (AXUIElement-first find,
change-gated ScreenCaptureKit frames, Fast Decision checks, Closed-Loop verification,
stall/loop detection, and SafetyGate-guarded actions)."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any, Callable

from tandem_brain.screen.safety import SafetyGate

HandsRunner = Callable[[list[str], dict[str, str] | None], dict[str, Any]]
MAX_TASK_STEPS = 30
MAX_TASK_SECONDS = 300.0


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


def _normalize_target(target: str | None) -> str:
    tgt = str(target or "front").strip()
    return tgt if tgt else "front"


class FreefallScreenEngine:
    def __init__(self, *, runner: HandsRunner | None = None, gate: SafetyGate | None = None, cards: Any = None):
        self._run: HandsRunner = runner or _subprocess_hands
        self.gate = gate or SafetyGate()
        self.cards = cards
        self._last_frame_hash: str = ""
        self._last_shot_file: str = ""
        self._unchanged_streak: int = 0
        self._last_action_sig: str = ""
        self._repeat_streak: int = 0

    def windows(self) -> dict[str, Any]:
        """List visible macOS windows and frontmost app via tandem-hands (M31 · T31.2)."""
        res = self._run(["list-windows"], None)
        if not res.get("ok"):
            return {"ok": False, "error": res.get("error", "Could not list windows"), "windows": []}
        return {
            "ok": True,
            "front": res.get("front", ""),
            "count": int(res.get("count", len(res.get("windows", [])))),
            "windows": res.get("windows", []),
        }

    def find(self, query: str, *, target: str = "front", limit: int = 8) -> dict[str, Any]:
        """AXUIElement-first UI element search with password-field masking & prompt-injection framing."""
        tgt = _normalize_target(target)
        verdict = self.gate.assess(action="read", target=tgt, target_label=str(query or ""), mode="dry_run")
        if not verdict.allowed:
            return {"ok": False, "blocked": True, "error": verdict.reason, "matches": []}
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
        return {
            "ok": True,
            "target": tgt,
            "window": res.get("window"),
            "matches": matches,
            "untrusted_ui_data": True,
        }

    def frame(self, *, target: str = "screen", max_px: int = 1024) -> dict[str, Any]:
        """Change-gated screen capture: deletes prior temp file (Constant-Cost pattern from Notchling)."""
        tgt = _normalize_target(target) if target != "screen" else "screen"
        if tgt != "screen":
            verdict = self.gate.assess(action="read", target=tgt, mode="dry_run")
            if not verdict.allowed:
                return {"ok": False, "blocked": True, "error": verdict.reason}
        if self._last_shot_file:
            try:
                Path(self._last_shot_file).unlink(missing_ok=True)
            except OSError:
                pass
            self._last_shot_file = ""
        out_path = str(Path(tempfile.gettempdir()) / f"tandem-ff-{os.getpid()}-{int(time.time() * 1000) % 100000}.jpg")
        args = ["freefall-frame", out_path, tgt, str(max(320, min(2048, int(max_px or 1024))))]
        if self._last_frame_hash:
            args.append(self._last_frame_hash)
        res = self._run(args, None)
        if res.get("hash"):
            self._last_frame_hash = str(res["hash"])
        if res.get("file") and res.get("changed", True):
            self._last_shot_file = str(res["file"])
        return res

    def screenshot(self, *, target: str = "front", max_px: int = 1024) -> dict[str, Any]:
        """Capture a single fresh, change-gated screenshot for vision fallback (M31 · T31.2)."""
        res = self.frame(target=target or "front", max_px=max_px)
        return {**res, "untrusted_ui_data": True}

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
            "stalled": self._unchanged_streak >= 2 or self._repeat_streak >= 2,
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
        to_x: int | None = None,
        to_y: int | None = None,
        key: str = "",
        direction: str = "down",
        seconds: float | None = None,
        mode: str = "dry_run",
        approved: bool = False,
        secure_field: bool = False,
    ) -> dict[str, Any]:
        """Safety-gated UI action in dry_run, background (cursor stays put), or drive mode."""
        tgt = _normalize_target(target)
        verdict = self.gate.assess(
            action=action,
            target=tgt,
            target_label=target_label,
            text=text,
            mode=mode,
            approved=approved,
            secure_field=secure_field,
        )
        if not verdict.allowed:
            card = None
            if verdict.requires_approval and self.cards is not None and hasattr(self.cards, "prepare"):
                card = self.cards.prepare({
                    "kind": "action",
                    "app": "tandem",
                    "cta": "Approve screen action",
                    "tool": "screen.act",
                    "title": f"Approve screen action: {action}",
                    "goal": f"{action} on {target_label or tgt}",
                    "why": verdict.reason,
                    "fields": {"action": action, "target": tgt, "target_label": target_label, "text": text, "mode": verdict.mode},
                })
            return {"ok": False, "blocked": True, **verdict.to_dict(), **({"card": card} if card else {})}

        if verdict.dry_run:
            preview = self.find(target_label or text, target=tgt, limit=3) if (target_label or text) else {"matches": []}
            return {
                "ok": True,
                "dry_run": True,
                "mode": "dry_run",
                "action": action,
                "target": tgt,
                "target_label": target_label,
                "preview_matches": preview.get("matches", []),
                "note": "Dry-run only — no click or keypress was sent.",
            }

        step = self._build_hands_step(
            action=action,
            target_label=target_label,
            text=text,
            control_id=control_id,
            x=x,
            y=y,
            to_x=to_x,
            to_y=to_y,
            key=key,
            direction=direction,
            seconds=seconds,
            confirmed=approved,
        )
        plan: dict[str, Any] = {"steps": [step]}
        if tgt.startswith("window:") and tgt[7:].isdigit():
            plan["window"] = int(tgt[7:])
        elif tgt.startswith("app:"):
            plan["app"] = tgt[4:]
        elif tgt != "front":
            plan["app"] = tgt

        # Closed-loop check + repeat-loop detection (M31 · T31.3)
        sig = json.dumps({"t": tgt, "s": step}, sort_keys=True)
        if sig == self._last_action_sig:
            self._repeat_streak += 1
        else:
            self._repeat_streak = 0
            self._last_action_sig = sig

        env_extra = {"BG": "1" if verdict.mode == "background" else "0"}
        res = self._run(["act", json.dumps(plan)], env_extra)
        ok = bool(res.get("ok"))
        changed = bool(res.get("done")) if ok else False
        if changed:
            self._unchanged_streak = 0
        else:
            self._unchanged_streak += 1
        stalled = self._unchanged_streak >= 2 or self._repeat_streak >= 2
        self.gate.history.append({"action": action, "target": tgt, "mode": verdict.mode, "ok": ok, "changed": changed})
        return {
            "ok": ok,
            "mode": verdict.mode,
            "action": action,
            "changed": changed,
            "stalled": stalled,
            **({"escalation_hint": "Repeated or unchanged step detected — switch strategy or inspect with screen.screenshot / stronger model."} if stalled else {}),
            "result": res,
        }

    def run_task(
        self,
        *,
        goal: str,
        target: str = "front",
        mode: str = "dry_run",
        steps: list[dict[str, Any]] | None = None,
        approved: bool = False,
    ) -> dict[str, Any]:
        """Executes a multi-step Freefall task with per-step SafetyGate, 30-step/5-min caps & stall detection."""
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
        started_at = time.monotonic()
        executed: list[dict[str, Any]] = []
        for idx, st in enumerate(steps[:MAX_TASK_STEPS]):
            if (time.monotonic() - started_at) > MAX_TASK_SECONDS:
                return {"ok": False, "stopped": True, "reason": "Task exceeded 5-minute safety cap.", "step_index": idx, "executed": executed}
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
                to_x=st.get("to_x"),
                to_y=st.get("to_y"),
                key=str(st.get("key") or ""),
                direction=str(st.get("direction") or "down"),
                seconds=st.get("seconds"),
                mode=norm_mode,
                approved=bool(approved or st.get("approved")),
            )
            executed.append(res)
            if not res.get("ok") or res.get("stalled"):
                return {"ok": False, "goal": goal, "mode": norm_mode, "stopped_at": idx, "stalled": bool(res.get("stalled")), "executed": executed}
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
        to_x: int | None = None,
        to_y: int | None = None,
        key: str = "",
        direction: str = "down",
        seconds: float | None = None,
        confirmed: bool = False,
    ) -> dict[str, Any]:
        act = action.strip().lower()
        extra = {"confirmed": True} if confirmed else {}
        if act in {"click", "click_text"}:
            if control_id is not None:
                return {"do": "click", "id": int(control_id), **extra}
            if x is not None and y is not None:
                return {"do": "click_at", "x": int(x), "y": int(y), **extra}
            return {"do": "click_text", "text": target_label or text, **extra}
        if act == "double_click" and x is not None and y is not None:
            return {"do": "double_click", "x": int(x), "y": int(y)}
        if act == "right_click" and x is not None and y is not None:
            return {"do": "right_click", "x": int(x), "y": int(y)}
        if act == "drag" and None not in (x, y, to_x, to_y):
            return {"do": "drag", "x": int(x), "y": int(y), "to_x": int(to_x), "to_y": int(to_y)}
        if act == "fill":
            return {"do": "fill", "field": target_label, "text": text}
        if act == "type":
            return {"do": "type", "text": text}
        if act in {"press", "key", "hotkey"}:
            return {"do": "key", "key": key or text or "return"}
        if act == "scroll":
            return {"do": "scroll", "direction": direction or "down", "amount": 4}
        if act == "wait":
            return {"do": "wait", "seconds": float(seconds if seconds is not None else 1.0)}
        return {"do": act, "text": target_label or text, **extra}
