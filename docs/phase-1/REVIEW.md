# Plan review (code-guardian PLAN MODE) · 11 Dec 2026

The implementer does not need this file. It records how the plan was checked.

## Plan Audit
| Check | Result | Evidence |
|---|---|---|
| P1 Cross-Layer Trace | PASS | New provider fields are traced to the two places that build them (`sidekick.mjs` ~2309, `providers.mjs:42-43`); `apikey` vs `keys` (hotkeys) named in CONTRACTS §3 |
| P2 Scale Verification | PASS (not applicable) | No unbounded row iteration; the Gmail sync is incremental by `historyId` (T8.13) |
| P3 Secrets Hygiene | PASS | `grep -nE '\?(key\|api_key\|token)='` → no hits; keys only in the Keychain; `/keys/set` returns only `last4` |
| P4 Cached-Config Safety | PASS | One env helper per language (T1.2); `grep 'process\.env\.\|os\.environ\['` → no hits |
| P5 Pattern Source Quality | PASS after fix | `skills.mjs` was named as the loader template but parses only flat keys; replaced with a real YAML parser (T5.2) |
| P6 WIP Staging Discipline | PASS | No `git add .`/`-A`; rule in README; move split into a pure `git mv` commit and a path-fix commit |
| P7 Generalization | PASS after fix | Harness-only routing is now a data flag (`harnessOnly`) instead of a `claude:*` branch; CLI and probe names live in folders and tables |

## Cold review (`cg-plan-reviewer`, blind, 2 rounds)
- **Round 1, on the step-1 draft:** 10 CONFIRMED and 5 SUSPECTED findings. All CONFIRMED were applied; they shaped this folder.
- **Round 2, on this folder:** 16 CONFIRMED and 10 SUSPECTED, a partial result. All 16 CONFIRMED were applied, and the key ones were re-checked by hand:
  - `main.rs:1594` `data_root`
  - `main.swift:1519-1520` `secretQuery`
  - `sidekick.mjs:2862-2864` `apikey`/`keys`
  - `subagents.mjs:7-9` fields
  - the senses files `jobs/brain/store/secondbrain/sync/mcp.mjs` exist
  - `__keys` has `tool: ''`
  - line numbers 1701/1723
- **SUSPECTED findings applied** as instructions:
  - `CLAUDE_CONFIG_DIR` via `/harness/probe` `env`
  - `auth` events outside onboarding
  - a Keychain prompt after the helper rename
  - Gate M5 with `connectors/fake`
  - the template sources
  - `triage/`, `calc/` in §5
  - which plan copy is live
  - bundled Node
  - subshells in the suite block
  - the login fakes
- **Fragments:** `.code-guardian-evidence/2026-12-11--tandem-step1-plan/`, `.code-guardian-evidence/2026-12-11--tandem-phase1-plan/`

## Not checked before handover
These are left to the implementer, each with a ticket that proves it:

| Item | Proved by |
|---|---|
| The deepagents API of the installed version | M5 preamble prints the signature |
| Claude Code reaching the brain over HTTP MCP with a run token | T3.6 tracer bullet; stdio fallback named |
| `build.sh dev` and the Dock name after the rename | T0.5, T1.1 |
| The full senses suite after the cp13 fix | T0.4 |
| Keychain behaviour of the renamed helper | T1.4 manual check |
| The prototype's `prd:` blocks compared with `jarvis-prds.md` | M8, per page |
