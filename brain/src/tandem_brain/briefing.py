"""Morning Briefing engine (Phase 8 M35 · T35.2).

Builds a configurable, context-rich Morning Briefing card (Calendar, Priority Mail, Prepared cards,
active Projects, Recovery/Fitness, overnight Automations & Newsletters) formatted for the Tandem Chat
Stage-Mode card and paired with a natural German speech script for Gemini Live or AI TTS.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any
import uuid

from tandem_brain.store import Store

SETTINGS_KEY = "briefing.config"
STATE_KEY = "briefing.latest"

DEFAULT_BRIEFING_CONFIG: dict[str, Any] = {
    "enabled": True,
    "time": "07:30",
    "schedule": "every day 07:30",
    "catchUp": True,
    "depth": "detailed",  # "compact" | "detailed"
    "autoRead": False,
    "target": "chat",
    "sections": {
        "calendar": True,
        "mail": True,
        "prepared": True,
        "projects": True,
        "openLoops": True,
        "fitness": True,
        "overnight": True,
    },
}


def get_config(store: Store) -> dict[str, Any]:
    raw = store.settings_get().get(SETTINGS_KEY)
    cfg = dict(DEFAULT_BRIEFING_CONFIG)
    cfg["sections"] = dict(DEFAULT_BRIEFING_CONFIG["sections"])
    if isinstance(raw, dict):
        for k in ("enabled", "time", "schedule", "catchUp", "depth", "autoRead", "target"):
            if k in raw:
                cfg[k] = raw[k]
        if isinstance(raw.get("sections"), dict):
            for sk in cfg["sections"]:
                if sk in raw["sections"]:
                    cfg["sections"][sk] = bool(raw["sections"][sk])
    return cfg


def save_config(store: Store, patch: dict[str, Any]) -> dict[str, Any]:
    cfg = get_config(store)
    for k in ("enabled", "time", "schedule", "catchUp", "depth", "autoRead", "target"):
        if k in patch and patch[k] is not None:
            cfg[k] = patch[k]
    if "time" in patch and isinstance(patch.get("time"), str) and patch["time"].strip():
        t = patch["time"].strip()
        if ":" in t and not str(patch.get("schedule") or "").strip():
            cfg["schedule"] = f"every day {t}"
    if isinstance(patch.get("sections"), dict):
        for sk in cfg["sections"]:
            if sk in patch["sections"]:
                cfg["sections"][sk] = bool(patch["sections"][sk])
    store.settings_set({SETTINGS_KEY: cfg}, by="you")
    existing = store.read({"entity": "automation", "id": "auto-morning-brief"})
    if existing:
        store.apply({
            "entity": "automation",
            "op": "update",
            "id": "auto-morning-brief",
            "data": {
                "on": bool(cfg.get("enabled", True)),
                "tl": str(cfg.get("schedule") or f"every day {cfg.get('time') or '07:30'}"),
                "model": "code",
            },
        }, by="you")
    return cfg


def _speech_script(briefing: dict[str, Any]) -> str:
    lines = [f"Guten Morgen! Hier ist dein Tandem Briefing für {briefing['dateLabel']}."]
    if briefing.get("catchUp"):
        lines.append(f"Hinweis: Dieses Briefing wurde nachgeholt, da dein Mac zur geplanten Zeit {briefing['scheduledTime']} noch aus war.")
    for tile in briefing.get("tiles") or []:
        lines.append(f"{tile['title']}: {tile['summary']}.")
    if briefing.get("depth") == "detailed":
        for sec in briefing.get("sections") or []:
            items = sec.get("items") or []
            if items:
                head = "; ".join(f"{it['title']}" for it in items[:3])
                lines.append(f"{sec['title']}: {head}.")
    lines.append("Sag einfach Bescheid, womit wir starten sollen.")
    return " ".join(lines)


def build_morning_briefing(
    store: Store,
    home: str | Path,
    *,
    config: dict[str, Any] | None = None,
    now: datetime | None = None,
    catch_up: bool = False,
) -> dict[str, Any]:
    moment = now or datetime.now().astimezone()
    cfg = config or get_config(store)
    sec_cfg = cfg.get("sections") or DEFAULT_BRIEFING_CONFIG["sections"]
    today_iso = moment.date().isoformat()
    today_wd = moment.weekday()

    events = [
        e for e in (store.read({"entity": "event"}) or [])
        if isinstance(e, dict) and e.get("day") in (today_wd, today_iso)
    ]
    events.sort(key=lambda e: float(e.get("start") or 0) if isinstance(e.get("start"), (int, float)) else 0.0)

    threads = [
        t for t in (store.read({"entity": "thread"}) or [])
        if isinstance(t, dict) and t.get("unread")
    ]
    if not threads:
        threads = [t for t in (store.read({"entity": "thread"}) or []) if isinstance(t, dict)][:5]
    threads.sort(key=lambda t: float(t.get("score") or 0), reverse=True)

    cards = [
        c for c in (store.read({"entity": "card"}) or [])
        if isinstance(c, dict) and c.get("status") in (None, "", "pending", "open")
    ]
    projects = [p for p in (store.read({"entity": "project"}) or []) if isinstance(p, dict)][:6]
    workouts = [
        w for w in (store.read({"entity": "workout"}) or [])
        if isinstance(w, dict) and w.get("date") == today_iso
    ]
    health = [
        h for h in (store.read({"entity": "health_daily"}) or [])
        if isinstance(h, dict) and h.get("date") == today_iso
    ]
    notifications = [
        n for n in (store.read({"entity": "notification"}) or [])
        if isinstance(n, dict) and not n.get("read") and n.get("area") in ("newsletter", "system", "finance", "agents")
    ]
    open_loops = [t for t in store.read({"entity": "task"}) if t["status"] == "open"]
    try:
        from tandem_brain.open_loops import list_loops
        for lp in list_loops(home, status="open"):
            open_loops.append({"title": lp.get("title"), "due": lp.get("dueDate") or lp.get("waitingOn") or "Open loop", "project": lp.get("project") or ""})
    except Exception:
        pass

    tiles: list[dict[str, str]] = [
        {
            "tone": "blue",
            "title": "Kalender",
            "summary": f"{len(events)} Termin{'e' if len(events) != 1 else ''} heute" if events else "Heute noch frei",
        },
        {
            "tone": "amber",
            "title": "Postfach & Cards",
            "summary": f"{len(cards)} Entwürfe · {len(threads)} wichtige Mails",
        },
        {
            "tone": "green",
            "title": "Fokus & Projekte",
            "summary": f"{len(projects)} Projekte · {len(open_loops)} offene Aufgaben",
        },
    ]

    sections: list[dict[str, Any]] = []
    if sec_cfg.get("calendar"):
        sections.append({
            "id": "calendar",
            "title": "Kalender & Vorbereitung",
            "items": [
                {
                    "meta": str(e.get("start") or "Heute"),
                    "title": str(e.get("title") or "Termin"),
                    "detail": str(e.get("cat") or "Meeting"),
                }
                for e in events[:5]
            ],
        })
    if sec_cfg.get("mail") or sec_cfg.get("prepared"):
        mail_items = [
            {
                "meta": f"Score {int(t['score'])}" if t.get("score") is not None else "Mail",
                "title": str(t.get("subj") or t.get("subject") or t.get("from") or "E-Mail"),
                "detail": str(t.get("from") or t.get("snippet") or "")[:120],
            }
            for t in threads[:4]
        ]
        if sec_cfg.get("prepared") and cards:
            mail_items.append({
                "meta": "Prepared",
                "title": f"{len(cards)} offene Approval-Card{'s' if len(cards) != 1 else ''}",
                "detail": ", ".join(str(c.get("title") or "Entwurf") for c in cards[:3]),
            })
        sections.append({"id": "mail", "title": "Prioritäts-Mails & Entwürfe", "items": mail_items})
    if sec_cfg.get("projects"):
        sections.append({
            "id": "projects",
            "title": "Aktive Projekte",
            "items": [
                {"meta": "Projekt", "title": str(p.get("name") or p.get("id") or "Projekt"), "detail": str(p.get("goal") or p.get("summary") or "")[:100]}
                for p in projects[:4]
            ],
        })
    if sec_cfg.get("openLoops") and open_loops:
        sections.append({
            "id": "openLoops",
            "title": "Offene Schleifen",
            "items": [
                {"meta": str(t.get("due") or "Offen"), "title": str(t.get("title") or "Aufgabe"), "detail": str(t.get("project") or "")}
                for t in open_loops[:4]
            ],
        })
    if sec_cfg.get("fitness") and (health or workouts):
        fit_items: list[dict[str, str]] = []
        if health and health[0].get("readiness") is not None:
            fit_items.append({"meta": "Recovery", "title": f"Readiness {health[0]['readiness']} %", "detail": "Tagesform aus Health-Sync"})
        for w in workouts[:2]:
            fit_items.append({"meta": f"{w.get('dur') or 0} min", "title": str(w.get("title") or "Training"), "detail": str(w.get("sport") or "")})
        sections.append({"id": "fitness", "title": "Fitness & Recovery", "items": fit_items})
    if sec_cfg.get("overnight") and notifications:
        sections.append({
            "id": "overnight",
            "title": "Nacht-Jobs & Newsletter",
            "items": [
                {"meta": str(n.get("area") or "Update"), "title": str(n.get("title") or "Update"), "detail": str(n.get("body") or "")[:100]}
                for n in notifications[:4]
            ],
        })

    briefing: dict[str, Any] = {
        "id": "brief_" + uuid.uuid4().hex[:10],
        "date": today_iso,
        "dateLabel": moment.strftime("%a, %d.%m.%Y"),
        "generatedAt": moment.isoformat(timespec="seconds"),
        "timeLabel": moment.strftime("%H:%M"),
        "scheduledTime": str(cfg.get("time") or "07:30"),
        "catchUp": bool(catch_up),
        "depth": str(cfg.get("depth") or "detailed"),
        "seen": False,
        "seenAt": None,
        "tiles": tiles,
        "sections": [s for s in sections if s["items"]],
        "summary": f"{len(events)} Termine · {len(cards)} Entwürfe · {len(open_loops)} offene Aufgaben · {len(notifications)} neue Updates",
    }
    briefing["speechScript"] = _speech_script(briefing)
    return briefing


def publish_to_chat(store: Store, briefing: dict[str, Any]) -> dict[str, Any]:
    store.settings_set({STATE_KEY: briefing}, by="system")
    msg_id = "briefmsg_" + briefing["date"].replace("-", "")
    body = f"**Morning Briefing · {briefing['dateLabel']}**" + (" *(nachgeholt)*" if briefing.get("catchUp") else "") + f"\n{briefing['summary']}"
    existing = store.read({"entity": "message", "id": msg_id})
    data = {
        "id": msg_id,
        "agent": "main",
        "who": "tandem",
        "text": body,
        "t": briefing["timeLabel"],
    }
    if existing:
        store.apply({"entity": "message", "op": "update", "id": msg_id, "data": data}, by="system")
    else:
        store.apply({"entity": "message", "op": "insert", "data": data}, by="system")
    return briefing


def acknowledge(store: Store, briefing_id: str | None = None, *, now: datetime | None = None) -> dict[str, Any]:
    moment = now or datetime.now().astimezone()
    latest = store.settings_get().get(STATE_KEY)
    if isinstance(latest, dict) and (not briefing_id or latest.get("id") == briefing_id):
        updated = {**latest, "seen": True, "seenAt": moment.isoformat(timespec="seconds")}
        store.settings_set({STATE_KEY: updated}, by="you")
        return updated
    return {"ok": True, "seen": True}


class BriefingService:
    def __init__(self, home: str | Path, store: Store, *, clock: Callable[[], datetime] | None = None):
        self.home = Path(home)
        self.store = store
        self.clock = clock or (lambda: datetime.now().astimezone())

    def commands(self) -> dict[str, Any]:
        return {
            "briefing.get": lambda _args: {"config": get_config(self.store), "latest": self.store.settings_get().get(STATE_KEY)},
            "briefing.configure": lambda args: save_config(self.store, args or {}),
            "briefing.generate": lambda args: self.run(catch_up=bool((args or {}).get("catchUp"))),
            "briefing.acknowledge": lambda args: acknowledge(self.store, (args or {}).get("id"), now=self.clock()),
        }

    def run(self, *, catch_up: bool = False) -> dict[str, Any]:
        briefing = build_morning_briefing(self.store, self.home, now=self.clock(), catch_up=catch_up)
        return publish_to_chat(self.store, briefing)
