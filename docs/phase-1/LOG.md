# Phase 1 log

Newest entries at the bottom. One line per finished ticket: `T<id> · <date> · <commit> · <check command> → <result>`.
Also allowed: `BLOCKED: <ticket> <reason>` (list these again at the top when a milestone ends), `FACT CHANGED: <plan says> / <code says> / <file:line>`, and `DEVIATION: <what> / <why>`.

## Blocked (for the owner)

## Entries

T0.1 · 2026-12-11 · eec702f · `git log --oneline` (1 commit) · `git remote` (empty) · `git ls-files --error-unmatch LICENSE THIRD_PARTY_NOTICES.md design/jarvis-app.html docs/phase-1/README.md` → all tracked
T0.2 · 2026-12-11 · (this commit) · `git commit --allow-empty -m "Bad subject"` → exit 1 (rejected) · `git commit --allow-empty -m "chore: hook check"` → exit 0, dropped with `git reset --soft HEAD~1`
DEVIATION: Gmail, Google Calendar and Google Drive connect through Composio (managed OAuth) behind brain `connectors/`, instead of an own Google Cloud OAuth client / owner decision 2026-12-11 (README decision 10). Drive added (read/search; writes via card) as an assumption the owner can change.
T0.3 · 2026-12-11 · (this commit) · `npm ci` → exit 0 (npm 11.20.0 warns that 7 install scripts are not in allowScripts: esbuild×2, koffi, node-pty, onnxruntime-node, opensrc, protobufjs; the suite is green regardless) · `fetch-node.sh` → node-v24.22.2-darwin-arm64 at `src-tauri/binaries/jarvis-node-aarch64-apple-darwin` · system Node v26.13.1 · `cargo -V` → cargo 1.100.1 · `uv --version` → uv 0.8.22 · `uv python install 3.13` → CPython 3.13.7
T0.4 · 2026-12-11 · (this commit) · `src-tauri/binaries/jarvis-node-aarch64-apple-darwin test/run.mjs` (bundled Node v24.22.2) → exit 0, 103 of 103 test files passed (winopen skipped: Windows only), 2:42 · `node test/run.mjs` (system Node v26.13.1) → exit 0, 103 of 103, 3:04
T0.5 · 2026-12-11 · (this commit) · `./build.sh dev` → exit 0, 2:17 (cargo 2:11) · started `target/debug/jarvis` once: sidecar process up, System Events shows 1 status item at 1144,3 (36×24), screenshot shows the tray orb; quit with SIGTERM, all processes gone; `~/Jarvis` only got new log lines (backup in scratchpad before the start)
T0.6 · 2026-12-11 · (this commit) · `git grep -c -i jarvis -- . ':!design' ':!docs' | awk …` → 1515 · `git grep -ohE 'JARVIS_[A-Z_]+' -- . ':!design' ':!docs' | sort -u | wc -l` → 34

### M0 summary
Done: T0.1–T0.6. Gate: `npm test` green on bundled Node v24.22.2 (103/103) and on system Node v26.13.1; `./build.sh dev` green. Blocked: none. Deviations: Google connectors via Composio (see above, plan amended in a2e865e).
