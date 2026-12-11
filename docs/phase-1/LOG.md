# Phase 1 log

Newest entries at the bottom. One line per finished ticket: `T<id> · <date> · <commit> · <check command> → <result>`.
Also allowed: `BLOCKED: <ticket> <reason>` (list these again at the top when a milestone ends), `FACT CHANGED: <plan says> / <code says> / <file:line>`, and `DEVIATION: <what> / <why>`.

## Blocked (for the owner)

## Entries

T0.1 · 2026-12-11 · eec702f · `git log --oneline` (1 commit) · `git remote` (empty) · `git ls-files --error-unmatch LICENSE THIRD_PARTY_NOTICES.md design/jarvis-app.html docs/phase-1/README.md` → all tracked
T0.2 · 2026-12-11 · (this commit) · `git commit --allow-empty -m "Bad subject"` → exit 1 (rejected) · `git commit --allow-empty -m "chore: hook check"` → exit 0, dropped with `git reset --soft HEAD~1`
DEVIATION: Gmail, Google Calendar and Google Drive connect through Composio (managed OAuth) behind brain `connectors/`, instead of an own Google Cloud OAuth client / owner decision 2026-12-11 (README decision 10). Drive added (read/search; writes via card) as an assumption the owner can change.
