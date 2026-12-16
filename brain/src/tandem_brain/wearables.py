"""Wearable sources and their scheduled sync (Phase 3 M20 · CONTRACTS §19): the `wearables.*` commands.

One `wearable_source` row per connected source (`garmin`, `whoop:<ca_id>`, `strava:<ca_id>`), one repeating scheduler
task per active source on the route `wearables.sync` with `{"id": <source id>}`. A failed sync sets the source's
`error`, writes a full `automation_run` row and, after the third failure in a row, prepares a reconnect card.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from tandem_brain.connectors.composio import SensesComposioClient
from tandem_brain.connectors.wearables import (
    GarminConnectClient,
    GarminConnector,
    StravaConnector,
    WhoopConnector,
    parse_time,
)
from tandem_brain.errors import CommandError
from tandem_brain.store import Store

log = logging.getLogger(__name__)
ROUTE = "wearables.sync"
KINDS = {"whoop": "WHOOP", "strava": "Strava", "garmin_direct": "Garmin Connect"}
MIN_INTERVAL = {"garmin_direct": 30}  # §19: Garmin direct at most every 30 minutes, the rest every 15
DEFAULT_MIN_INTERVAL = 15
GARMIN_ID = "garmin"
FAILURES_TO_CARD = 3
RECONNECT_KIND = "wearable_reconnect"
FAILURES = "wearables.failures"  # setting: {source id: failures in a row}


class GarminKeys:
    """The Keychain slot `garmin_tokens` through senses (POST /keys/set, /keys/get, /keys/delete)."""

    def __init__(self, senses: Any):
        self.senses = senses

    async def get(self) -> str | None:
        answer = await self.senses.call("POST", "/keys/get", {"id": "garmin_tokens"})
        value = answer.get("value") if isinstance(answer, dict) else None
        return value if isinstance(value, str) and value else None

    async def set(self, value: str) -> None:
        await self.senses.call("POST", "/keys/set", {"id": "garmin_tokens", "value": value})

    async def delete(self) -> None:
        await self.senses.call("POST", "/keys/delete", {"id": "garmin_tokens"})


class Wearables:
    def __init__(self, store: Store, *, composio: Any = None, garmin: GarminConnector | None = None,
                 scheduler: Any = None, cards: Any = None, poll_every: float = 2.0, poll_for: float = 300.0,
                 clock: Callable[[], datetime] | None = None):
        self.store = store
        self.composio = composio
        self.garmin = garmin
        self.scheduler = scheduler
        self.cards = cards
        self.updates: Any = None  # §22 producers (main sets it): day_synced, recovery, sync_failed
        self.poll_every = poll_every
        self.poll_for = poll_for
        self.clock = clock or (lambda: datetime.now().astimezone())
        self.tasks: dict[str, str] = {}  # source id → scheduler task id (in memory, §19)
        self._syncing: set[str] = set()
        self._polls: set[asyncio.Task] = set()

    # --- reading -------------------------------------------------------------------------------------------------

    def list(self) -> list[dict[str, Any]]:
        return self.store.read({"entity": "wearable_source"})

    def _source(self, source_id: Any) -> dict[str, Any]:
        rows = self.store.read({"entity": "wearable_source", "id": source_id}) if isinstance(source_id, str) and source_id else []
        if not rows:
            raise CommandError("not_found", f"No wearable source {source_id!r}")
        return rows[0]

    # --- scheduling ----------------------------------------------------------------------------------------------

    def schedule(self, source: dict[str, Any]) -> None:
        """(Re)plans the source's repeating sync; an inactive source has none."""
        old = self.tasks.pop(source["id"], None)
        if old and self.scheduler:
            self.scheduler.cancel(old)
        if self.scheduler and source.get("on", True):
            # The floor holds here too: store.apply can write any interval_min (review 16.12.).
            minutes = max(int(source.get("interval_min") or 60), MIN_INTERVAL.get(source["kind"], DEFAULT_MIN_INTERVAL))
            self.tasks[source["id"]] = self.scheduler.every(timedelta(minutes=minutes), ROUTE, {"id": source["id"]})

    def schedule_all(self) -> None:
        """At brain start: plan every active source, plus one sync of all of them a minute after start (A4)."""
        for source in self.list():
            self.schedule(source)
        if self.scheduler and self.list():
            self.scheduler.at(self.clock() + timedelta(minutes=1), ROUTE)

    async def route(self, payload: Any = None) -> None:
        """The scheduler route: `{"id"}` syncs that source, no payload syncs every active one. Never raises (a raise
        would stop the scheduler's other due tasks); a failure is recorded on the source instead."""
        source_id = payload.get("id") if isinstance(payload, dict) else None
        sources = [s for s in self.list() if s.get("on", True)] if source_id is None else \
            self.store.read({"entity": "wearable_source", "id": source_id})
        for source in sources:
            try:
                await self._sync_one(source, scheduled=True)
            except Exception:  # e.g. the source was disconnected while it synced
                log.exception("wearable sync of %s ended without a record", source.get("id"))

    # --- commands ------------------------------------------------------------------------------------------------

    async def connect(self, args: dict[str, Any]) -> dict[str, Any]:
        kind = str(args.get("kind") or "").strip().lower()
        if kind not in {"whoop", "strava"}:
            raise CommandError("bad_args", "kind is whoop or strava (Garmin signs in with wearables.garmin.login)")
        if self.composio is None:
            raise CommandError("not_ready", "Connected apps need senses")
        alias = str(args.get("alias") or "").strip()
        link = await self.composio.link(kind, alias or KINDS[kind])
        if link.get("already_connected") and link.get("connected_account_id"):
            self._add(kind, link["connected_account_id"], alias)
            return link
        request_id = link.get("request_id")
        if request_id:
            task = asyncio.create_task(self._await_active(kind, str(request_id), alias))
            self._polls.add(task)
            task.add_done_callback(self._polls.discard)
        return {"redirect_url": link.get("redirect_url"), "request_id": request_id}

    async def _await_active(self, kind: str, request_id: str, alias: str) -> dict[str, Any] | None:
        deadline = time.monotonic() + self.poll_for
        while time.monotonic() < deadline:
            try:
                status = await self.composio.link_status(request_id)
            except CommandError:
                status = {}
            if status.get("status") == "ACTIVE":
                return self._add(kind, str(status.get("connected_account_id") or request_id), alias)
            if status.get("status") == "FAILED":
                return None
            await asyncio.sleep(self.poll_every)
        return None

    def _add(self, kind: str, account: str, alias: str = "", source_id: str | None = None) -> dict[str, Any]:
        source_id = source_id or f"{kind}:{account}"
        if not self.store.read({"entity": "wearable_source", "id": source_id}):
            label = KINDS[kind] + (f" · {alias}" if alias and alias != KINDS[kind] else "")
            self.store.apply({"entity": "wearable_source", "op": "insert", "data": {
                "id": source_id, "kind": kind, "label": label, "interval_min": 60, "on": True,
            }}, by="agent")
        source = self._source(source_id)
        self.schedule(source)
        return source

    async def garmin_login(self, args: dict[str, Any]) -> dict[str, Any]:
        if self.garmin is None:
            raise CommandError("not_ready", "Garmin needs senses for the Keychain")
        answer = await self.garmin.login(str(args.get("email") or ""), str(args.get("password") or ""),
                                         str(args["mfa"]) if args.get("mfa") else None)
        if answer.get("ok"):
            self._add("garmin_direct", "", source_id=GARMIN_ID)
            self._set_failures(GARMIN_ID, 0)
            if self.store.read({"entity": "wearable_source", "id": GARMIN_ID})[0].get("error"):
                self.store.apply({"entity": "wearable_source", "op": "update", "id": GARMIN_ID, "data": {"error": None}}, by="agent")
        return answer

    async def sync(self, args: dict[str, Any] | None = None) -> dict[str, Any]:
        source_id = (args or {}).get("id")
        sources = [self._source(source_id)] if source_id else [s for s in self.list() if s.get("on", True)]
        synced, errors, skipped = 0, [], []
        for source in sources:
            outcome = await self._sync_one(source, scheduled=False)
            if outcome == "skipped":
                skipped.append(source["id"])
            elif isinstance(outcome, str):
                errors.append({"id": source["id"], "error": outcome})
            else:
                synced += 1
        return {"synced": synced, "errors": errors, "skipped": skipped}

    def set(self, args: dict[str, Any]) -> dict[str, Any]:
        source = self._source(args.get("id"))
        change: dict[str, Any] = {}
        if "interval_min" in args and args["interval_min"] is not None:
            minutes = args["interval_min"]
            floor = MIN_INTERVAL.get(source["kind"], DEFAULT_MIN_INTERVAL)
            if not isinstance(minutes, int) or isinstance(minutes, bool) or minutes < floor:
                raise CommandError("bad_args", f"{source['label']} syncs at most every {floor} minutes")
            change["interval_min"] = minutes
        if "on" in args and args["on"] is not None:
            if not isinstance(args["on"], bool):
                raise CommandError("bad_args", "on is true or false")
            change["on"] = args["on"]
        if change:
            self.store.apply({"entity": "wearable_source", "op": "update", "id": source["id"], "data": change}, by="you")
        updated = self._source(source["id"])
        self.schedule(updated)
        return updated

    async def disconnect(self, args: dict[str, Any]) -> dict[str, Any]:
        source = self._source(args.get("id"))
        task = self.tasks.pop(source["id"], None)
        if task and self.scheduler:
            self.scheduler.cancel(task)
        if source["kind"] == "garmin_direct":
            if self.garmin is not None:
                await self.garmin.disconnect()
        elif self.composio is not None:
            await self.composio.disconnect(source["id"].split(":", 1)[1])
        self.store.apply({"entity": "wearable_source", "op": "delete", "id": source["id"]}, by="you")
        self._set_failures(source["id"], None)
        return {"id": source["id"], "disconnected": True}

    # --- one sync ------------------------------------------------------------------------------------------------

    def _connector(self, source: dict[str, Any]) -> tuple[Any, str]:
        kind = source["kind"]
        if kind == "garmin_direct":
            if self.garmin is None:
                raise CommandError("not_ready", "Garmin needs senses for the Keychain")
            return self.garmin, ""
        if self.composio is None:
            raise CommandError("not_ready", "Connected apps need senses")
        account = source["id"].split(":", 1)[1]
        if kind == "whoop":
            return WhoopConnector(self.store, self.composio), account
        if kind == "strava":
            return StravaConnector(self.store, self.composio), account
        raise CommandError("bad_args", f"Unknown wearable kind {kind}")

    async def _sync_one(self, source: dict[str, Any], scheduled: bool) -> Any:
        """None on success, "skipped" under the Garmin rate limit, else the error text."""
        if source["id"] in self._syncing:
            return "skipped"
        self._syncing.add(source["id"])
        try:
            return await self._sync_source(source, scheduled)
        finally:
            self._syncing.discard(source["id"])

    async def _sync_source(self, source: dict[str, Any], scheduled: bool) -> Any:
        now = self.clock()
        floor = MIN_INTERVAL.get(source["kind"])
        last = parse_time(source.get("last_sync"))
        if floor and last and now - last < timedelta(minutes=floor):
            return "skipped"
        started = time.monotonic()
        try:
            connector, account = self._connector(source)
            result = await connector.sync(account, source.get("watermark"))
        except Exception as error:  # every failure is recorded, never swallowed silently
            message = (str(error) or type(error).__name__)[:200]
            if not self.store.read({"entity": "wearable_source", "id": source["id"]}):
                return message  # disconnected meanwhile: nothing left to mark
            self.store.apply({"entity": "wearable_source", "op": "update", "id": source["id"], "data": {"error": message}}, by="agent")
            self._log(now, source, "error", started, message)
            failures = self._failures().get(source["id"], 0) + 1
            self._set_failures(source["id"], failures)
            if failures == FAILURES_TO_CARD:
                self._reconnect_card(source, message)
                if self.updates is not None:
                    self.updates.sync_failed(source, message)
            return message
        if not self.store.read({"entity": "wearable_source", "id": source["id"]}):
            return None  # disconnected meanwhile; the synced rows stay, like after any sync
        self.store.apply({"entity": "wearable_source", "op": "update", "id": source["id"], "data": {
            "last_sync": now.isoformat(timespec="seconds"), "watermark": result.watermark, "error": None,
        }}, by="agent")
        self._set_failures(source["id"], 0)
        if self.updates is not None:
            try:
                self.updates.synced(source)
            except Exception:  # an update is information; it never fails the sync that produced it
                log.exception("updates after %s sync failed", source["id"])
        if result.changed or not scheduled:
            self._log(now, source, "ok", started, f"{result.days} days · {result.workouts} workouts")
        return None

    def _log(self, now: datetime, source: dict[str, Any], status: str, started: float, text: str) -> None:
        self.store.apply({"entity": "automation_run", "op": "insert", "data": {
            "t": now.strftime("%Y-%m-%d %H:%M"), "n": f"Sync {source['label']}", "st": status,
            "d": f"{time.monotonic() - started:.1f} s", "x": text[:200],
        }}, by="agent")

    def _failures(self) -> dict[str, int]:
        value = self.store.settings_get().get(FAILURES)
        return value if isinstance(value, dict) else {}

    def _set_failures(self, source_id: str, count: int | None) -> None:
        current = self._failures()
        if current.get(source_id) == count or (count is None and source_id not in current):
            return
        if count is None:
            current.pop(source_id, None)
        else:
            current[source_id] = count
        self.store.settings_set({FAILURES: current}, by="agent")

    def _reconnect_card(self, source: dict[str, Any], message: str) -> None:
        if self.cards is None:
            return
        card_id = "reconnect-" + source["id"].replace(":", "-")[:50]
        try:
            self.cards.prepare({
                "id": card_id, "kind": RECONNECT_KIND, "app": "tandem", "title": f"Reconnect {source['label']}",
                "why": f"The last {FAILURES_TO_CARD} syncs failed ({message}). Sign in again under Settings → Connected Apps → Health.",
                "cta": "Open Connected Apps", "tool": f"wearables.connect({source['kind']})", "goal": "Health · wearables",
            })
        except CommandError as error:
            if error.code != "already_exists":
                raise


def wearables_commands(store: Store, senses: Any, scheduler: Any = None, cards: Any = None) -> tuple[dict[str, Any], Wearables]:
    """The `wearables.*` commands and the service behind them; `main` registers the scheduler route and plans the
    syncs of every active source at start."""
    composio = SensesComposioClient(store, senses) if senses else None
    garmin = GarminConnector(store, GarminConnectClient, GarminKeys(senses)) if senses else None
    service = Wearables(store, composio=composio, garmin=garmin, scheduler=scheduler, cards=cards)
    commands = {
        "wearables.list": lambda _args: service.list(),
        "wearables.connect": service.connect,
        "wearables.garmin.login": service.garmin_login,
        "wearables.sync": service.sync,
        "wearables.set": service.set,
        "wearables.disconnect": service.disconnect,
    }
    return commands, service


def is_reconnect_card(card: dict[str, Any]) -> bool:
    return card.get("kind") == RECONNECT_KIND

