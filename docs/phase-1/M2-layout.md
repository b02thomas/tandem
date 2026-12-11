# M2 · Layout: move into the target tree

Branch `refactor/m2-layout`. Two commits: **A** only `git mv`, **B** only path fixes. Nothing else changes.

| From | To |
|---|---|
| `showcase/tauri/src-tauri/` | `desktop/` |
| `showcase/tauri/sidecar/` | `senses/` (files stay flat in Phase 1; the `senses/models/`, `senses/voice/` split shown on the structure page is postponed) |
| `showcase/jarvis/` | `ui/overlay/` |
| `showcase/panel/` | `ui/overlay/panel/` |
| `showcase/desktop.html` | `ui/overlay/desktop.html` |
| `showcase/onboarding/` | `ui/onboarding-legacy/` (deleted in M7) |
| `showcase/tauri/build.sh` | `scripts/build.sh` |
| (new, empty) | `brain/`, `templates/workspace/`, `evals/` |

- [x] **T2.1 Commit A: move**
  - Do: `git mv` per the table. Add `.gitignore` entries for the new build-output paths, mirroring the old ones.
  - Done when: `git show --stat -M HEAD` lists only renames (`R100`) plus `.gitignore`.

- [x] **T2.2 Commit B: fix paths**
  - Fact: about 43 tracked files reference the old paths, 32 of them in the sidecar. Most are tests using relative paths like `../../../jarvis/...` or `../../../panel/...` (e.g. `draw.test.mjs:163`, `whatsnew.test.mjs:17`). Others: `src-tauri/src/sidecar.rs:29` (`CARGO_MANIFEST_DIR/../sidecar/sidekick.mjs`), `main.rs`, and `build.sh:8-9`, which copies panel and desktop.html.
  - Do: fix every hit of `git grep -n -e 'showcase/' -e '\.\./sidecar' -e 'src-tauri' -e '\.\./\.\./\.\./\(jarvis\|panel\|onboarding\)'`, plus the bundle resource paths in `tauri.conf.json` and the CI workflows. `test/run.mjs` stops at the first red file, so run the suite repeatedly until it is fully green.
  - Done when: `git grep -n 'showcase/'` returns nothing; `cd senses && npm test` is green; `./scripts/build.sh dev` is green; the debug app starts and the overlay, panel and old onboarding still open.

## Gate M2
All of T2.2's checks. `git log --follow senses/sidekick.mjs` reaches the import commit, so the move kept history.
