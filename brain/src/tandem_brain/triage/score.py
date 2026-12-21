"""Deterministic rule + BM25 triage scoring (no LLM calls; thresholds 70 / 40 / 0)."""

from __future__ import annotations

import math
from pathlib import Path
import re
from typing import Any

from tandem_brain.folders import CONTEXT, pick

TOKEN_RE = re.compile(r"[a-z0-9äöüß]+", re.IGNORECASE)


def _tokens(text: str) -> list[str]:
    return TOKEN_RE.findall(str(text or "").lower())


def bm25_match_projects(query_text: str, project_docs: dict[str, str], *, k1: float = 1.5, b: float = 0.75) -> list[tuple[str, float]]:
    """Rank project slugs against message text via pure-Python Okapi BM25."""
    q_terms = set(_tokens(query_text))
    if not q_terms or not project_docs:
        return []
    docs = {slug: _tokens(body) for slug, body in project_docs.items()}
    n = len(docs)
    avgdl = sum(len(toks) for toks in docs.values()) / max(1, n)
    df = {term: sum(1 for toks in docs.values() if term in toks) for term in q_terms}

    scores: list[tuple[str, float]] = []
    for slug, toks in docs.items():
        dl = len(toks)
        if dl == 0:
            continue
        tf_map: dict[str, int] = {}
        for tok in toks:
            if tok in q_terms:
                tf_map[tok] = tf_map.get(tok, 0) + 1
        score = 0.0
        for term, tf in tf_map.items():
            idf = math.log(1.0 + (n - df[term] + 0.5) / (df[term] + 0.5))
            score += idf * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * dl / max(1.0, avgdl))))
        if score > 0:
            scores.append((slug, round(score, 4)))
    scores.sort(key=lambda item: (-item[1], item[0]))
    return scores


def load_project_contexts(projects_root: str | Path) -> dict[str, str]:
    root = Path(projects_root).expanduser()
    if not root.is_dir():
        return {}
    out: dict[str, str] = {}
    for proj in sorted(root.iterdir()):
        if not proj.is_dir() or proj.name.startswith("."):
            continue
        ctx = pick(proj, CONTEXT)
        chunks = [proj.name]
        if ctx.is_dir():
            for md in sorted(ctx.glob("*.md"))[:10]:
                try:
                    chunks.append(md.read_text(encoding="utf-8", errors="ignore")[:4000])
                except OSError:
                    pass
        out[proj.name] = "\n".join(chunks)
    return out


def score_message(
    message: dict[str, Any],
    *,
    rules: list[dict[str, Any]] | None = None,
    project_docs: dict[str, str] | None = None,
    thresholds: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Deterministically score a message into Priority (>=70), Needs reply (>=40), FYI (>=0), or Noise (<0)."""
    th = {"priority": 70, "reply": 40, "fyi": 0, **(thresholds or {})}
    sender = str(message.get("from") or "").lower()
    subj = str(message.get("subj") or message.get("subject") or "")
    body = str(message.get("body") or message.get("snip") or "")
    full = f"{sender}\n{subj}\n{body}"
    low = full.lower()

    score = 0
    reasons: list[str] = []
    matched_routes: list[str] = []

    for rule in rules or ():
        kw = str(rule.get("kw") or "").strip().lower()
        if not kw:
            continue
        where = str(rule.get("where") or "any").lower()
        hay = sender if where == "from" else subj.lower() if where == "subject" else low
        if kw in hay:
            w = int(rule.get("w") or 0)
            score += w
            reasons.append(f"Rule '{rule.get('kw')}' ({w:+d})")
            if rule.get("route"):
                matched_routes.append(str(rule["route"]))

    # Strip URLs before checking for direct questions so tracking links (?utm_source=...) don't count as questions!
    clean_body = re.sub(r"https?://\S+", " ", body)
    if "?" in subj or "?" in clean_body:
        score += 15
        reasons.append("Contains direct question (+15)")
    if any(w in low for w in ("dringend", "urgent", "frist", "deadline", "fällig")):
        score += 25
        reasons.append("Time-sensitive deadline keyword (+25)")
    if any(w in low for w in ("unsubscribe", "abmelden", "abbestellen", "newsletter", "list-unsubscribe")):
        score -= 40
        reasons.append("Bulk/newsletter indicator (-40)")

    bm25_hits = bm25_match_projects(f"{subj} {body}", project_docs or {})
    best_project = bm25_hits[0][0] if bm25_hits else None
    if bm25_hits:
        boost = min(30, int(round(bm25_hits[0][1] * 12)))
        if boost > 0:
            score += boost
            reasons.append(f"Matches project '{best_project}' (+{boost})")

    if score >= th["priority"]:
        bucket = "Priority"
    elif score >= th["reply"]:
        bucket = "Needs reply"
    elif score >= th["fyi"]:
        bucket = "FYI"
    else:
        bucket = "Noise"

    return {
        "score": score,
        "bucket": bucket,
        "reasons": reasons,
        "project": best_project,
        "ruleRoutes": matched_routes,
    }
