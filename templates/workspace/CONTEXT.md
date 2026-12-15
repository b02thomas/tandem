# Tandem Context Router (ICM)

Route every trigger to the minimal set of files, skills, and workflows needed. Never dump the entire workspace into one prompt.

| Trigger | Load | Skill / Workflow | Approval Gate |
|---|---|---|---|
| `voice` / `chat` | `AGENTS.md`, `_config/owner.md`, `_config/voice.md`, `Memory/AGENTS.md` | Matching `Skills/*/SKILL.md` | Required before any external send/create/delete |
| `mail.new` | `_config/people.md`, matching project `_context/`, `Memory/style/` | `Workflows/inbox-triage` + `Skills/inbox-reply/SKILL.md` | Always park draft at `04-approve` |
| `morning.brief` | Today's events, open cards, due goals, priority threads | `Workflows/daily-brief` + `Skills/morning-brief/SKILL.md` | Read-only summary |
| `invoice.new` | Finance rules, tax categories | `Workflows/invoice-capture` + `Skills/invoice-filing/SKILL.md` | Park filing/payment card |
| `calendar.changed` | Related project `_context/`, Hop links | `Workflows/calendar-prep` + `Skills/calendar-hop/SKILL.md` | Required if attendees > 0 |
| `heartbeat.hourly` | Due files in `Memory/goals/` only | `Skills/goals/SKILL.md` (`heartbeat` model role) | Reply `[quiet]` if nothing is due |
| `dream.nightly` | `Memory/buffer.md` prefix, `Memory/topics/`, `outcomes` | `Skills/dreaming/SKILL.md` (`dreaming` model role) | Conflicts written as reviewable diff |
