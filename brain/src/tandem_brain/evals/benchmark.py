"""The benchmark over time (T41.4): measure Tandem on its own model, compare with its best result, learn from real failures.

    tandem eval learn                                  failed tool calls of real chats become open cases
    tandem eval add --from <id> --tool stage_open      say which tool is right; from then on it is measured
    tandem eval run                                    measure in the running app; fails when something got worse
    tandem eval history

Everything stays in `Data/evals/` of the workspace: real requests are private and never belong in the repository."""

from __future__ import annotations

import asyncio
import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Any

from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer

from tandem_brain import __version__
from tandem_brain.errors import CommandError
from tandem_brain.evals.tool_calling import CASES, FAILED_CALLS, RIGHT, Case, run_all, tool_failed, tool_names
from tandem_brain.workspace import FRONTMATTER, load

RECHECKS = 2  # a wrong case runs twice more and counts as right when most tries are: one bad answer is not a trend


def _folder(home: Path) -> Path:
    folder = Path(home) / "Data" / "evals"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _own(home: Path) -> dict[str, dict[str, Any]]:
    file = _folder(home) / "cases.json"
    return json.loads(file.read_text(encoding="utf-8")) if file.is_file() else {}


def _save_own(home: Path, own: dict[str, dict[str, Any]]) -> None:
    file = _folder(home) / "cases.json"
    draft = file.with_suffix(".tmp")
    draft.write_text(json.dumps(own, indent=2, ensure_ascii=False), encoding="utf-8")
    draft.replace(file)


def cases(home: Path) -> tuple[Case, ...]:
    """The shipped cases and the user's own that say which tool is right."""
    return (*CASES, *(Case(key, item["prompt"], tuple(item["one_of"]), (), never=tuple(item["never"])) for key, item in _own(home).items() if item["one_of"]))


def history(home: Path) -> list[dict[str, Any]]:
    file = _folder(home) / "results.jsonl"
    return [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines() if line.strip()] if file.is_file() else []


def compare(entry: dict[str, Any], earlier: list[dict[str, Any]]) -> dict[str, Any]:
    """Against the best earlier result of the same model, over the cases both have. The bar only ever rises."""
    now = entry["scores"]

    def shared(old: dict[str, Any]) -> list[str]:
        return [key for key in now if key in old["scores"]]

    same = [old for old in earlier if old["model"] == entry["model"] and shared(old)]
    if not same:
        return {"best": None, "lost": [], "gained": []}
    best = max(same, key=lambda old: (sum(old["scores"][key] for key in shared(old)) / len(shared(old)), old["at"]))
    return {
        "best": best["at"],
        "lost": [key for key in shared(best) if best["scores"][key] and not now[key]],
        "gained": [key for key in shared(best) if now[key] and not best["scores"][key]],
    }


async def _model(harness: Any, home: Path, wanted: str | None) -> str:
    main = next((agent for agent in load(home).agents if agent["id"] == "main"), {"id": "main"})
    model = wanted or harness._model_id(main)
    offered = next((item for item in await harness.models.list_models() if item.get("id") == model), None)
    if offered is None or offered.get("harnessOnly"):
        raise CommandError("model_unavailable", f"The benchmark cannot run on {model}: choose a model Tandem can call directly")
    return model


async def measure(home: Path, harness: Any, model: str | None = None) -> dict[str, Any]:
    """Run every case on Tandem's model with the workspace's own main prompt, store the result and judge it."""
    match = FRONTMATTER.match((Path(home) / "Agents" / "main" / "AGENT.md").read_text(encoding="utf-8"))
    prompt = match.group(2) if match else None
    options = {"models": harness.models, "model": await _model(harness, home, model), "prompt": prompt}
    tried = cases(home)
    rounds = [await run_all(tried, **options)]
    if all(result["error"] for result in rounds[0]):  # signed out or out of quota says nothing about the agent
        raise CommandError("model_unavailable", f"{options['model']} did not answer: {rounds[0][0]['error']}")
    scores = {result["id"]: result["right"] for result in rounds[0]}
    again = tuple(case for case in tried if not scores[case.id])
    if again:
        rounds += [await run_all(again, **options) for _ in range(RECHECKS)]
        for case in again:
            scores[case.id] = sum(result["right"] for results in rounds[1:] for result in results if result["id"] == case.id) == RECHECKS
    every = [result for results in rounds for result in results]
    entry = {
        "at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "version": __version__,
        "model": options["model"],
        "prompt": hashlib.sha256((prompt or "").encode()).hexdigest()[:8],
        "scores": scores,
        "calls": sum(len(result["called"]) for result in every),
        "failed": sum(len(result["failed"]) for result in every),
        "why": {result["id"]: result["error"] or "; ".join(result["failed"]) or "called " + (", ".join(result["called"]) or "no tool") for result in every if not scores[result["id"]] and not result["right"]},
    }
    entry.update(compare(entry, history(home)))
    entry["ok"] = not entry["lost"] and sum(scores.values()) >= len(scores) * RIGHT and entry["failed"] <= entry["calls"] * FAILED_CALLS
    with (_folder(home) / "results.jsonl").open("a", encoding="utf-8") as file:
        file.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def commands(home: Path, harness: Any) -> dict[str, Any]:
    running = asyncio.Lock()

    async def run(args: dict[str, Any]) -> dict[str, Any]:
        if running.locked():
            raise CommandError("busy", "A benchmark is already running")
        async with running:
            return await measure(home, harness, args.get("model") or None)

    return {"evals.run": run}


def learn(home: Path) -> list[str]:
    """Read the stored chats (read-only) and add an open case per new kind of failed call. Returns the new ids."""
    state = Path(home) / "Data" / "agent-state.db"
    if not state.is_file():
        return []
    own, new = _own(home), []
    serializer = JsonPlusSerializer()
    asked: dict[str, str] = {}
    with closing(sqlite3.connect(f"{state.resolve().as_uri()}?mode=ro", uri=True)) as database:
        for thread, kind, blob in database.execute("SELECT thread_id, type, value FROM writes WHERE channel = 'messages' ORDER BY thread_id, checkpoint_id, task_path, idx"):
            value = serializer.loads_typed((kind, blob))
            value = getattr(value, "value", value)
            for message in value if isinstance(value, (list, tuple)) else [value]:
                if getattr(message, "type", "") == "human":
                    asked[thread] = str(message.content)
                elif getattr(message, "type", "") == "tool" and thread in asked and tool_failed(message) and not str(message.content).startswith("User rejected"):
                    failure = f"{message.name}: {' '.join(str(message.content).split())[:60]}"
                    key = "real-" + hashlib.sha256(failure.encode()).hexdigest()[:8]
                    if key not in own:
                        own[key] = {"prompt": asked[thread], "failed": failure, "one_of": [], "never": []}
                        new.append(key)
    if new:
        _save_own(home, own)
    return new


def add(home: Path, *, tools: list[str], never: list[str] | None = None, prompt: str | None = None, learned: str | None = None) -> str:
    """Say which tool is right for a learned failure or for a new request."""
    own, names = _own(home), tool_names()
    unknown = sorted({*tools, *(never or [])} - names)
    if unknown:
        raise CommandError("bad_args", f"Unknown tools: {', '.join(unknown)}. Known: {', '.join(sorted(names))}")
    if learned:
        if learned not in own:
            raise CommandError("not_found", f"No learned case {learned}")
        key, item = learned, own[learned]
    elif prompt and prompt.strip():
        key, item = "own-" + hashlib.sha256(prompt.strip().encode()).hexdigest()[:8], {"prompt": prompt.strip(), "failed": ""}
    else:
        raise CommandError("bad_args", "Give the request or the id of a learned failure")
    own[key] = {**item, "one_of": list(tools), "never": list(never or [])}
    _save_own(home, own)
    return key


def open_cases(home: Path) -> dict[str, dict[str, Any]]:
    return {key: item for key, item in _own(home).items() if not item["one_of"]}


def line(entry: dict[str, Any]) -> str:
    scores = entry["scores"]
    text = f"{entry['at'][:16]}  {entry['model']}  prompt {entry['prompt']}  {sum(scores.values())}/{len(scores)} right, {entry['failed']}/{entry['calls']} calls failed"
    return text + (f"  worse: {', '.join(entry['lost'])}" if entry["lost"] else "") + (f"  better: {', '.join(entry['gained'])}" if entry["gained"] else "")


def report(entry: dict[str, Any]) -> str:
    wrong = [f"  {key}: {why[:160]}" for key, why in entry["why"].items()]
    verdict = "OK" if entry["ok"] else "WORSE than the best result" if entry["lost"] else "BELOW TARGET"
    return "\n".join([line(entry), *wrong, verdict])
