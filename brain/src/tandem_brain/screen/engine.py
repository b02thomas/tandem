"""Freefall Screen-Agent Engine for Tandem (MIT-inspired by walidboulanouar/freefall + Notchling patterns).
Bridges DeepAgent & Gemini Live to native macOS `tandem-hands` (AXUIElement-first find,
change-gated ScreenCaptureKit frames, Fast Decision checks, Closed-Loop verification,
stall/loop detection, and SafetyGate-guarded actions)."""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

from tandem_brain.harness.context import CURRENT_RUN
from tandem_brain.screen.safety import SafetyGate

HandsRunner = Callable[[list[str], dict[str, str] | None], dict[str, Any]]
MAX_TASK_STEPS = 30
MAX_TASK_SECONDS = 300.0
HELPER_SECONDS = 20.0
LABEL_CHARS = 60
# After this long without a step, the next one starts a new count.
STEP_GAP_SECONDS = 120.0
# The helper reads the label under a click by id or by text itself, and refuses a risky one without a yes.
_NEEDS_YES = re.compile(r'Stopped before (?:clicking|choosing) "(.*?)":', re.DOTALL)
StepListener = Callable[[dict[str, Any]], None]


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


def _label(action: str, target_label: str, text: str, key: str) -> str:
    """What a step is about, for the screen. Text that is typed never leaves the engine, so typing has no label."""
    act = action.strip().lower()
    if act in {"press", "key", "hotkey"}:
        return key[:LABEL_CHARS]
    if act == "type":
        return ""
    if act in {"click", "click_text"}:
        return (target_label or text)[:LABEL_CHARS]
    return target_label[:LABEL_CHARS]


def _failure(error: str) -> str:
    """The helper's words can quote what was typed: only the kind of failure is passed on."""
    return "accessibility" if re.search(r"accessibility", error, re.IGNORECASE) else "failed"


def _normalize_target(target: str | None) -> str:
    tgt = str(target or "front").strip()
    return tgt if tgt else "front"


class FreefallScreenEngine:
    def __init__(self, *, runner: HandsRunner | None = None, gate: SafetyGate | None = None, cards: Any = None):
        self._run: HandsRunner = runner or self._helper
        self.gate = gate or SafetyGate()
        self.cards = cards
        # Hears every step (called from the thread that acts): {step, total, phase, action, label, bounds?, ok?, …}.
        self.on_step: StepListener | None = None
        self._busy = threading.RLock()  # one action at a time, whoever asks
        self._acting: subprocess.Popen[str] | None = None
        self._now: dict[str, Any] = {}  # the step being carried out
        self._count = 0
        self._counted: tuple[str, float] = ("", 0.0)  # the run the count belongs to, and when it last moved
        self._last_frame_hash: str = ""
        self._last_shot_file: str = ""
        self._unchanged_streak: int = 0
        self._last_action_sig: str = ""
        self._repeat_streak: int = 0

    def abort(self) -> None:
        """Esc Esc: the running helper ends now, and nothing further starts until the owner's next message."""
        self.gate.aborted = True
        acting = self._acting
        if acting is not None and acting.poll() is None:
            acting.terminate()
        self._tell("abort")

    def _tell(self, phase: str, **data: Any) -> None:
        if self.on_step is not None:
            self.on_step({**self._now, "phase": phase, **data})

    def _begin(self, action: str, label: str, step: int | None, total: int | None) -> None:
        run = CURRENT_RUN.get() or ""
        now = time.monotonic()
        if step is None:
            known, at = self._counted
            step = self._count + 1 if known == run and now - at < STEP_GAP_SECONDS else 1
        self._count, self._counted = step, (run, now)
        self._now = {"runId": run, "step": step, "total": total, "action": action, "label": label}

    def _helper(self, args: list[str], env_extra: dict[str, str] | None = None) -> dict[str, Any]:
        """One tandem-hands call. While it acts, its progress lines (stderr, "@{json}") are passed on as they come."""
        binary = _default_hands_binary()
        if not binary:
            return {"ok": False, "error": "tandem-hands binary not found on this machine"}
        acting = args[0] == "act"
        try:
            proc = subprocess.Popen(
                [binary, *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env={**os.environ, **(env_extra or {})},
            )
        except OSError as exc:
            return {"ok": False, "error": str(exc)}
        if acting:
            self._acting = proc
            if self.gate.aborted:  # Esc Esc came while it started
                proc.terminate()
        deadline = threading.Timer(HELPER_SECONDS, proc.kill)
        deadline.start()
        answer: list[str] = []
        reader = threading.Thread(target=lambda: answer.append(proc.stdout.read()), daemon=True)
        reader.start()
        errors: list[str] = []
        try:
            for line in proc.stderr:
                if not line.startswith("@"):
                    errors.append(line)
                elif acting:
                    self._progress(line[1:])
            proc.wait()
            reader.join()
        finally:
            deadline.cancel()
            if proc.poll() is None:
                proc.kill()
            if acting:
                self._acting = None
        raw = "".join(answer).strip()
        if raw:
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                pass
        return {"ok": False, "error": ("".join(errors) or raw or f"tandem-hands exited {proc.returncode}").strip()}

    def _progress(self, line: str) -> None:
        """Where the step lands (global screen points). The line also holds what is typed: only the spot is taken."""
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            return
        bounds = event.get("bounds") if isinstance(event, dict) and event.get("ev") == "step" else None
        if isinstance(bounds, list) and len(bounds) == 4 and all(isinstance(value, int | float) for value in bounds):
            self._tell("move", bounds=bounds)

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
        step_no: int | None = None,
        total: int | None = None,
        rest: list[dict[str, Any]] | None = None,
        goal: str = "",
    ) -> dict[str, Any]:
        """Safety-gated UI action in dry_run, background (cursor stays put), or drive mode.

        approved: the owner said yes to this very step (run_card). step_no, total, goal and rest (the steps after it)
        come from run_task."""
        tgt = _normalize_target(target)
        target_label, text, key = target_label or "", text or "", key or ""  # a tool call leaves out what it doesn't need
        call = {
            "action": action, "target": tgt, "target_label": target_label, "text": text, "control_id": control_id, "x": x, "y": y,
            "to_x": to_x, "to_y": to_y, "key": key, "direction": direction, "seconds": seconds,
        }
        label = _label(action, target_label, text, key)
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
            if verdict.requires_approval and not verdict.dry_run:
                with self._busy:
                    self._begin(action, label, step_no, total)
                    return self._ask(call, verdict.to_dict(), goal=goal, rest=rest)
            return {"ok": False, "blocked": True, **verdict.to_dict()}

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
        with self._busy:
            if self.gate.aborted:  # it waited for another action, and that one was stopped
                return {"ok": False, "blocked": True, "error": "Aborted by Esc×2 emergency stop."}
            self._begin(action, label, step_no, total)
            self._tell("start")
            res = self._run(["act", json.dumps(plan)], env_extra)
            ok = bool(res.get("ok"))
            needs_yes = None if ok or approved else _NEEDS_YES.match(str(res.get("error") or ""))
            if needs_yes and not self.gate.aborted:
                call["target_label"] = target_label or needs_yes[1]
                self._now["label"] = call["target_label"][:LABEL_CHARS]
                asked = {**verdict.to_dict(), "allowed": False, "risk": "high", "requires_approval": True, "reason": str(res["error"])}
                return self._ask(call, asked, goal=goal, rest=rest)
            if ok:
                self._tell("done", ok=True)
            elif not self.gate.aborted:  # abort() has already told
                self._tell("error", ok=False, error=_failure(str(res.get("error") or "")))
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

    def _ask(self, call: dict[str, Any], verdict: dict[str, Any], *, goal: str, rest: list[dict[str, Any]] | None) -> dict[str, Any]:
        """Puts the step on an Approval-Card. The card holds everything run_card needs, so a yes runs exactly this."""
        card = None
        if self.cards is not None and hasattr(self.cards, "prepare"):
            what = call["target_label"] or call["target"]
            card = self.cards.prepare({
                "kind": "action",
                "app": "tandem",
                "cta": "Approve screen action",
                "tool": "screen.act",
                "title": f"Approve screen action: {call['action']}",
                "goal": goal or f"{call['action']} on {what}",
                "why": verdict["reason"],
                "fields": {
                    "action": call["action"], "target": call["target"], "target_label": call["target_label"], "text": call["text"], "mode": verdict["mode"],
                    "step": call, "rest": rest or [], "step_no": self._now["step"], "total": self._now["total"],
                },
            })
        self._tell("ask", cardId=card)
        return {"ok": False, "blocked": True, **verdict, **({"card": card} if card else {})}

    def run_card(self, card: dict[str, Any]) -> dict[str, Any]:
        """Carries out a card from _ask after the owner's yes: that step, then the ones after it (each checked anew)."""
        fields = card.get("fields") if isinstance(card.get("fields"), dict) else {}
        call = fields.get("step")
        if not isinstance(call, dict):
            raise RuntimeError("This card has no screen step to run")
        step_no, total, mode = int(fields.get("step_no") or 1), fields.get("total"), str(fields.get("mode") or "background")
        goal, rest = str(card.get("goal") or ""), fields.get("rest") or []
        with self._busy:
            self._begin(call["action"], _label(call["action"], call["target_label"], call["text"], call["key"]), step_no, total)
            if call.get("control_id") is not None:
                call = {**call, "control_id": self._same_control(call)}
            first = self.act(**call, mode=mode, approved=True, step_no=step_no, total=total)
            if not first.get("ok"):
                raise RuntimeError(str(first.get("reason") or first.get("error") or (first.get("result") or {}).get("error") or "The step did not work"))
            after = self.run_task(goal=goal, target=call["target"], mode=mode, steps=rest, first_no=step_no + 1, total=total) if rest else {"ok": True}
            if after.get("ok"):
                self._tell("end")
            return {"status": "done" if after.get("ok") else "stopped", "steps": 1 + len(after.get("executed", []))}

    def _same_control(self, call: dict[str, Any]) -> int:
        """Control ids are positions in the window's list: by the time of the yes, another button can sit there."""
        label = str(call.get("target_label") or "")
        found = self.find(label, target=call["target"]).get("matches", []) if label else []
        for match in found:
            if str(match.get("label") or match.get("title") or "") == label and isinstance(match.get("id"), int):
                return match["id"]
        self._tell("error", ok=False, error="changed")
        raise RuntimeError("The window has changed since the question, so nothing was clicked.")

    def run_task(
        self,
        *,
        goal: str,
        target: str = "front",
        mode: str = "dry_run",
        steps: list[dict[str, Any]] | None = None,
        first_no: int = 1,
        total: int | None = None,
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
        steps = steps[:MAX_TASK_STEPS]
        for idx, st in enumerate(steps):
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
            action = str(st.get("action") or st.get("do") or "click")
            typing = action.strip().lower() in {"type", "fill", "press", "key", "hotkey"}
            res = self.act(
                action=action,
                target=str(st.get("target") or target),
                target_label=str(st.get("target_label") or st.get("field") or ("" if typing else st.get("text")) or ""),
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
                step_no=first_no + idx,
                total=total or len(steps),
                rest=steps[idx + 1:],
                goal=goal,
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
