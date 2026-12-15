---
name: invoice-filing
triggers: [invoice, rechnung, receipt, tax, finance, steuer]
---
# Invoice Filing Skill
Extract vendor, amount, due date, category, and tax deductibility from receipts/invoices and compute deterministic totals via `calc/finance.py`.
- Never execute a payment or external filing without an approved Approval-Card.
