"""Starts the brain: the only module that wires the others together (CONTRACTS §5)."""

import logging
import os
import asyncio
import json
import stat
import sys
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import uvicorn

from tandem_brain import config as config_mod
from tandem_brain import harness, logs, wearables
from tandem_brain.automations import Automations
from tandem_brain.fitness import Fitness
from tandem_brain.updates import ROUTE as UPDATES_ROUTE, TICK as UPDATES_TICK, Updates
from tandem_brain.connectors.composio import SensesComposioClient, connector_commands
from tandem_brain.events import Hub
from tandem_brain.folders import config_file
from tandem_brain.harness.detection import detection_commands
from tandem_brain.harness.fs_tools import create_tools as fs_tools, reach
from tandem_brain.models import Models
from tandem_brain.models_settings import ModelSettings
from tandem_brain.cards import Cards, create_tool as cards_tool
from tandem_brain.cards.ask_bridge import ask_to_card, reject_from_card, resume_from_card
from tandem_brain.memory import Memory, create_tools as memory_tools
from tandem_brain.mcp_tools import create_tools as user_mcp_tools
from tandem_brain.scheduler import LoopClock, Scheduler
from tandem_brain.senses import Senses, relay_commands
from tandem_brain.server.app import create_app
from tandem_brain.server.run_tokens import RunTokens
from tandem_brain.store import Store
from tandem_brain.store.commands import store_commands
from tandem_brain.tools.mail import WRITE_TOOLS as MAIL_WRITE_TOOLS, create_tools as mail_tools, describe_ask
from tandem_brain.tools.registry import create_registry
from tandem_brain.voice import VoiceBridge
from tandem_brain.workspace import load as load_workspace
from tandem_brain.workspace import migrate_folders
from tandem_brain.workspace import agents as agents_mod
from tandem_brain.workspace.onboarding import TEMPLATE_ROOT, copy_missing_templates, ensure_approval_tools, sync_second_brain_projects, workspace_commands


@dataclass
class BrainModules:
    cards: Cards
    memory: Memory
    scheduler: Scheduler
    tools: tuple[Any, ...]
    harness: Any
    run_tokens: RunTokens
    chat: Any
    voice: VoiceBridge
    automations: Automations
    fitness: Fitness
    updates: Updates


def compose_modules(config: config_mod.Config, store: Store, hub: Hub, senses: Senses | None = None) -> BrainModules:
    """Construct the shared modules and callable tuple used by Harness and MCP."""
    from tandem_brain.chat import Chat

    second_brain = store.settings_get().get("secondBrain") or load_workspace(config.home).second_brain
    sb_projects = (second_brain.get("projects") or second_brain.get("root")) if isinstance(second_brain, dict) else None
    if isinstance(sb_projects, str) and sb_projects.strip():
        sync_second_brain_projects(Path(sb_projects).expanduser(), store)

    tool_registry = create_registry(store)
    def resume_card(card: dict[str, Any]) -> Any:
        # A folder migration card is carried out by the brain itself; every other card resumes its parked run.
        if card.get("kind") == migrate_folders.CARD_KIND:
            outcome = migrate_folders.execute(config.home, store, card)
            folders_failed = [item for item in outcome["failed"] if item.get("kind") != "rewrite"]
            files_left = len(outcome["skipped"]) + len(outcome["failed"]) - len(folders_failed)
            left_alone = len(outcome["conflicts"])
            if folders_failed or files_left or left_alone:
                parts = [f"{len(outcome['renamed'])} folder{'s' if len(outcome['renamed']) != 1 else ''} renamed"]
                if folders_failed:
                    parts.append(f"{len(folders_failed)} could not be renamed")
                if left_alone:
                    parts.append(f"{left_alone} left alone because both names exist (merge them by hand)")
                if files_left:
                    parts.append(f"{files_left} AGENTS.md left as it was")
                title = "Some folders were not renamed" if folders_failed or left_alone else "Folders renamed, some notes not updated"
                hub.publish("notify", {"kind": "warn", "title": title, "body": ", ".join(parts) + "."})
            return outcome
        if card.get("kind") == "scope_grant":  # §22: an agent may read one more file from now on
            return agents_mod.grant_from_card(config.home, card, store)
        for module in (fitness, updates):  # §20 week plan and calendar card · §22 lighter session, subscription, reminder
            module_result = module.on_card(card)
            if module_result is not None:
                return module_result
        if wearables.is_reconnect_card(card):
            # The owner reconnects in Settings → Connected Apps; approving only clears the card.
            return {"status": "acknowledged"}
        return resume_from_card(harness_runner, card)

    fitness = Fitness(config.home, store, None, start_run=lambda *args, **kwargs: harness_runner.start(*args, **kwargs))
    cards = Cards(
        config.home, store,
        resume_run=resume_card,
        reject_run=lambda card: reject_from_card(harness_runner, card),
    )
    fitness.cards = cards
    updates = Updates(store, cards)
    settings = ModelSettings(config.home)

    def resolve_dream_model() -> tuple[str | None, str | None]:
        model_id, notice = settings.resolve_role("dreaming")
        if notice:
            hub.publish("notify", {"kind": "warn", "title": "Dreaming model fallback", "body": notice})
        return model_id, notice

    memory = Memory(config.home, store, dream_model=resolve_dream_model)
    user_tools = user_mcp_tools(senses) if senses else ()
    mail = mail_tools(store, SensesComposioClient(store, senses), cards=cards) if senses else ()
    automations = Automations(
        config.home, store,
        start_run=lambda *args, **kwargs: harness_runner.start(*args, **kwargs),
        models=lambda: available_models(config.home, senses),
        default_model=lambda: automation_default_model(),
        publish=hub.publish,
    )
    # Agents create automations through the same checks as the dialog (model offered, folder exists, armed at once).
    registry_functions = tuple(automations.agent_tool(fn) if fn.__name__ == "create_automation" else fn
                               for fn in tool_registry.functions)
    run_tokens = RunTokens()
    functions = (*registry_functions, *reach("local", (cards_tool(cards), *memory_tools(memory), *fs_tools(run_tokens))),
                 *reach("network", (*user_tools, *mail)))
    harness_runner = harness.Harness(
        config.home,
        models=Models(config),
        tools=functions,
        default_model=lambda agent: _agent_model(agent, settings.roles(), config.home),
        run_tokens=run_tokens,
        mcp_url=f"http://127.0.0.1:{config.brain_port}/mcp",
    )
    chat = Chat(harness_runner, store, hub.publish)
    ask_card = ask_to_card(cards, lambda tool, args: describe_ask(store, tool, args))

    def on_run_event(event: dict[str, Any]) -> None:
        chat.on_run_event(event)
        ask_card(event)
        automations.on_run_event(event)
        updates.on_run_event(event)

    harness_runner.on_event = on_run_event

    async def dispatch_job(job: dict[str, Any] | None) -> str:
        if not isinstance(job, dict):
            raise RuntimeError("The scheduled job payload is missing")
        snapshot = load_workspace(config.home)
        requested = job.get("subagent")
        agent = next((item for item in snapshot.agents if item.get("id") == requested or item.get("name") == requested), None)
        if agent is None:
            job_type = job.get("type", "researcher")
            agent = next((item for item in snapshot.agents if item.get("type") == job_type and not item.get("error") and item.get("archived") is not True), None)
        if agent is None:
            raise RuntimeError(f"No workspace agent matches scheduled type {job.get('type', 'researcher')}")
        task = f"Scheduled job: {job.get('title', 'Routine')}\n\n{job.get('brief', '')}".strip()
        started = await chat.send({"agent": agent["id"], "text": task})
        run = harness_runner.runs[started["runId"]]
        asyncio.create_task(_drain_run(run))
        return started["runId"]

    async def heartbeat() -> str:
        hb_model, notice = settings.resolve_role("heartbeat")
        if notice:
            hub.publish("notify", {"kind": "warn", "title": "Heartbeat model fallback", "body": notice})
        run = await harness_runner.start(
            "main",
            "Hourly check: review current workspace state. If there is no useful update or action, answer exactly [quiet].",
            model=hb_model if isinstance(hb_model, str) and ":" in hb_model else None,
        )
        answer = ""
        async for event in run.events():
            if event.get("kind") == "result":
                result = event.get("data") or {}
                answer = str(result.get("text") or result.get("error") or "") if isinstance(result, dict) else str(result)
        return answer

    def post_heartbeat(answer: Any) -> None:
        if not isinstance(answer, str) or not answer.strip():
            return
        store.apply({"entity": "message", "op": "insert", "data": {
            "id": "msg_" + uuid.uuid4().hex,
            "agent": "main", "who": "assistant", "t": datetime.now().astimezone().strftime("%H:%M"), "text": answer,
        }}, by="agent")

    async def automation_default_model() -> str | None:
        offered = await available_models(config.home, senses)
        roles, _notes = settings.resolve(offered, has_gemini=any(m.startswith("gemini:") for m in offered))
        chat_model = roles.get("chat")
        return chat_model if isinstance(chat_model, str) and chat_model in offered else None

    scheduler = Scheduler(config.home, LoopClock(), cards=cards, routes={"job": dispatch_job, "automation": automations.on_schedule, UPDATES_ROUTE: updates.route}, heartbeat=heartbeat, post=post_heartbeat, dream=memory.dream)
    automations.schedule = lambda due, payload: scheduler.at(due, "automation", payload)
    automations.arm_all()
    store.subscribe(automations.on_store_change)
    store.subscribe(updates.on_store_change)
    scheduler.every(UPDATES_TICK, UPDATES_ROUTE)  # §22: Sunday review, month summary, renewals (idempotent by id)
    voice = VoiceBridge(
        config.home,
        store=store,
        chat=chat,
        harness=harness_runner,
        memory=memory,
        tool_schemas=tool_registry.listing(),
        tool_functions=functions,
        publish_event=hub.publish,
    )
    return BrainModules(cards, memory, scheduler, functions, harness_runner, run_tokens, chat, voice, automations, fitness, updates)


async def _drain_run(run: Any) -> None:
    async for _event in run.events():
        pass


async def available_models(home: Path, senses: Senses | None) -> list[str]:
    """`models.list`: the models senses offers plus the installed CLI harnesses (they bring their own model)."""
    model_ids: list[str] = []
    if senses is not None:
        data = await senses.call("GET", "/v1/models", {})
        if isinstance(data, dict):
            model_ids = [item["id"] for item in data.get("data", []) if isinstance(item, dict) and isinstance(item.get("id"), str)]
    harnesses = load_workspace(home).harnesses
    cli_harnesses = [
        entry["id"] for entry in harnesses
        if not entry.get("error") and entry.get("adapter") != "deepagents" and entry.get("protocol") != "in-process"
    ]
    return list(dict.fromkeys([*model_ids, *cli_harnesses]))


def _model_commands(home: Path, senses: Senses | None) -> dict[str, Any]:
    settings = ModelSettings(home)

    async def available() -> list[str]:
        return await available_models(home, senses)

    async def set_role(args: dict[str, Any]) -> dict[str, str]:
        updated = settings.set_role(args.get("role"), args.get("model"), await available())
        if args.get("role") == "voice" and senses is not None:
            mode = "live" if updated.get("voice") == "gemini-live" else "classic"
            try:
                await senses.call("POST", "/voice/mode", {"mode": mode})
            except Exception:
                pass
        return updated

    async def get_roles(_args: dict[str, Any]) -> dict[str, Any]:
        avail = await available()
        has_gemini = any(m.startswith("gemini:") for m in avail)
        roles, notifications = settings.resolve(avail, has_gemini=has_gemini)
        return {"roles": roles, "notifications": notifications}

    return {"models.list": lambda _args: available(), "models.roles": get_roles, "models.set_role": set_role}


def _agent_model(agent: dict[str, Any], roles: dict[str, str], home: Path) -> str | dict[str, str | None] | None:
    if isinstance(agent.get("model"), str) and ":" in agent["model"]:
        return agent["model"]
    role = agent.get("type", "chat")
    candidate = roles.get(role) or roles.get("chat")
    if isinstance(candidate, str) and ":" in candidate:
        return candidate
    if candidate:
        model_id = None
        try:
            settings = json.loads((home / "Data" / "settings.json").read_text(encoding="utf-8"))
            provider, model = settings.get("provider"), settings.get("model")
            if provider and model:
                model_id = f"{provider}:{model}"
        except (OSError, ValueError, AttributeError):
            pass
        if (home / "Harnesses" / candidate).is_dir():
            return {"harness": candidate, "model": model_id}
    return None


def exit_when_parent_goes() -> None:
    """The app shell starts the brain with a pipe on stdin and holds it open. When the pipe closes the app is gone
    (quit, crash or killed), so the brain ends too. Without a pipe (a terminal, /dev/null) nothing is watched."""
    try:
        piped = stat.S_ISFIFO(os.fstat(sys.stdin.fileno()).st_mode)
    except (OSError, ValueError, AttributeError):
        piped = False
    if not piped:
        return

    def watch() -> None:
        while sys.stdin.buffer.read(4096):
            pass
        logging.getLogger("tandem_brain").info("stop: the app's pipe closed")
        # os._exit skips every run's own cleanup, so the harnesses and their run-token files go first.
        harness.LIVE.abandon()
        os._exit(0)

    threading.Thread(target=watch, name="parent-watch", daemon=True).start()


def seed_demo() -> None:
    """`tandem-brain --seed demo`: the fake adapter's sample data into an empty Store (T5.1), then exit."""
    from tandem_brain.store.seed import demo_data, seed

    home = config_mod.home_from_env()
    (home / "Data").mkdir(parents=True, exist_ok=True)
    store = Store(home / "Data" / "tandem.db")
    try:
        data, settings = demo_data()
        cards = Cards(home, store)
        if any(cards.folder.rglob("*.md")):
            raise SystemExit("seed: Prepared already holds cards")
        n = seed(store, data, settings)
        for row in data["card"]:
            cards.prepare({**row, "app": row["src"], "account": row.get("acct"), "created": Path(row["file"]).name[:10]})
    finally:
        store.close()
    print(f"seeded {n} rows into {home / 'Data' / 'tandem.db'}")


_STARTER_AUTOMATIONS = (
    {"id": "auto-morning-brief", "n": "Morning Brief", "tk": "07:30 · Daily", "tl": "07:30", "act": "Workflows/daily-brief — Calendar, Inbox & Goals summary", "ap": "None (read-only)", "box": "Workspace read-only", "last": "Ready", "on": True},
    {"id": "auto-inbox-triage", "n": "Inbox Triage", "tk": "Every 30 min", "tl": "30m", "act": "Workflows/inbox-triage — BM25 scoring & cited drafts", "ap": "Approval-Card for sends", "box": "Inbox read + draft", "last": "Ready", "on": True},
    {"id": "auto-nightly-dreaming", "n": "Nightly Dreaming", "tk": "02:30 · Daily", "tl": "02:30", "act": "Consolidate Memory/buffer.md into Memory/topics/ & conflict diffs", "ap": "None (memory-only)", "box": "Memory sandbox", "last": "Ready", "on": True},
    {"id": "auto-weekly-fitness", "n": "Weekly Fitness Review", "tk": "Sun 18:00", "tl": "Sun", "act": "Workflows/weekly-fitness-review — Deterministic workout & goal recap", "ap": "None (read-only)", "box": "Fitness read-only", "last": "Ready", "on": True},
)


def _ensure_starter_automations(store: Store) -> None:
    if store.read({"entity": "automation"}):
        return
    for row in _STARTER_AUTOMATIONS:
        store.apply({"entity": "automation", "op": "insert", "data": row}, by="system")


def main() -> None:
    if sys.argv[1:] == ["--seed", "demo"]:
        return seed_demo()
    config = config_mod.from_env()
    log = logs.setup(config.log_file, [config.token])
    exit_when_parent_goes()
    # Step 3 detects harnesses before step 5 chooses a project folder (possibly an existing vault).
    if config.senses_port and not config_file(config.home, "owner.md").exists():
        copy_missing_templates(TEMPLATE_ROOT, config.home)
    store = Store(config.home / "Data" / "tandem.db")
    _ensure_starter_automations(store)
    # Without a senses port (the brain started on its own) there is no one to relay sign-ins and keys to.
    senses = Senses(config) if config.senses_port else None
    hub = Hub(senses.auth_events) if senses else Hub()
    store.subscribe(lambda e: hub.publish("changed", e))
    commands = {**store_commands(store, home=config.home), **(relay_commands(senses) if senses else {}), **_model_commands(config.home, senses)}
    modules = compose_modules(config, store, hub, senses=senses)
    commands["memory.dream"] = lambda _args: modules.memory.dream()
    added = ensure_approval_tools(config.home, sorted(MAIL_WRITE_TOOLS))
    if added:
        log.info("approvals.md: added mail write tools %s", ", ".join(added))
        hub.publish("notify", {"kind": "ok", "title": "Mail actions now ask first", "body": "Added to config/approvals.md: " + ", ".join(added)})
    if senses:
        commands.update(connector_commands(store, senses))
    wearable_commands, wearable_service = wearables.wearables_commands(store, senses, modules.scheduler, modules.cards)
    commands.update(wearable_commands)
    modules.scheduler.routes[wearables.ROUTE] = wearable_service.route
    wearable_service.updates = modules.updates  # §22: day_synced, recovery, sync_failed
    wearable_service.schedule_all()
    commands.update(detection_commands(config.home, senses, hub.publish))
    commands.update(agents_mod.agent_commands(config.home, store, senses=senses, detect=commands["harness.detect"], cards=modules.cards, harness=modules.harness))
    modules.harness.on_state = lambda agent: hub.publish("changed", {"entity": "agent", "id": agent, "by": "agent"})
    commands.update(workspace_commands(config.home, store))
    commands["memory.note"] = lambda args: {"id": modules.memory.note(args.get("text", ""), args.get("source", ""))}
    commands.update(modules.chat.commands())
    commands.update(_card_commands(modules.cards))
    commands["workspace.migrate_folders.plan"] = lambda _args: migrate_folders.plan(config.home, store)
    commands["workspace.migrate_folders.prepare"] = lambda _args: migrate_folders.prepare(config.home, store, modules.cards)
    try:
        if migrate_folders.prepare_on_start(config.home, store, modules.cards):
            log.info("folder migration: prepared a card")
    except Exception:  # the brain still starts; the card comes on the next start
        log.exception("folder migration plan failed")
    commands.update(_run_commands(modules.harness))
    commands.update(modules.automations.commands())
    commands.update(modules.fitness.commands())
    commands.update(modules.updates.commands())
    app = create_app(
        config,
        commands=commands,
        events=hub.stream,
        publish_event=hub.publish,
        tool_functions=modules.tools,
        harness=modules.harness,
        scheduler=modules.scheduler,
        memory=modules.memory,
        voice=modules.voice,
        run_tokens=modules.run_tokens,
    )
    log.info("start port=%s home=%s", config.brain_port, config.home)
    # 127.0.0.1 only (CONTRACTS §1); uvicorn's own access log stays off so no request line is written twice.
    uvicorn.run(app, host="127.0.0.1", port=config.brain_port, log_config=None, access_log=False)


def _card_commands(cards: Cards) -> dict[str, Any]:
    return {
        "cards.list": lambda args: {"cards": cards.list(args.get("filter"))},
        "cards.decide": lambda args: cards.decide(args.get("id", ""), args.get("decision", ""), args.get("edits")),
        "cards.undo": lambda args: cards.undo(args.get("id", "")),
        "cards.snooze": lambda args: cards.snooze(args.get("id", ""), args.get("until", "")),
        "cards.reopen": lambda args: cards.reopen(args.get("id", "")),
        "cards.note": lambda args: cards.note(args.get("id", ""), args.get("reason", "")),
    }


def _run_commands(manager: Any) -> dict[str, Any]:
    async def current(run_id: str) -> Any:
        return manager.runs.get(run_id) or await manager.restore(run_id)

    async def answer(args: dict[str, Any]) -> dict[str, str]:
        run = await current(args.get("runId", ""))
        await run.answer(args.get("askId", ""), args.get("decision", ""))
        return {"runId": run.id, "status": run.state}

    async def cancel(args: dict[str, Any]) -> dict[str, str]:
        run = await current(args.get("runId", ""))
        await run.cancel()
        return {"runId": run.id, "status": run.state}

    return {"runs.answer": answer, "runs.cancel": cancel}


if __name__ == "__main__":
    main()
