"""M39 · T39.1: Procedural Skill Learning from operator corrections.

Records user edits to prepared cards/drafts; once a similar correction repeats, proposes a concise
rule diff for `Skills/<name>/SKILL.md` or `AGENTS.md` via an Approval-Card (never mutates rules silently).
"""

from __future__ import annotations

from datetime import datetime
import hashlib
import re
from typing import Any
import uuid

from tandem_brain.store import Store

CORRECTIONS_KEY = "learning.corrections"
PROPOSALS_KEY = "learning.proposals"


def _extract_rule_hint(before: str, after: str) -> str:
    b = re.sub(r"\s+", " ", str(before or "")).strip()
    a = re.sub(r"\s+", " ", str(after or "")).strip()
    if not a or b == a:
        return ""
    if "Sie" in b and "Du" in a or ("Sehr geehrte" in b and "Hallo" in a):
        return "Immer locker per „Du“ und „Hallo“ formulieren statt formell per „Sie“."
    if len(a) < len(b) * 0.65:
        return "Antworten deutlich kürzer und direkter formulieren."
    if "Besten Grüßen" in b and "Viele Grüße" in a:
        return "Als Grußformel „Viele Grüße“ verwenden."
    return f"Bevorzuge Stil/Formulierung wie: „{a[:120]}“."


def _signature(card_kind: str, rule_hint: str) -> str:
    return hashlib.sha256(f"{card_kind}|{rule_hint}".casefold().encode("utf-8")).hexdigest()[:12]


def record_correction(
    store: Store,
    *,
    card_kind: str,
    before_text: str,
    after_text: str,
    target_skill: str = "inbox-reply",
    cards: Any = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Record a correction; when the same pattern occurs >=2 times, create a rule-diff proposal."""
    moment = now or datetime.now().astimezone()
    hint = _extract_rule_hint(before_text, after_text)
    if not hint:
        return {"recorded": False, "reason": "no_meaningful_diff"}
    sig = _signature(card_kind, hint)
    history = list(store.settings_get().get(CORRECTIONS_KEY) or [])
    history.append({
        "id": "corr_" + uuid.uuid4().hex[:8],
        "sig": sig,
        "cardKind": card_kind,
        "targetSkill": target_skill,
        "rule": hint,
        "at": moment.isoformat(timespec="seconds"),
    })
    store.settings_set({CORRECTIONS_KEY: history[-100:]}, by="system")

    matches = [c for c in history if c.get("sig") == sig]
    if len(matches) < 2:
        return {"recorded": True, "count": len(matches), "proposed": False}

    proposals = list(store.settings_get().get(PROPOSALS_KEY) or [])
    if any(p.get("sig") == sig for p in proposals):
        return {"recorded": True, "count": len(matches), "proposed": False, "alreadyProposed": True}

    proposal = {
        "id": "lprop_" + uuid.uuid4().hex[:8],
        "sig": sig,
        "target": f"Skills/{target_skill}/SKILL.md",
        "rule": hint,
        "diff": f"+ - {hint}",
        "status": "pending",
        "createdAt": moment.isoformat(timespec="seconds"),
    }
    proposals.append(proposal)
    store.settings_set({PROPOSALS_KEY: proposals}, by="system")

    if cards is not None and hasattr(cards, "prepare"):
        try:
            cards.prepare({
                "id": f"learn-{sig}",
                "kind": "skill_rule",
                "app": "tandem",
                "title": f"Neue Regel für {target_skill} übernehmen?",
                "why": f"Du hast diesen Stil {len(matches)}× ähnlich korrigiert.",
                "cta": "Regel speichern",
                "fields": {"target": proposal["target"], "diff": proposal["diff"], "rule": hint},
            })
        except Exception:
            pass
    return {"recorded": True, "count": len(matches), "proposed": True, "proposal": proposal}
