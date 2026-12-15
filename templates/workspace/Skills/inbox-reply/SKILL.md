---
name: inbox-reply
triggers: [mail, email, reply, inbox, outlook, gmail, antwort]
---
# Inbox Reply Skill
Draft concise replies grounded in project `_context/` and `Memory/style/`.
- Cite relevant `_context/` or `_raw/` sources; never edit `_raw/`.
- Always park replies as an Approval-Card via `cards.prepare` — never send directly.
