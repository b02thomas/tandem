"""Newsletter, multi-page newspaper editions, Pre-Meeting-Dossiers & `news.podcast` tool (Phase 8 M35 · T35.3).

Features:
- SSRF-safe RSS/Atom fetcher extracting headline, link, summary and optional `og:image`/enclosure image URL.
- Multi-page edition builder (`AI & Agents`, `Aktien & Depot`, `Welt & Wirtschaft` from public RSS feeds).
- Pre-Meeting-Dossier generator reusing the exact same editorial reader format in `Updates`.
- Saving any edition/dossier directly into `Projekte/<folder>/context/` so agents can reuse it as context.
- Pure voice/agent tool `news.podcast` returning a concise spoken German podcast script for Gemini Live or AI TTS.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import datetime
import html as html_lib
import ipaddress
from pathlib import Path
import re
import socket
import subprocess
from typing import Any
from urllib.parse import urlparse
import uuid
import xml.etree.ElementTree as ET

import httpx

from tandem_brain.errors import CommandError
from tandem_brain.folders import CONTEXT, pick
from tandem_brain.store import Store

SETTINGS_KEY = "newsletter.config"
EDITIONS_KEY = "newsletter.editions"
CUSTOM_AUTOMATION_PREFIX = "auto-newsletter-custom-"

DEFAULT_SECTIONS: list[dict[str, Any]] = [
    {"id": "ai", "name": "KI & Agenten", "enabled": True, "kicker": "KI & AGENTEN"},
    {"id": "depot", "name": "Aktien & Depot", "enabled": True, "kicker": "AKTIEN & DEPOT"},
    {"id": "world", "name": "Welt & Wirtschaft", "enabled": True, "kicker": "WELT & WIRTSCHAFT"},
]

DEFAULT_NEWSLETTER_CONFIG: dict[str, Any] = {
    "title": "Die Morgenausgabe",
    "morningEnabled": True,
    "time": "08:00",
    "eveningEnabled": True,
    "eveningTime": "20:00",
    "customEditions": [],
    "days": [1, 1, 1, 1, 1, 1, 0],
    "schedule": "every day 08:00",
    "catchUp": True,
    "project": "",
    "style": "Executive Briefing (mit Quellen)",
    "sections": [dict(s) for s in DEFAULT_SECTIONS],
    "sources": [
        {"id": "src-decoder", "kind": "RSS", "section": "ai", "label": "The Decoder", "url": "https://the-decoder.de/feed/"},
        {"id": "src-mit-ai", "kind": "RSS", "section": "ai", "label": "MIT News", "url": "https://news.mit.edu/rss/topic/artificial-intelligence2"},
        {"id": "src-ts-wirtschaft", "kind": "RSS", "section": "depot", "label": "tagesschau Wirtschaft", "url": "https://www.tagesschau.de/wirtschaft/index~rss2.xml"},
        {"id": "src-ts-ausland", "kind": "RSS", "section": "world", "label": "tagesschau Ausland", "url": "https://www.tagesschau.de/ausland/index~rss2.xml"},
    ],
    "watchlist": [],
}

# Defaults up to v0.2.21 that are dead or carry neither photos nor text -> id of the default that replaces them.
_OLD_DEFAULT_SOURCES = {
    ("src-lc", "https://blog.langchain.dev/rss/"): "src-decoder",
    ("src-gn-fin", "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=de&gl=DE&ceid=DE:de"): "src-ts-wirtschaft",
    ("src-gn-world", "https://news.google.com/rss/headlines/section/topic/WORLD?hl=de&gl=DE&ceid=DE:de"): "src-ts-ausland",
}

_SECTION_META = {
    "ai": ("S. 1", "KI & Agenten", "KI & AGENTEN"),
    "depot": ("S. 2", "Aktien & Depot", "AKTIEN & DEPOT"),
    "world": ("S. 3", "Welt & Wirtschaft", "WELT & WIRTSCHAFT"),
}


def _slug_section_id(name: str, existing: set[str]) -> str:
    low = (
        str(name or "")
        .strip()
        .lower()
        .replace("ä", "ae")
        .replace("ö", "oe")
        .replace("ü", "ue")
        .replace("ß", "ss")
    )
    base = re.sub(r"[^a-z0-9]+", "-", low).strip("-")[:28] or "ressort"
    cand = base
    n = 2
    while cand in existing:
        cand = f"{base}-{n}"
        n += 1
    return cand


def _is_safe_url(url: str) -> bool:
    try:
        parsed = urlparse(str(url or "").strip())
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "::1") or host.endswith(".local"):
        return False
    try:
        for info in socket.getaddrinfo(host, None):
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return False
    except OSError:
        return False
    return True


def _strip_html(text: str) -> str:
    clean = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", html_lib.unescape(clean)).strip()


def _extract_image(node: ET.Element) -> str:
    for tag in ("{http://search.yahoo.com/mrss/}content", "{http://search.yahoo.com/mrss/}thumbnail", "enclosure"):
        el = node.find(tag)
        if el is not None:
            url = (el.attrib.get("url") or "").strip()
            if url.startswith(("http://", "https://")):
                return url
    desc = node.findtext("description") or node.findtext("{http://www.w3.org/2005/Atom}summary") or ""
    m = re.search(r'<img[^>]+src=["\'](https?://[^"\']+)["\']', desc, re.IGNORECASE)
    return m.group(1) if m else ""


def parse_feed_xml(xml_text: str, *, source_label: str = "Feed", limit: int = 5) -> list[dict[str, str]]:
    """Parse RSS 2.0 or Atom XML safely into normalized news items."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    out: list[dict[str, str]] = []
    # RSS 2.0
    for item in root.findall(".//item")[:limit]:
        title = _strip_html(item.findtext("title") or "")
        link = (item.findtext("link") or "").strip()
        desc = _strip_html(item.findtext("description") or "")[:280]
        if title:
            # Prefix bare version tags (e.g. GitHub Release feeds like "v2.1.353") with the source label.
            if re.fullmatch(r"v?\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.]+)?", title) and source_label:
                title = f"{source_label}: {title}"
            out.append({
                "headline": title,
                "text": desc or "Weitere Details in der Originalquelle.",
                "url": link if link.startswith(("http://", "https://")) else "#",
                "sourceLabel": source_label,
                "imageUrl": _extract_image(item),
            })
    if out:
        return out
    # Atom
    ns = "{http://www.w3.org/2005/Atom}"
    for entry in root.findall(f".//{ns}entry")[:limit]:
        title = _strip_html(entry.findtext(f"{ns}title") or "")
        link_el = entry.find(f"{ns}link")
        link = (link_el.attrib.get("href") if link_el is not None else "") or ""
        summary = _strip_html(entry.findtext(f"{ns}summary") or entry.findtext(f"{ns}content") or "")[:280]
        if title:
            if re.fullmatch(r"v?\d+\.\d+(?:\.\d+)*(?:[-+][A-Za-z0-9.]+)?", title) and source_label:
                title = f"{source_label}: {title}"
            out.append({
                "headline": title,
                "text": summary or "Weitere Details in der Originalquelle.",
                "url": link if link.startswith(("http://", "https://")) else "#",
                "sourceLabel": source_label,
                "imageUrl": _extract_image(entry),
            })
    return out


async def fetch_rss_with_status(url: str, *, source_label: str = "Feed", limit: int = 4) -> tuple[list[dict[str, str]], str | None]:
    from urllib.parse import urljoin

    current = str(url or "").strip()
    if not _is_safe_url(current):
        return [], "Ungültige oder gesperrte Adresse"
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=False, headers={"User-Agent": "Tandem/1.0"}) as client:
            for _ in range(4):
                resp = await client.get(current)
                if resp.status_code in (301, 302, 303, 307, 308):
                    loc = (resp.headers.get("location") or "").strip()
                    if not loc:
                        return [], "Leere Weiterleitung"
                    nxt = urljoin(current, loc)
                    if not _is_safe_url(nxt):
                        return [], "Weiterleitung nicht erlaubt"
                    current = nxt
                    continue
                if resp.status_code != 200:
                    return [], f"HTTP {resp.status_code}"
                items = parse_feed_xml(resp.text, source_label=source_label, limit=limit)
                if not items:
                    return [], "Keine Meldungen im Feed gefunden"
                return items, None
            return [], "Zu viele Weiterleitungen"
    except Exception:
        return [], "Quelle nicht erreichbar"


async def fetch_rss_items(url: str, *, source_label: str = "Feed", limit: int = 4) -> list[dict[str, str]]:
    items, _err = await fetch_rss_with_status(url, source_label=source_label, limit=limit)
    return items


def _normalize_sections(raw_sections: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_sections, list) or not raw_sections:
        return [dict(s) for s in DEFAULT_SECTIONS]
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for sec in raw_sections:
        if not isinstance(sec, dict):
            continue
        name = str(sec.get("name") or sec.get("tab") or "").strip()[:50]
        raw_id = str(sec.get("id") or "").strip()
        if not name and raw_id in _SECTION_META:
            name = _SECTION_META[raw_id][1]
        if not name:
            continue
        sec_id = raw_id if raw_id and raw_id not in seen else _slug_section_id(name, seen)
        seen.add(sec_id)
        out.append({
            "id": sec_id,
            "name": name,
            "enabled": bool(sec.get("enabled", True)),
            "kicker": str(sec.get("kicker") or name.upper())[:48],
        })
    return out or [dict(s) for s in DEFAULT_SECTIONS]


def _normalize_time(val: Any, fallback: str = "08:00") -> str:
    s = str(val or "").strip()
    m = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", s)
    return f"{int(m.group(1)):02d}:{m.group(2)}" if m else fallback


def _normalize_days(val: Any) -> list[int]:
    if isinstance(val, list) and len(val) == 7:
        return [1 if x else 0 for x in val]
    return list(DEFAULT_NEWSLETTER_CONFIG["days"])


def _clean_source(s: dict[str, Any], valid_sections: set[str], default_section: str) -> dict[str, Any] | None:
    url = str(s.get("url") or "").strip()
    if not url:
        return None
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "https://" + url
    sec = str(s.get("section") or default_section).strip()
    if valid_sections and sec not in valid_sections:
        sec = default_section
    out: dict[str, Any] = {
        "id": str(s.get("id") or "src-" + uuid.uuid4().hex[:6]),
        "kind": str(s.get("kind") or "RSS"),
        "section": sec,
        "label": str(s.get("label") or urlparse(url).netloc or url)[:80],
        "url": url,
    }
    if s.get("status") in ("ok", "error", "new"):
        out["status"] = s["status"]
    if s.get("lastChecked"):
        out["lastChecked"] = str(s["lastChecked"])[:32]
    if isinstance(s.get("storyCount"), int):
        out["storyCount"] = max(0, int(s["storyCount"]))
    if s.get("error"):
        out["error"] = str(s["error"])[:140]
    return out


def _replace_old_defaults(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Swap untouched old default sources; a source with its own id or address is never changed."""
    defaults = {s["id"]: s for s in DEFAULT_NEWSLETTER_CONFIG["sources"]}
    urls = {s["url"] for s in sources}
    out: list[dict[str, Any]] = []
    for source in sources:
        new = defaults.get(_OLD_DEFAULT_SOURCES.get((source["id"], source["url"]), ""))
        if new is None:
            out.append(source)
        elif new["url"] not in urls:
            out.append({**new, "section": source["section"]})
    return out


def _normalize_custom_editions(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:48]
        if not name:
            continue
        eid = str(item.get("id") or f"custom-{i + 1}").strip()[:40]
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", eid) or eid in seen:
            suffix = i + 1
            while f"custom-{suffix}" in seen:
                suffix += 1
            eid = f"custom-{suffix}"
        seen.add(eid)
        out.append({
            "id": eid,
            "name": name,
            "time": _normalize_time(item.get("time"), "12:30"),
            "enabled": bool(item.get("enabled", True)),
        })
        if len(out) >= 8:
            break
    return out


def get_config(store: Store) -> dict[str, Any]:
    raw = store.settings_get().get(SETTINGS_KEY)
    cfg = dict(DEFAULT_NEWSLETTER_CONFIG)
    cfg["sections"] = [dict(s) for s in DEFAULT_SECTIONS]
    cfg["sources"] = [dict(s) for s in DEFAULT_NEWSLETTER_CONFIG["sources"]]
    cfg["watchlist"] = list(DEFAULT_NEWSLETTER_CONFIG["watchlist"])
    cfg["days"] = list(DEFAULT_NEWSLETTER_CONFIG["days"])
    cfg["customEditions"] = []
    if isinstance(raw, dict):
        for k in ("title", "schedule", "catchUp", "project", "style", "morningEnabled", "eveningEnabled"):
            if k in raw and raw[k] is not None:
                cfg[k] = raw[k]
        if "time" in raw and raw["time"] is not None:
            cfg["time"] = _normalize_time(raw["time"], cfg["time"])
        elif raw.get("schedule"):
            cfg["time"] = _normalize_time(raw["schedule"], cfg["time"])
        if "eveningTime" in raw and raw["eveningTime"] is not None:
            cfg["eveningTime"] = _normalize_time(raw["eveningTime"], cfg["eveningTime"])
        if "customEditions" in raw:
            cfg["customEditions"] = _normalize_custom_editions(raw.get("customEditions"))
        if "days" in raw:
            cfg["days"] = _normalize_days(raw.get("days"))
        if "sections" in raw:
            cfg["sections"] = _normalize_sections(raw.get("sections"))
        valid_secs = {s["id"] for s in cfg["sections"]}
        default_sec = cfg["sections"][0]["id"] if cfg["sections"] else "ai"
        if isinstance(raw.get("sources"), list):
            cleaned = []
            for s in raw["sources"]:
                if isinstance(s, dict):
                    item = _clean_source(s, valid_secs, default_sec)
                    if item:
                        cleaned.append(item)
            cfg["sources"] = _replace_old_defaults(cleaned)
        if isinstance(raw.get("watchlist"), list):
            cfg["watchlist"] = [str(x).strip() for x in raw["watchlist"] if str(x).strip()]
    return cfg


def save_config(store: Store, patch: dict[str, Any]) -> dict[str, Any]:
    cfg = get_config(store)
    for k in ("title", "schedule", "catchUp", "project", "style", "morningEnabled", "eveningEnabled"):
        if k in patch and patch[k] is not None:
            cfg[k] = patch[k]
    if "time" in patch and patch["time"] is not None:
        cfg["time"] = _normalize_time(patch["time"], cfg["time"])
        cfg["schedule"] = f"every day {cfg['time']}"
    elif "schedule" in patch and patch["schedule"] is not None:
        cfg["time"] = _normalize_time(patch["schedule"], cfg["time"])
    if "eveningTime" in patch and patch["eveningTime"] is not None:
        cfg["eveningTime"] = _normalize_time(patch["eveningTime"], cfg["eveningTime"])
    if "customEditions" in patch:
        cfg["customEditions"] = _normalize_custom_editions(patch.get("customEditions"))
    if "days" in patch:
        cfg["days"] = _normalize_days(patch.get("days"))
    if isinstance(patch.get("sections"), list):
        cfg["sections"] = _normalize_sections(patch["sections"])
    valid_secs = {s["id"] for s in cfg["sections"]}
    default_sec = cfg["sections"][0]["id"] if cfg["sections"] else "ai"
    if isinstance(patch.get("sources"), list):
        clean_sources = []
        for s in patch["sources"]:
            if isinstance(s, dict):
                item = _clean_source(s, valid_secs, default_sec)
                if item:
                    clean_sources.append(item)
        cfg["sources"] = clean_sources
    else:
        # Re-normalize existing sources if a section was removed
        cfg["sources"] = [
            item
            for s in cfg["sources"]
            if (item := _clean_source(s, valid_secs, default_sec)) is not None
        ]
    if isinstance(patch.get("watchlist"), list):
        cfg["watchlist"] = [str(x).strip()[:40] for x in patch["watchlist"] if str(x).strip()][:12]
    store.settings_set({SETTINGS_KEY: cfg}, by="you")
    # Sync scheduled Morning & Evening Newsletter automations so Einrichten directly drives the scheduler.
    for auto_id, enabled_key, time_val in (
        ("auto-newsletter-morning", "morningEnabled", cfg["time"]),
        ("auto-newsletter-evening", "eveningEnabled", cfg["eveningTime"]),
    ):
        if store.read({"entity": "automation", "id": auto_id}):
            store.apply({
                "entity": "automation",
                "op": "update",
                "id": auto_id,
                "data": {
                    "on": bool(cfg.get(enabled_key, True)),
                    "tl": f"every day {time_val}",
                    "model": "code",
                },
            }, by="you")
    sync_custom_automations(store, cfg)
    return cfg


def sync_custom_automations(store: Store, cfg: dict[str, Any]) -> None:
    days = ",".join(day for day, enabled in zip(
        ("mon", "tue", "wed", "thu", "fri", "sat", "sun"), cfg["days"]
    ) if enabled)
    existing = {
        row["id"]: row for row in store.read({"entity": "automation"})
        if row["id"].startswith(CUSTOM_AUTOMATION_PREFIX)
    }
    for edition in cfg["customEditions"]:
        ident = CUSTOM_AUTOMATION_PREFIX + edition["id"]
        data = {
            "n": edition["name"], "tk": "schedule",
            "tl": f"{days or 'every day'} {edition['time']}",
            "act": "Build a scheduled newsletter edition into Updates",
            "ap": "No external effect", "box": "Updates · Newsletter",
            "on": bool(edition["enabled"] and days), "category": "projects", "model": "code",
        }
        row = existing.pop(ident, None)
        if row is None:
            store.apply({"entity": "automation", "op": "insert",
                         "data": {"id": ident, "last": "Ready", **data}}, by="system")
        elif any(row.get(key) != value for key, value in data.items()):
            store.apply({"entity": "automation", "op": "update", "id": ident, "data": data}, by="system")
    for ident in existing:
        store.apply({"entity": "automation", "op": "delete", "id": ident}, by="system")


def _save_source_status(store: Store, checked: list[dict[str, Any]]) -> None:
    config = get_config(store)
    statuses = {(s["id"], s["url"]): s for s in checked}
    for source in config["sources"]:
        status = statuses.get((source["id"], source["url"]))
        if status is not None:
            for field in ("lastChecked", "storyCount", "status", "error"):
                if field in status:
                    source[field] = status[field]
                else:
                    source.pop(field, None)
    store.settings_set({SETTINGS_KEY: config}, by="system")


def _dedupe(items: list[dict[str, str]]) -> list[dict[str, str]]:
    seen: set[str] = set()
    out: list[dict[str, str]] = []
    for it in items:
        key = re.sub(r"\W+", "", str(it.get("headline") or "").casefold())[:64]
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(it)
    return out


async def build_edition(
    store: Store,
    *,
    config: dict[str, Any] | None = None,
    now: datetime | None = None,
    fetch_live: bool = True,
) -> dict[str, Any]:
    moment = now or datetime.now().astimezone()
    cfg = config or get_config(store)
    sections = [s for s in _normalize_sections(cfg.get("sections")) if s.get("enabled", True)]
    if not sections:
        sections = [dict(s) for s in DEFAULT_SECTIONS]
    section_ids = [s["id"] for s in sections]
    by_section: dict[str, list[dict[str, str]]] = {sid: [] for sid in section_ids}
    unreachable_by_section: dict[str, list[dict[str, str]]] = {sid: [] for sid in section_ids}

    sources = [dict(s) for s in (cfg.get("sources") or []) if isinstance(s, dict) and s.get("url")]
    reachable_count = 0
    unreachable_count = 0
    checked_at = moment.strftime("%H:%M")

    if fetch_live and sources:
        tasks = [
            fetch_rss_with_status(str(src.get("url") or ""), source_label=str(src.get("label") or "Feed"), limit=4)
            for src in sources
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for src, result in zip(sources, results):
            sec = str(src.get("section") or section_ids[0])
            if isinstance(result, Exception):
                fetched, err = [], "Quelle nicht erreichbar"
            else:
                fetched, err = result
            src["lastChecked"] = checked_at
            src["storyCount"] = len(fetched)
            if err:
                src["status"] = "error"
                src["error"] = err
                unreachable_count += 1
                unreachable_by_section.setdefault(sec, []).append({
                    "label": str(src.get("label") or src.get("url") or ""),
                    "url": str(src.get("url") or ""),
                    "error": err,
                })
            else:
                src["status"] = "ok"
                src.pop("error", None)
                reachable_count += 1
                by_section.setdefault(sec, []).extend(fetched)
        if config is None:
            _save_source_status(store, sources)

    pages: list[dict[str, Any]] = []
    for idx, sec in enumerate(sections, start=1):
        sec_id = sec["id"]
        tab = sec["name"]
        kicker = sec.get("kicker") or tab.upper()
        num = f"S. {idx}"
        items = _dedupe(by_section.get(sec_id) or [])
        sec_sources = [s for s in sources if s.get("section") == sec_id]
        unreachable = unreachable_by_section.get(sec_id) or []
        if not items:
            page: dict[str, Any] = {
                "id": sec_id,
                "num": num,
                "tab": tab,
                "kicker": kicker,
                "empty": True,
                "lead": None,
                "items": [],
                "sourceCount": len(sec_sources),
                "unreachableSources": unreachable,
            }
        else:
            lead_item = items[0]
            rest = items[1:4]
            page = {
                "id": sec_id,
                "num": num,
                "tab": tab,
                "kicker": kicker,
                "empty": False,
                "lead": {
                    "kicker": kicker,
                    "headline": lead_item["headline"],
                    "byline": f"Kuratiert aus {lead_item.get('sourceLabel', 'deinen Quellen')} · {checked_at}",
                    "paragraphs": [lead_item["text"]],
                    "takeaway": "Gespeichert in deiner Tagesausgabe — per Chat oder Vorlesen abrufbar.",
                    "sourceLabel": lead_item.get("sourceLabel") or "Quelle",
                    "url": lead_item.get("url") or "#",
                    "imageUrl": lead_item.get("imageUrl") or "",
                },
                "items": rest,
                "sourceCount": len(sec_sources),
                "unreachableSources": unreachable,
            }
        if sec_id == "depot":
            watch = list(cfg.get("watchlist") or [])
            page["watchlist"] = watch
            page["tickers"] = [{"sym": sym, "val": None, "chg": None} for sym in watch[:6]]
        pages.append(page)

    ed_num = len(list(store.settings_get().get(EDITIONS_KEY) or [])) + 1
    bullets = [
        {"headline": p["lead"]["headline"], "sourceLabel": p["lead"].get("sourceLabel", p["tab"])}
        for p in pages
        if p.get("lead")
    ][:3]
    all_empty = all(p.get("empty") for p in pages)
    edition: dict[str, Any] = {
        "id": "ed_" + moment.strftime("%Y%m%d") + "_" + uuid.uuid4().hex[:6],
        "kind": "newsletter",
        "label": "Newsletter",
        "editionNo": f"Ausgabe #{ed_num}",
        "issueNumber": ed_num,
        "date": moment.date().isoformat(),
        "dateLabel": moment.strftime("%a, %d.%m.%Y"),
        "time": checked_at,
        "title": cfg.get("title") or "Die Morgenausgabe",
        "body": (
            "Keine neuen Meldungen — Quellen waren nicht erreichbar."
            if all_empty
            else f"{reachable_count or len(sources)} Quellen in {len(pages)} Ressorts ausgewertet."
        ),
        "empty": all_empty,
        "bullets": bullets,
        "pages": pages,
        "sourceCount": len(sources),
        "sourceSummary": {
            "total": len(sources),
            "reachable": reachable_count,
            "unreachable": unreachable_count,
        },
    }
    return edition


def _recent_git_commits(repo_paths: list[Path], *, since_iso: str, limit: int = 12) -> list[dict[str, str]]:
    """Read today's git commits (read-only) from explicit local repo directories."""
    out: list[dict[str, str]] = []
    for repo in repo_paths:
        if not (repo / ".git").exists():
            continue
        try:
            proc = subprocess.run(
                [
                    "git",
                    "-C",
                    str(repo),
                    "log",
                    f"--since={since_iso}",
                    f"-n{limit}",
                    "--format=%h\t%ad\t%s",
                    "--date=format:%H:%M",
                ],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if proc.returncode != 0:
                continue
            for line in proc.stdout.splitlines():
                parts = line.split("\t", 2)
                if len(parts) == 3:
                    out.append({
                        "repo": repo.name,
                        "hash": parts[0],
                        "time": parts[1],
                        "subject": parts[2],
                    })
        except Exception:
            continue
    return out


def _safe_store_read(store: Store, entity: str) -> list[dict[str, Any]]:
    try:
        rows = store.read({"entity": entity}) or []
        return [r for r in rows if isinstance(r, dict)]
    except Exception:
        return []


async def build_evening_edition(
    store: Store,
    home: str | Path,
    *,
    config: dict[str, Any] | None = None,
    now: datetime | None = None,
    fetch_live: bool = True,
    git_repos: list[str | Path] | None = None,
    page_count: int = 6,
) -> dict[str, Any]:
    """Build a 5–6 page German evening newspaper ('Abendausgabe') summarizing what happened today."""
    from tandem_brain.open_loops import list_loops

    moment = now or datetime.now().astimezone()
    day_prefix = moment.date().isoformat()
    cfg = config or get_config(store)
    home_path = Path(home).expanduser()

    # Gather live feeds in parallel for AI, Depot, and World sections
    by_section: dict[str, list[dict[str, str]]] = {"ai": [], "depot": [], "world": []}
    if fetch_live:
        sources = [s for s in (cfg.get("sources") or []) if isinstance(s, dict) and s.get("url")]
        results = await asyncio.gather(
            *[
                fetch_rss_items(str(s.get("url") or ""), source_label=str(s.get("label") or "Feed"), limit=3)
                for s in sources
            ],
            return_exceptions=True,
        ) if sources else []
        for src, fetched in zip(sources, results):
            if not isinstance(fetched, list):
                continue
            by_section.setdefault(str(src.get("section") or "ai"), []).extend(fetched)

    # Gather today's activity from the Tandem store
    runs = _safe_store_read(store, "run")
    notifs = _safe_store_read(store, "notification")
    today_notifs = [n for n in notifs if str(n.get("created_at") or "").startswith(day_prefix)]
    cards = _safe_store_read(store, "card")
    open_cards = [c for c in cards if str(c.get("state") or c.get("status") or "").lower() in ("open", "pending", "waiting", "")]
    projects = _safe_store_read(store, "project")
    automations = _safe_store_read(store, "automation")
    events = _safe_store_read(store, "event")
    try:
        loops = list_loops(home_path, status="open")
    except Exception:
        loops = []

    repo_paths = [Path(r).expanduser() for r in (git_repos or [])]
    commits = _recent_git_commits(repo_paths, since_iso=f"{day_prefix} 00:00:00", limit=15)

    # Page 1: Tagesrückblick (Executive Evening Summary)
    done_runs = [r for r in runs if str(r.get("status") or "").lower() == "done"]
    failed_runs = [r for r in runs if str(r.get("status") or "").lower() in ("failed", "error")]
    summary_stats = (
        f"{len(commits)} Commits · {len(done_runs)} abgeschlossene Agenten-Läufe · "
        f"{len(today_notifs)} Tages-Updates · {len(loops)} offene Loops · {len(open_cards)} offene Karten"
    )
    p1_items: list[dict[str, str]] = [
        {
            "kicker": "KENNZAHLEN",
            "headline": f"{len(projects)} aktive Projekte im Blick",
            "text": ", ".join(str(p.get("name") or p.get("id")) for p in projects[:8]) or "Noch keine Projekte angelegt.",
            "sourceLabel": "Tandem Workspace",
            "url": "#",
        },
        {
            "kicker": "AGENTEN",
            "headline": f"{len(done_runs)} Läufe erledigt, {len(failed_runs)} Fehler",
            "text": "Übersicht über alle abgeschlossenen Aufgaben und Rückmeldungen auf Seite 3.",
            "sourceLabel": "Tandem Run Log",
            "url": "#",
        },
        {
            "kicker": "AUTOMATIONEN",
            "headline": f"{sum(1 for a in automations if a.get('on'))} von {len(automations)} Automationen aktiv",
            "text": ", ".join(str(a.get("n") or a.get("id")) for a in automations[:4]) or "Keine Automationen.",
            "sourceLabel": "Scheduler",
            "url": "#",
        },
    ]
    pages: list[dict[str, Any]] = [
        {
            "id": "recap",
            "num": "S. 1",
            "tab": "Tagesrückblick",
            "kicker": "ABENDAUSGABE · WAS HEUTE PASSIERT IST",
            "lead": {
                "kicker": "TITELSTORY · TAGESBILANZ",
                "headline": f"Dein Tag am {moment.strftime('%d.%m.%Y')}: Releases, Agenten & Fokus",
                "byline": f"Abendausgabe · Stand {moment.strftime('%H:%M')} · {summary_stats}",
                "paragraphs": [
                    (
                        f"Heute wurden {len(commits)} Git-Commits verzeichnet, {len(today_notifs)} neue System- und "
                        f"Agenten-Updates protokolliert sowie {len(done_runs)} Agenten-Läufe im Workspace abgeschlossen."
                    ),
                    (
                        f"Für morgen stehen {len(loops)} offene Loops und {len(open_cards)} offene "
                        "Approval-Karten bereit. Alle Details sind auf den folgenden Seiten nach Ressort sortiert."
                    ),
                ],
                "takeaway": (
                    "Empfehlung für den Feierabend: 2 Minuten für offene Karten auf Seite 4, dann "
                    "morgen mit dem wichtigsten Projektblock starten."
                ),
                "sourceLabel": "Tandem Daily Engine",
                "url": "#",
            },
            "tickers": [
                {"sym": "COMMITS", "val": str(len(commits)), "chg": "heute", "up": len(commits) > 0},
                {"sym": "RUNS DONE", "val": str(len(done_runs)), "chg": f"{len(failed_runs)} Fehler", "up": len(failed_runs) == 0},
                {"sym": "UPDATES", "val": str(len(today_notifs)), "chg": "heute", "up": True},
                {"sym": "OPEN LOOPS", "val": str(len(loops)), "chg": "offen", "up": len(loops) == 0},
            ],
            "items": p1_items,
        }
    ]

    # Page 2: Projekte & Code
    commit_items = [
        {
            "kicker": f"{c['repo']} · {c['time']}",
            "headline": c["subject"],
            "text": f"Commit {c['hash']} im Repository {c['repo']}.",
            "sourceLabel": f"git:{c['repo']}@{c['hash']}",
            "url": "#",
        }
        for c in commits[:6]
    ]
    if not commit_items:
        commit_items = [
            {
                "kicker": "PROJEKTSTATUS",
                "headline": str(p.get("name") or p.get("id")),
                "text": "Aktives Tandem-Projekt im Second Brain.",
                "sourceLabel": "Projekte",
                "url": "#",
            }
            for p in projects[:4]
        ]
    pages.append({
        "id": "projects",
        "num": "S. 2",
        "tab": "Projekte & Code",
        "kicker": "ENTWICKLUNG · REPOSITORIES & WORKSPACE",
        "lead": {
            "kicker": "BUILD & CODE",
            "headline": (
                f"{len(commits)} Commits heute — Schwerpunkt auf Sicherheit, Release & Architektur"
                if commits
                else "Ruhiger Code-Tag — Projektübersicht & nächste Schritte"
            ),
            "byline": f"Quelle: lokale Repositories & Tandem-Projekte · {moment.strftime('%H:%M')}",
            "paragraphs": [
                (
                    f"Jüngster Commit: „{commits[0]['subject']}“ ({commits[0]['repo']}, {commits[0]['time']})."
                    if commits
                    else "Es wurden heute keine Commits in den übergebenen Repositories gefunden."
                ),
            ],
            "takeaway": "Alle Änderungen sind lokal geprüft und im Workspace nachvollziehbar.",
            "sourceLabel": "Git & Second Brain",
            "url": "#",
        },
        "items": commit_items[:4],
    })

    # Page 3: Agenten & Läufe
    recent_runs = list(reversed(runs[-8:]))
    agent_items = [
        {
            "kicker": f"{r.get('agent') or 'agent'} · {str(r.get('status') or '').upper()}",
            "headline": str(r.get("name") or "Unbenannter Lauf")[:90],
            "text": _strip_html(str(r.get("note") or "Kein Abschlusskommentar hinterlegt."))[:200],
            "sourceLabel": str(r.get("sandbox") or "workspace scoped"),
            "url": "#",
        }
        for r in recent_runs[:6]
    ] or [
        {
            "kicker": "STATUS",
            "headline": "Keine Agenten-Läufe protokolliert",
            "text": "Starte einen Lauf über Chat, Codex oder Harness, damit er hier erscheint.",
            "sourceLabel": "Tandem Harness",
            "url": "#",
        }
    ]
    pages.append({
        "id": "agents",
        "num": "S. 3",
        "tab": "Agenten & Läufe",
        "kicker": "AUTOMATISIERUNG · HARNESS & UPDATES",
        "lead": {
            "kicker": "AGENTEN-PROTOKOLL",
            "headline": f"{len(done_runs)} von {len(runs)} Läufen erfolgreich abgeschlossen",
            "byline": f"Stand {moment.strftime('%H:%M')} · {len(today_notifs)} Tages-Updates",
            "paragraphs": [
                (
                    f"Zuletzt aktiv: „{recent_runs[0].get('name', '')}“ ({recent_runs[0].get('agent', 'main')})."
                    if recent_runs
                    else "Heute wurden noch keine Agenten-Läufe gestartet."
                ),
            ],
            "takeaway": "Wiederkehrende Aufgaben lassen sich über Automationen planen und morgens/abends nachholen.",
            "sourceLabel": "Tandem Run Log",
            "url": "#",
        },
        "items": agent_items[:4],
    })

    # Page 4: Offene Loops & Aufgaben
    loop_items = [
        {
            "kicker": f"LOOP · {lp.get('project') or 'Allgemein'}",
            "headline": str(lp.get("title") or lp.get("text") or "Offener Punkt")[:90],
            "text": f"Wartet auf: {lp.get('waiting_on') or lp.get('waitingOn') or '—'} · Fällig: {lp.get('due_date') or lp.get('dueDate') or 'offen'}",
            "sourceLabel": "Open Loops",
            "url": "#",
        }
        for lp in loops[:4]
    ]
    for c in open_cards[: max(0, 4 - len(loop_items))]:
        loop_items.append({
            "kicker": f"KARTE · {str(c.get('kind') or 'approval').upper()}",
            "headline": str(c.get("title") or c.get("subj") or "Offene Freigabe")[:90],
            "text": _strip_html(str(c.get("body") or c.get("summary") or "Wartet in Prepared for you."))[:160],
            "sourceLabel": "Prepared for you",
            "url": "#",
        })
    if not loop_items:
        loop_items.append({
            "kicker": "INBOX ZERO",
            "headline": "Keine offenen Loops oder dringenden Freigaben",
            "text": "Du startest morgen sauber ohne Rückstände.",
            "sourceLabel": "Tandem Tasks",
            "url": "#",
        })
    pages.append({
        "id": "loops",
        "num": "S. 4",
        "tab": "Loops & Karten",
        "kicker": "FOLLOW-UPS · OFFENE PUNKTE & FREIGABEN",
        "lead": {
            "kicker": "HANDLUNGSBEDARF",
            "headline": f"{len(loops)} offene Loops & {len(open_cards)} offene Karten",
            "byline": f"Vorbereitung für morgen · {moment.strftime('%H:%M')}",
            "paragraphs": [
                "Hier bündelt die Abendausgabe alle Punkte, die auf deine Rückmeldung oder eine externe Antwort warten.",
            ],
            "takeaway": "Prüfe offene Freigaben kurz in „Prepared for you“ und schließe erledigte Loops direkt per Chat.",
            "sourceLabel": "Open Loops & Cards",
            "url": "#",
        },
        "items": loop_items[:4],
    })

    # Page 5: AI & Tech (live RSS only — never fabricate headlines)
    ai_items = _dedupe(by_section.get("ai") or [])
    if ai_items:
        ai_lead = ai_items[0]
        pages.append({
            "id": "ai",
            "num": "S. 5",
            "tab": "KI & Agenten",
            "kicker": "BRANCHENBLICK · KI & AGENTEN",
            "empty": False,
            "lead": {
                "kicker": "KI & AGENTEN",
                "headline": ai_lead["headline"],
                "byline": f"Kuratiert aus {ai_lead.get('sourceLabel', 'deinen Quellen')} · {moment.strftime('%H:%M')}",
                "paragraphs": [ai_lead["text"]],
                "takeaway": "Spannende Impulse für Tandem-Workflows, Context Engineering & Automatisierung.",
                "sourceLabel": ai_lead.get("sourceLabel") or "Quelle",
                "url": ai_lead.get("url") or "#",
                "imageUrl": ai_lead.get("imageUrl") or "",
            },
            "items": ai_items[1:4],
        })
    else:
        pages.append({
            "id": "ai",
            "num": "S. 5",
            "tab": "KI & Agenten",
            "kicker": "BRANCHENBLICK · KI & AGENTEN",
            "empty": True,
            "lead": None,
            "items": [],
        })

    # Page 6: Märkte, Welt & Ausblick (optional for 5 vs 6 pages)
    if page_count >= 6:
        depot_items = _dedupe(by_section.get("depot") or [])
        world_items = _dedupe(by_section.get("world") or [])
        next_ev = events[0] if events else None
        outlook_items = [*depot_items[:2], *world_items[1:3]]
        if next_ev:
            outlook_items.insert(0, {
                "kicker": f"MORGEN · {next_ev.get('start') or 'Termin'}",
                "headline": str(next_ev.get("title") or "Nächster Kalendereintrag"),
                "text": "Pre-Meeting-Dossier kann vorab mit einem Klick erzeugt werden.",
                "sourceLabel": "Kalender",
                "url": "#",
            })
        watch = list(cfg.get("watchlist") or [])
        if world_items or outlook_items:
            lead_w = world_items[0] if world_items else outlook_items[0]
            pages.append({
                "id": "outlook",
                "num": "S. 6",
                "tab": "Welt & Ausblick",
                "kicker": "BÖRSE, WELT & MORGEN",
                "empty": False,
                "lead": {
                    "kicker": "ABEND-AUSBLICK",
                    "headline": lead_w["headline"],
                    "byline": f"Kuratiert aus {lead_w.get('sourceLabel', 'deinen Quellen')} · {moment.strftime('%H:%M')}",
                    "paragraphs": [lead_w["text"]],
                    "takeaway": "Alle Watchlist-Werte und Meldungen für den schnellen Blick am Abend.",
                    "sourceLabel": lead_w.get("sourceLabel") or "Quelle",
                    "url": lead_w.get("url") or "#",
                    "imageUrl": lead_w.get("imageUrl") or "",
                },
                "watchlist": watch,
                "tickers": [{"sym": sym, "val": None, "chg": None} for sym in watch[:6]],
                "items": outlook_items[1:4] if not world_items else outlook_items[:4],
            })
        else:
            pages.append({
                "id": "outlook",
                "num": "S. 6",
                "tab": "Welt & Ausblick",
                "kicker": "BÖRSE, WELT & MORGEN",
                "empty": True,
                "lead": None,
                "watchlist": watch,
                "tickers": [{"sym": sym, "val": None, "chg": None} for sym in watch[:6]],
                "items": [],
            })

    ed_num = len(list(store.settings_get().get(EDITIONS_KEY) or [])) + 1
    bullets = [
        {"headline": p["lead"]["headline"], "sourceLabel": p["lead"].get("sourceLabel", p["tab"])}
        for p in pages
        if p.get("lead")
    ][:3]
    return {
        "id": "ed_eve_" + moment.strftime("%Y%m%d") + "_" + uuid.uuid4().hex[:6],
        "kind": "newsletter",
        "editionType": "evening",
        "label": "Abendausgabe",
        "editionNo": f"Abendausgabe #{ed_num}",
        "date": day_prefix,
        "dateLabel": moment.strftime("%a, %d.%m.%Y"),
        "time": moment.strftime("%H:%M"),
        "title": f"Tandem Abendausgabe · {moment.strftime('%d.%m.%Y')} (#{ed_num})",
        "body": f"{len(pages)} Seiten · {len(commits)} Commits · {len(done_runs)} Runs · {len(today_notifs)} Updates · {len(loops)} offene Loops.",
        "bullets": bullets,
        "pages": pages,
        "sourceCount": len(cfg.get("sources") or []) + len(repo_paths),
    }


def build_pre_meeting_dossier(
    store: Store,
    *,
    event: dict[str, Any],
    now: datetime | None = None,
) -> dict[str, Any]:
    moment = now or datetime.now().astimezone()
    title = str(event.get("title") or "Meeting")
    threads = [t for t in (store.read({"entity": "thread"}) or []) if isinstance(t, dict)][:3]
    bullets = [
        {"headline": str(t.get("subj") or t.get("from") or "Relevante Mail"), "sourceLabel": "Unified Inbox"}
        for t in threads[:2]
    ]
    bullets.append({"headline": f"Termin: {title}", "sourceLabel": "Kalender"})
    while len(bullets) < 3:
        bullets.append({"headline": "Offene Punkte & Projektstatus prüfen", "sourceLabel": "Projektordner"})
    return {
        "id": "dos_" + moment.strftime("%Y%m%d") + "_" + uuid.uuid4().hex[:6],
        "kind": "dossier",
        "label": "Pre-Meeting-Dossier",
        "editionNo": f"PRE-MEETING DOSSIER · {event.get('start') or moment.strftime('%H:%M')}",
        "date": moment.date().isoformat(),
        "dateLabel": title,
        "time": moment.strftime("%H:%M"),
        "title": f"Pre-Meeting-Dossier · {title}",
        "body": "Automatische Vorbereitung aus Kalender, letzten Mails & Projektordner.",
        "bullets": bullets[:3],
        "pages": [{
            "id": "dossier",
            "num": "S. 1",
            "tab": "Vorbereitung",
            "kicker": "MEETING-VORBEREITUNG",
            "lead": {
                "kicker": "PRE-MEETING DOSSIER",
                "headline": title,
                "byline": f"Automatisch vorbereitet aus Kalender, Mails & Projektordner · {moment.strftime('%H:%M')}",
                "paragraphs": [
                    f"Wichtige Punkte und verknüpfte E-Mails für „{title}“. Öffne einzelne Quellen oder speichere das Dossier direkt im passenden Projektordner.",
                ],
                "takeaway": "Empfehlung: Offene Rückfragen aus dem Postfach und den aktuellen Projektstand kurz durchgehen.",
                "sourceLabel": "Kalender & Unified Inbox",
                "url": "#",
            },
            "items": [
                {"kicker": "MAIL-KONTEXT", "headline": b["headline"], "text": "Verknüpfter Kontext aus deinem Workspace.", "sourceLabel": b["sourceLabel"], "url": "#"}
                for b in bullets[:3]
            ],
        }],
        "sourceCount": len(bullets),
    }


def save_edition_to_project(store: Store, home: str | Path, edition: dict[str, Any], project: str) -> dict[str, Any]:
    proj = str(project or "").strip()
    if not proj or "/" in proj or "\\" in proj or proj in (".", ".."):
        raise CommandError("bad_args", "Choose a valid project folder name")
    sb = store.settings_get().get("secondBrain")
    base = None
    if isinstance(sb, dict) and sb.get("projects"):
        base = Path(str(sb["projects"])).expanduser()
    elif isinstance(sb, dict) and sb.get("root"):
        base = Path(str(sb["root"])).expanduser()
    else:
        base = Path(home).expanduser() / "Projekte"
    project_dir = (base / proj).resolve()
    if not project_dir.is_relative_to(base.resolve()):
        raise CommandError("scope_denied", "Project folder outside root")
    ctx_dir = pick(project_dir, CONTEXT)
    ctx_dir.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-z0-9-]+", "-", str(edition.get("title") or "edition").casefold()).strip("-")[:50] or "edition"
    target = ctx_dir / f"{edition.get('date') or datetime.now().date().isoformat()}-{slug}.md"

    lines = [f"# {edition.get('title')}", "", f"*{edition.get('dateLabel')} · {edition.get('editionNo')}*", ""]
    for page in edition.get("pages") or []:
        lines.append(f"## {page.get('num', '')} {page.get('tab', '')}".strip())
        lead = page.get("lead") or {}
        if lead.get("headline"):
            lines.append(f"### {lead['headline']}")
            for p in lead.get("paragraphs") or []:
                lines.append(p)
            if lead.get("url") and lead.get("url") != "#":
                lines.append(f"Quelle: {lead['url']}")
            lines.append("")
        for it in page.get("items") or []:
            lines.append(f"- **{it.get('headline')}** — {it.get('text', '')} ({it.get('sourceLabel', '')})")
        lines.append("")
    target.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
    return {"ok": True, "path": str(target), "project": proj}


def build_podcast_script(store: Store, *, section: str | None = None, edition_id: str | None = None) -> dict[str, Any]:
    """Pure voice/agent tool `news.podcast`: turns today's newspaper edition into a spoken German podcast script."""
    editions = [e for e in (store.settings_get().get(EDITIONS_KEY) or []) if isinstance(e, dict)]
    if not editions:
        return {
            "ok": False,
            "message": "Heute liegt noch keine Zeitungsausgabe vor. Sag Bescheid, dann erstelle ich sofort eine.",
            "script": "Heute liegt noch keine Zeitungsausgabe vor.",
        }
    if edition_id:
        ed = next((e for e in editions if e.get("id") == edition_id), None)
    else:
        ed = next((e for e in editions if e.get("kind", "newsletter") == "newsletter"), None)
    if ed is None:
        ed = editions[0]
    pages = ed.get("pages") or []
    if section:
        low = section.strip().casefold()
        matched = [p for p in pages if low in str(p.get("id") or "").casefold() or low in str(p.get("tab") or "").casefold()]
        if matched:
            pages = matched
    active_pages = [p for p in pages if p.get("lead")]
    if not active_pages:
        return {
            "ok": False,
            "editionId": ed.get("id"),
            "title": ed.get("title"),
            "sections": [],
            "message": "In dieser Ausgabe gab es keine erreichbaren Meldungen zum Vorlesen.",
            "script": "In dieser Ausgabe gab es leider keine erreichbaren Meldungen zum Vorlesen.",
        }
    parts = [f"Hier ist dein Tandem News-Podcast für {ed.get('dateLabel') or 'heute'}."]
    for p in active_pages:
        lead = p.get("lead") or {}
        parts.append(f"Ressort {p.get('tab')}: {lead.get('headline', '')}.")
        for para in (lead.get("paragraphs") or [])[:1]:
            parts.append(para)
        for it in (p.get("items") or [])[:2]:
            parts.append(f"Außerdem: {it.get('headline', '')}.")
    parts.append("Das waren die wichtigsten Meldungen für heute. Willst du zu einem Thema tiefer einsteigen?")
    return {
        "ok": True,
        "editionId": ed.get("id"),
        "title": ed.get("title"),
        "sections": [p.get("tab") for p in active_pages],
        "script": " ".join(x for x in parts if x.strip()),
    }


class NewsletterService:
    def __init__(self, home: str | Path, store: Store, updates: Any = None, *, clock: Callable[[], datetime] | None = None):
        self.home = Path(home)
        self.store = store
        self.updates = updates
        self.clock = clock or (lambda: datetime.now().astimezone())

    def commands(self) -> dict[str, Any]:
        return {
            "newsletter.get": lambda _args: {"config": get_config(self.store), "editions": list(self.store.settings_get().get(EDITIONS_KEY) or [])},
            "newsletter.configure": lambda args: save_config(self.store, args or {}),
            "newsletter.check_source": self.check_source,
            "newsletter.run_now": self.run_now,
            "newsletter.save_context": self.save_context,
            "newsletter.dossier_now": self.dossier_now,
            "news.podcast": lambda args: build_podcast_script(self.store, section=(args or {}).get("section"), edition_id=(args or {}).get("editionId")),
        }

    async def check_source(self, args: dict[str, Any] | None = None) -> dict[str, Any]:
        opts = args or {}
        src_id = str(opts.get("id") or "").strip()
        url = str(opts.get("url") or "").strip()
        cfg = get_config(self.store)
        target = next((s for s in cfg["sources"] if (src_id and s.get("id") == src_id) or (url and s.get("url") == url)), None)
        check_url = target["url"] if target else url
        label = (target.get("label") if target else None) or urlparse(check_url).netloc or "Feed"
        if not check_url:
            raise CommandError("bad_args", "Source id or url required")
        items, err = await fetch_rss_with_status(check_url, source_label=str(label), limit=4)
        checked_at = self.clock().strftime("%H:%M")
        status_info = {
            "lastChecked": checked_at,
            "storyCount": len(items),
            "status": "error" if err else "ok",
        }
        if err:
            status_info["error"] = err
        if target is not None:
            target.update(status_info)
            if not err:
                target.pop("error", None)
            _save_source_status(self.store, [target])
        return {"ok": err is None, "error": err, "source": target or {**status_info, "url": check_url}, "config": cfg}

    def _store_edition(self, edition: dict[str, Any]) -> None:
        existing = [e for e in (self.store.settings_get().get(EDITIONS_KEY) or []) if isinstance(e, dict) and e.get("id") != edition["id"]]
        self.store.settings_set({EDITIONS_KEY: [edition, *existing][:20]}, by="system")
        if self.updates is not None:
            area = "newsletter" if edition.get("kind") == "newsletter" else "system"
            self.updates.post(
                f"ed-{edition['id']}",
                edition.get("kind") or "newsletter",
                area,
                edition["title"],
                edition["body"],
                bullets=edition.get("bullets"),
                edition=edition,
                go="updates",
                read=False,
            )

    async def run_custom(self, automation_id: str) -> str:
        custom_id = automation_id.removeprefix(CUSTOM_AUTOMATION_PREFIX)
        cfg = get_config(self.store)
        custom = next((item for item in cfg["customEditions"] if item["id"] == custom_id), None)
        if not custom or not custom["enabled"]:
            return "Scheduled edition is disabled or removed"
        moment = self.clock()
        ident = f"ed_custom_{custom_id}_{moment:%Y%m%d}"
        if any(isinstance(item, dict) and item.get("id") == ident
               for item in self.store.settings_get().get(EDITIONS_KEY, [])):
            return f"Already published {custom['name']} to Updates"
        edition = await build_edition(self.store, now=moment)
        current = next((item for item in get_config(self.store)["customEditions"] if item["id"] == custom_id), None)
        row = self.store.read({"entity": "automation", "id": automation_id})
        if current != custom or not row or not row[0]["on"]:
            return "Scheduled edition changed during collection"
        self._store_edition({**edition, "id": ident, "title": custom["name"]})
        return f"Published {custom['name']} to Updates"

    async def run_now(self, args: dict[str, Any] | None = None) -> dict[str, Any]:
        opts = args or {}
        fetch_live = bool(opts.get("fetchLive", True))
        edition_type = str(opts.get("editionType") or "morning").strip().lower()
        if edition_type == "evening":
            git_repos = opts.get("gitRepos") if isinstance(opts.get("gitRepos"), list) else None
            page_count = int(opts.get("pageCount") or 6)
            edition = await build_evening_edition(
                self.store,
                self.home,
                now=self.clock(),
                fetch_live=fetch_live,
                git_repos=git_repos,
                page_count=max(5, min(6, page_count)),
            )
        else:
            edition = await build_edition(self.store, now=self.clock(), fetch_live=fetch_live)
        self._store_edition(edition)
        return edition

    def dossier_now(self, args: dict[str, Any] | None = None) -> dict[str, Any]:
        event = (args or {}).get("event")
        if not isinstance(event, dict):
            events = [e for e in (self.store.read({"entity": "event"}) or []) if isinstance(e, dict)]
            event = events[0] if events else {"title": "Nächster Termin", "start": "14:00"}
        dossier = build_pre_meeting_dossier(self.store, event=event, now=self.clock())
        self._store_edition(dossier)
        return dossier

    def save_context(self, args: dict[str, Any]) -> dict[str, Any]:
        edition_id = str((args or {}).get("editionId") or "").strip()
        project = str((args or {}).get("project") or "").strip()
        editions = [e for e in (self.store.settings_get().get(EDITIONS_KEY) or []) if isinstance(e, dict)]
        ed = next((e for e in editions if e.get("id") == edition_id), None)
        if ed is None:
            raise CommandError("not_found", f"No edition {edition_id}")
        return save_edition_to_project(self.store, self.home, ed, project)
