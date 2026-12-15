"""Deterministic finance calculators: monthly totals, upcoming renewals, and tax-deductible summary."""

from __future__ import annotations

from typing import Any


def finance_summary(
    invoices: list[dict[str, Any]],
    subscriptions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    total = round(sum(float(inv.get("amt") or inv.get("amount") or 0.0) for inv in invoices), 2)
    tax_deductible = round(
        sum(float(inv.get("amt") or inv.get("amount") or 0.0) for inv in invoices if inv.get("tax") or inv.get("tax_deductible")),
        2,
    )
    unpaid = [inv for inv in invoices if str(inv.get("status") or "").lower() not in {"paid", "filed", "done"}]
    unpaid_total = round(sum(float(inv.get("amt") or inv.get("amount") or 0.0) for inv in unpaid), 2)

    by_category: dict[str, float] = {}
    for inv in invoices:
        cat = str(inv.get("cat") or inv.get("category") or "other")
        by_category[cat] = round(by_category.get(cat, 0.0) + float(inv.get("amt") or inv.get("amount") or 0.0), 2)

    monthly_subs = round(sum(float(s.get("amt") or s.get("monthly") or 0.0) for s in (subscriptions or ())), 2)
    return {
        "invoice_count": len(invoices),
        "total": total,
        "tax_deductible": tax_deductible,
        "unpaid_count": len(unpaid),
        "unpaid_total": unpaid_total,
        "by_category": by_category,
        "monthly_subscriptions": monthly_subs,
    }
