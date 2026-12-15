"""ICM Workflow Runner (Phase 2 M16 T16.3): executes numbered stage folders (01-* -> 02-* -> ...),
automatically parks human approval checkpoints as Approval-Cards in Prepared/, and resumes after approval."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import inspect
from pathlib import Path
import re
from typing import Any
import uuid

import yaml

from tandem_brain.errors import CommandError

_FM = re.compile(r"\A---\s*\n(.*?)\n---\s*(?:\n|\Z)(.*)\Z", re.DOTALL)
_STAGE_DIR = re.compile(r"^(\d{2})-(.+)$")


@dataclass
class WorkflowRun:
    id: str
    workflow: str
    status: str  # running | waiting | done | failed
    stages_done: list[str] = field(default_factory=list)
    parked_stage: str | None = None
    card_id: str | None = None
    state: dict[str, Any] = field(default_factory=dict)


def _parse_stage(stage_dir: Path) -> dict[str, Any]:
    stage_file = stage_dir / "STAGE.md"
    raw = stage_file.read_text(encoding="utf-8") if stage_file.exists() else ""
    meta: dict[str, Any] = {}
    body = raw.strip()
    m = _FM.match(raw)
    if m:
        try:
            loaded = yaml.safe_load(m.group(1))
            if isinstance(loaded, dict):
                meta = loaded
        except yaml.YAMLError:
            pass
        body = m.group(2).strip()
    return {
        "id": stage_dir.name,
        "checkpoint": str(meta.get("checkpoint") or "").strip().lower(),
        "handler": str(meta.get("handler") or stage_dir.name).strip(),
        "title": str(meta.get("title") or stage_dir.name),
        "body": body,
    }


class WorkflowRunner:
    """Runs folder-based ICM workflows under `Workflows/<name>/` with parked Approval-Card checkpoints."""

    def __init__(
        self,
        home: str | Path,
        *,
        cards: Any = None,
        handlers: dict[str, Callable[[dict[str, Any], dict[str, Any]], Any]] | None = None,
    ):
        self.home = Path(home).expanduser().resolve()
        self.cards = cards
        self.handlers: dict[str, Callable[[dict[str, Any], dict[str, Any]], Any]] = dict(handlers or {})
        self.runs: dict[str, WorkflowRun] = {}

    def discover(self, workflow: str) -> list[dict[str, Any]]:
        wf_dir = self.home / "Workflows" / workflow
        if not wf_dir.is_dir():
            raise CommandError("not_found", f"Workflow {workflow} not found")
        stages = []
        for child in sorted(wf_dir.iterdir()):
            if child.is_dir() and _STAGE_DIR.match(child.name):
                stages.append(_parse_stage(child))
        if not stages:
            raise CommandError("bad_workflow", f"Workflow {workflow} has no numbered stage folders")
        return stages

    async def start(self, workflow: str, payload: dict[str, Any] | None = None) -> WorkflowRun:
        stages = self.discover(workflow)
        run = WorkflowRun(id="wfr_" + uuid.uuid4().hex[:12], workflow=workflow, status="running", state=dict(payload or {}))
        self.runs[run.id] = run
        return await self._advance(run, stages, start_index=0)

    async def resume(self, run_id: str, *, approved: bool, edits: dict[str, Any] | None = None) -> WorkflowRun:
        run = self.runs.get(run_id)
        if run is None or run.status != "waiting" or not run.parked_stage:
            raise CommandError("not_waiting", f"Workflow run {run_id} is not waiting for approval")
        if not approved:
            run.status = "cancelled"
            run.parked_stage = None
            return run
        if edits:
            run.state["edits"] = dict(edits)
            if isinstance(edits.get("draft"), str):
                run.state["final_draft"] = edits["draft"]
        run.state["approved"] = True
        stages = self.discover(run.workflow)
        idx = next((i for i, st in enumerate(stages) if st["id"] == run.parked_stage), None)
        if idx is None:
            raise CommandError("bad_workflow", f"Parked stage {run.parked_stage} no longer exists")
        run.stages_done.append(run.parked_stage)
        run.parked_stage = None
        run.status = "running"
        return await self._advance(run, stages, start_index=idx + 1)

    async def _advance(self, run: WorkflowRun, stages: list[dict[str, Any]], *, start_index: int) -> WorkflowRun:
        for stage in stages[start_index:]:
            if stage["checkpoint"] == "approval":
                if self.cards is not None:
                    card_payload = {
                        "title": run.state.get("card_title") or f"{run.workflow}: {stage['title']}",
                        "kind": run.state.get("card_kind") or "email",
                        "to": run.state.get("to") or "",
                        "draft": run.state.get("draft") or "",
                        "why": f"Workflow {run.workflow} checkpoint {stage['id']}",
                        "run": run.id,
                        "tool": f"workflow:{run.workflow}:{stage['id']}",
                    }
                    run.card_id = self.cards.prepare(card_payload)
                run.status = "waiting"
                run.parked_stage = stage["id"]
                return run

            handler = self.handlers.get(stage["handler"]) or self.handlers.get(stage["id"])
            if handler is not None:
                res = handler(run.state, stage)
                if inspect.isawaitable(res):
                    res = await res
                if isinstance(res, dict):
                    run.state.update(res)
            run.stages_done.append(stage["id"])
        run.status = "done"
        return run
