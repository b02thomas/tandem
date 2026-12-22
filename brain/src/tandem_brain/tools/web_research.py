"""M40 · T40.2: BYOK Deep Research Stack (Tavily / Exa / Firecrawl) & Dossier writer."""

from __future__ import annotations

from datetime import datetime
import os
from pathlib import Path
import re
from typing import Any

import httpx


def active_research_provider(env: dict[str, str] | None = None) -> str:
    src = env if env is not None else os.environ
    if src.get("TAVILY_API_KEY"):
        return "tavily"
    if src.get("EXA_API_KEY"):
        return "exa"
    if src.get("FIRECRAWL_API_KEY"):
        return "firecrawl"
    return "local"


async def search_deep(query: str, *, max_results: int = 5) -> dict[str, Any]:
    """Run deep web search via the first configured BYOK provider (Tavily / Exa / Firecrawl)."""
    q = str(query or "").strip()
    if not q:
        return {"ok": False, "error": "query is required", "results": []}
    provider = active_research_provider()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            if provider == "tavily":
                r = await client.post("https://api.tavily.com/search", json={
                    "api_key": os.environ["TAVILY_API_KEY"],
                    "query": q,
                    "max_results": max_results,
                })
                r.raise_for_status()
                items = [{"title": x.get("title", ""), "url": x.get("url", ""), "snippet": x.get("content", "")[:320]}
                         for x in (r.json().get("results") or [])]
                return {"ok": True, "provider": "tavily", "results": items}
            if provider == "exa":
                r = await client.post("https://api.exa.ai/search",
                                      headers={"x-api-key": os.environ["EXA_API_KEY"]},
                                      json={"query": q, "numResults": max_results})
                r.raise_for_status()
                items = [{"title": x.get("title", ""), "url": x.get("url", ""), "snippet": x.get("text", "")[:320]}
                         for x in (r.json().get("results") or [])]
                return {"ok": True, "provider": "exa", "results": items}
            if provider == "firecrawl":
                r = await client.post("https://api.firecrawl.dev/v1/search",
                                      headers={"Authorization": f"Bearer {os.environ['FIRECRAWL_API_KEY']}"},
                                      json={"query": q, "limit": max_results})
                r.raise_for_status()
                items = [{"title": x.get("title", ""), "url": x.get("url", ""), "snippet": x.get("description", "")[:320]}
                         for x in (r.json().get("data") or [])]
                return {"ok": True, "provider": "firecrawl", "results": items}
    except Exception as exc:
        return {"ok": False, "provider": provider, "error": str(exc), "results": []}
    return {
        "ok": True,
        "provider": "local",
        "results": [],
        "note": "No BYOK research key configured (set TAVILY_API_KEY, EXA_API_KEY or FIRECRAWL_API_KEY).",
    }


def write_research_dossier(
    project_dir: str | Path,
    title: str,
    summary: str,
    sources: list[dict[str, str]],
) -> dict[str, Any]:
    """Write a cited Markdown research dossier into `<project>/research/`."""
    pdir = Path(project_dir).expanduser().resolve() / "research"
    pdir.mkdir(parents=True, exist_ok=True)
    today = datetime.now().date().isoformat()
    slug = re.sub(r"[^a-z0-9-]+", "-", str(title or "research").casefold()).strip("-")[:50] or "research"
    target = pdir / f"{today}-{slug}.md"
    lines = [
        f"# {title}",
        "",
        f"*Research dossier · {today}*",
        "",
        "## Summary",
        summary.strip(),
        "",
        "## Sources",
        *[f"- [{s.get('title') or s.get('url')}]({s.get('url', '#')}) — {s.get('snippet', '').strip()}" for s in sources],
        "",
    ]
    target.write_text("\n".join(lines), encoding="utf-8")
    return {"ok": True, "path": str(target), "sourceCount": len(sources)}
