# M0 · Bootstrap: fresh repo, green baseline

Branch: work directly on `main` for M0 only (the repo does not exist yet). From M1 on, one branch per milestone.
Paths in M0 and M1 are the old Jarvis paths (`showcase/tauri/...`); M2 moves them.

- [x] **T0.1 Create the repo**
  - Do:
    - `git -C /Users/benediktthomas/orca/projects/Steve/jarvis archive af7465f | tar -x -C <new dir>` into `/Users/benediktthomas/orca/projects/Steve/tandem/`, leaving out `slides/` (Jarvis marketing material).
    - Copy in `Steve/design/` → `tandem/design/` and `Steve/docs/` → `tandem/docs/`. The originals stay where they are.
    - `git init -b main`.
    - Add to `README.md` a top section "Origin": built from EricTechPro/jarvis at commit af7465f, which is based on Roamies by Ken Kai; AGPL-3.0.
    - Make the first commit: `chore: import jarvis af7465f as the starting point`.
  - Done when: `git -C tandem log --oneline` shows exactly one commit; `LICENSE`, `THIRD_PARTY_NOTICES.md`, `design/jarvis-app.html` and `docs/phase-1/README.md` exist in it; there is no remote (`git remote` prints nothing).

- [x] **T0.2 Commit convention**
  - Do:
    - Change `.githooks/commit-msg` to accept `^(feat|fix|chore|docs|refactor|test|perf|ci)(\([a-z0-9-]+\))?: [a-z].+`, plus git's own Merge, Revert and fixup! subjects (keep those branches as they are).
    - Change `.github/workflows/pr-title.yml` the same way.
    - Update the "Commits" section in `AGENTS.md`.
    - Run `git config core.hooksPath .githooks`.
  - Done when: `git commit --allow-empty -m "Bad subject"` is rejected and `git commit --allow-empty -m "chore: hook check"` passes. Then drop that empty commit with `git reset --soft HEAD~1`; it has not been pushed.

- [x] **T0.3 Toolchain**
  - Do: `cd showcase/tauri/sidecar && npm ci`.
  - Then install and record the versions of each:

    | Tool | Expected |
    |---|---|
    | Node | the shipped app uses the bundled Node, `NODE_VERSION` in `fetch-node.sh` (v24.22.2). This Mac has v26.13.1 and no version manager. Run `sidecar/fetch-node.sh` once, then run the test suites with the binary it writes (`src-tauri/binaries/jarvis-node-<triple>`) so tests match what ships; also log the result on the system Node. |
    | `cargo -V` | any |
    | `uv --version` | any |
    | `uv python install 3.13` | installs Python 3.13 |

  - Done when: all versions are written to `docs/phase-1/LOG.md`.

- [x] **T0.4 Fix the red baseline**
  - Fact, measured 11 Dec 2026 on Node v26.13.1 (red in 3 of 3 runs): `test/cp13-providers.test.mjs:72` expects a cancelled Claude sign-in to reject with `/cancelled/i`.
    - gg-core rejects with the raw `AbortError: The operation was aborted` when the abort lands during `auth status`, and with "Sign-in cancelled." during the login process.
    - Users never see either message: `cancelLogin` (`sidekick.mjs:1701`) clears the run first, and the catch returns on `!live()`.
    - `test/run.mjs` stops at the first red file, so the 49 files after cp13 did not run.
  - Do: change the assertion to `/aborted|cancelled/i`, with a comment giving the reason above. Run the **full** suite with the Node version from T0.3. Fix any further red file only if the fix is in a test's expectation of a dependency; otherwise log it as `BLOCKED` and ask the owner.
  - Done when: `npm test` exits 0 on the bundled Node and LOG.md has the pass count (plus the system-Node result).

- [ ] **T0.5 Build baseline**
  - Do: `cd showcase/tauri && ./build.sh dev`, then start the debug app once.
  - Done when: the build exits 0 and the app shows its menu-bar icon. Log the build time.

- [ ] **T0.6 Size the rename**
  - Do: run these and log both numbers. M1's gate uses them.
    - `git grep -c -i jarvis -- . ':!design' ':!docs' | awk -F: '{s+=$2} END {print s}'`
    - `git grep -ohE 'JARVIS_[A-Z_]+' -- . ':!design' ':!docs' | sort -u | wc -l`
  - Done when: both numbers are in LOG.md.

## Gate M0
`npm test` green · `./build.sh dev` green · LOG.md has T0.1–T0.6.
