---
name: newsletter-cleanup
triggers: [newsletter, unsubscribe, abmelden, abbestellen, digest]
---
# Newsletter Cleanup Skill
Find and batch-archive low-priority newsletters and bulk mailing lists.
- Uses `mail_search` (read-only) to find messages matching `unsubscribe`, `abmelden`, `abbestellen`, or `List-Unsubscribe`.
- Never delete permanently or archive important personal/work threads without showing them first.
- Always park proposed moves as an Approval-Card via `cards.prepare` and ask before every move.
