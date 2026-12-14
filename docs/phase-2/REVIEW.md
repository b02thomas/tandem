# Phase 2 Plan-Audit (Code-Guardian PLAN MODE) · 14. Dez 2026

Prüfung des Phase-2-Plans (`M9`–`M16`, inkl. `M13b`) vor dem ersten Code-Commit.

## Plan-Audit (P1–P7)

| Check | Status | Nachweis / Maßnahme |
|---|---|---|
| **P1 Cross-Layer Trace** | PASS | Alle 5 „Alex“-Stellen (`ui/core.js:242,532,545`, `ui/pages/chat.js:12`, `ui/pages/settings.js:17`), Hotkey-Konflikte, Composio-Proxy (`senses/composio.mjs` ↔ `brain/connectors/composio.py`), Voice-Loop (`senses/live.mjs` ↔ `brain/chat.py`) und Build-Größen (`desktop/target`, `voice-win`, `senses/node_modules`, `bundle-brain.sh`) sind gegen echte Dateien verifiziert. |
| **P2 Scale Verification** | PASS | Syncs (Outlook/Gmail/Calendar) laufen inkrementell per Watermark/Delta-Token pro `connectedAccountId`; Dreaming arbeitet nur über `buffer.md`-Prefix; FTS5/BM25-Suche begrenzt Treffer (`limit`). |
| **P3 Secrets Hygiene** | PASS | BYOK-Composio-Key & Provider-Keys liegen ausschließlich im macOS Keychain (`senses/secrets.mjs`); `/keys/set` gibt nur `last4` zurück; kein Secret in URLs, Logs, Git oder CLI-Args (`tandem-mcp-*.json` via temp file). |
| **P4 Cached-Config Safety** | PASS | Zentrale Benutzeridentität (§10) und Hotkeys (§11) haben je genau eine Quelle der Wahrheit; keine doppelten Konstanten in Onboarding vs. Runtime. |
| **P5 Pattern Source Quality** | PASS | Vorhandene funktionierende Muster aus Phase 1 (`deepagents.py`, `claude_code.py`, `scheduler/__init__.py`, `cards/__init__.py`, `ui/motion/index.js:16`) werden erweitert statt neu erfunden. |
| **P6 WIP Staging Discipline** | PASS | Pro Meilenstein ein Branch (`feat/m<N>-<slug>`), gezieltes Staging nach Dateinamen, kein `git add .`/`-A`, kein `--no-verify`, Pflicht-Code-Guardian-Diff-Review vor jedem Merge. |
| **P7 Generalization** | PASS | BYOK für beliebige Nutzer; Provider-, Modell-Rollen- und Composio-Slug-Listen sind datengetrieben (`composio-slugs.json`, `models.toml`, `AGENT.md`, `HARNESS.toml`), keine fest verdrahteten `if/switch`-Ketten auf einzelne Accounts oder Namen. |

## Pflicht-Gate pro Meilenstein (Code-Guardian)

Nach jedem Meilenstein (`M9`, `M10`, `M11`, `M12`, `M13`, `M13b`, `M14`, `M16`, `M15`):
1. Alle 4 Suites + `./scripts/build.sh dev` grün.
2. Kaltes Code-Guardian Diff-Review (`main..HEAD`) mit Fokus auf:
   - XSS / unsicheres `innerHTML` in UI-Dateien
   - Secrets-Leaks in Logs/Events/CLI
   - Approval-Card-Bypass bei externen Schreibaktionen
   - `_raw/`-Schreibschutz-Umgehungen
   - Regressionen in bestehenden Migrations-/User-Daten
3. Ergebnis & gefixte Findings in `docs/phase-2/LOG.md` festhalten.
