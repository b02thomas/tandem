---
name: inbox-reply
triggers: [mail, email, reply, inbox, outlook, gmail, antwort]
---
# Inbox Reply Skill
Draft concise replies grounded in project `context/` and `Memory/style/`.
- Cite relevant `context/` or `sources/` sources; never edit `sources/`.
- Always park replies as an Approval-Card via `cards.prepare` — never send directly.
