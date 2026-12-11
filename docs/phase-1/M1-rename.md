# M1 · Rename: Jarvis becomes Tandem

Branch `chore/m1-rename`. Behaviour stays the same; only names and locations change. The facts below were measured on 11 Dec 2026. Re-check each one with `git grep` before you edit.

- [x] **T1.1 Product and bundle id**
  - Do:
    - Set `productName` to `Tandem` and `identifier` to `app.tandem.desktop` in `src-tauri/tauri.conf.json` (`:3`, `:5`) and in the platform confs.
    - Rename `Jarvis.entitlements` → `Tandem.entitlements` and update its references.
    - Rename window titles, tray, menus, About and user-facing strings.
    - Rename the Cargo package (`jarvis`) and the helper binaries (`jarvis-node`, `jarvis-hands`, …) → `tandem-*`. `helper_binary` is defined in `main.rs` (~1573) and called in `main.rs`, `sidecar.rs` and `voice.rs`; the helper names appear in about 24 files (`git grep -l "jarvis-node\|jarvis-hands"`). Fix every reference, including `build.rs`, `build.sh` and `bundle.externalBin`.
    - Leave the Keychain service constants (`hands/main.swift:1514`, `secrets.mjs:102`) alone; T1.4 migrates them. Changing them here would make saved keys unreadable.
  - Keep: credits naming Jarvis, Roamies and GG Coder (About page, `THIRD_PARTY_NOTICES.md`), and the `LICENSE` file.
  - Done when: the bundled debug app's menu bar, About window and Dock show "Tandem"; `git grep -n "com.erictech.jarvis"` lists only the two Keychain constants (until T1.4) and `test/secrets.test.mjs`.

- [x] **T1.2 Environment variables in every language**
  - Fact: `JARVIS_*` variables are read in Node, in Swift (`hands/main.swift:1006`, `voice/main.swift:71,984`), in Rust (`hands-win/src/act.rs:936`), in the installers (`get.sh`, `get.ps1`: `JARVIS_VERSION/REPO/URL/APP_DIR/NO_OPEN`) and in CI.
  - Do:
    - Add one small helper per language that reads `TANDEM_X` first, then `JARVIS_X`.
    - Replace every read with the helper and every write with `TANDEM_X`.
    - The installers accept the old names as a fallback.
  - Done when: `git grep -n JARVIS_` hits only the helpers' fallback lines, the installers' fallback lines and tests that check the fallback.

- [x] **T1.3 Data folder `~/Jarvis` → `~/Tandem`**
  - Facts: `datadir.mjs:23` has one old name (`OLD_ROOT_NAME = 'Roamies'`); `:31` and `layout()` at `:46` hardcode `'Jarvis'`. The Rust shell renames the folder **too**: `data_root()` in `main.rs` (~1594) moves `~/Roamies` to `~/Jarvis`, and `log_path()` writes the shell's logs to `~/Jarvis/Data/logs`.
  - Do:
    - Turn this into an ordered list of old roots, `['Jarvis', 'Roamies']`, with target `'Tandem'`. Cases:
      - Only one old root exists → rename it.
      - Both exist → rename `Jarvis`, leave `Roamies` and log it.
      - The target exists → do nothing.
      - `agent` mode → never move anything.
    - Make the Rust `data_root()`/`log_path()` and Node use the **same** rule and the same order: Rust decides, and passes `TANDEM_HOME` to senses. Otherwise the shell recreates `~/Jarvis`.
    - Leave run folders inside `Agents/` as they are; T5.4 regroups them.
    - Update `test/datadir.test.mjs` (around `:159-166`) and add the cases above.
  - Done when: the datadir tests are green; a manual run on a copy of `~/Jarvis` (`TANDEM_DATA_DIR=<tmp>`) produces `<tmp>/Tandem` with the same files (`diff -r`); after starting the app, `~/Jarvis` is not recreated and the shell logs are in `~/Tandem/Data/logs`.

- [x] **T1.4 Keychain and own-window checks**
  - Facts:
    - The macOS Keychain service `com.erictech.jarvis` is a constant in `hands/main.swift:1514`, and the helper has only `secret-get/-set/-delete`, no list (`:2233-2258`).
    - On Linux the `secret-tool` service is set in `secrets.mjs:102`.
    - `isJarvis()` (`hands/main.swift:37`) and `isOurs()` (`shared/shot.swift:16`) recognise the app's own windows by bundle id.
  - Do:
    - Make both own-window checks use the new id.
    - All three commands (`secret-get/-set/-delete`) build their query through `secretQuery()` with the constant `secretService` (`main.swift:1519-1520`). Give `secretQuery` a service parameter and all three commands an optional `--service <name>`, so the migration can read and delete the old item.
    - The renamed, re-signed helper may trigger one Keychain prompt per item (the items are readable without a prompt only by the signed helper, `main.swift:1512`). If the user denies, keep the old item, log it, and show a notification asking to re-enter that key in Settings.
    - At start-up, senses walks the **known secret names** (collect them from every `secrets.get/set` call site), copies each from the old service to `app.tandem.desktop`, reads it back, and only then deletes the old item.
    - Do the same on Linux.
    - Write a marker in `Data/settings.json` so this runs once.
  - Done when:
    - The Node side is tested with the fake `exec` (`createSecrets({ exec })`): copy, read-back failure keeps the old item, and the second start does nothing.
    - Manual check on this Mac: after the first start, the saved keys work and Keychain Access shows them under `app.tandem.desktop`.
    - Pointing at or screenshotting our own overlay still treats it as ours.

- [x] **T1.5 Default wake word in all three places**
  - Fact: the default lives in `wakename.mjs:4`, `voice/main.swift:482` (`defaultNames = ["jarvis"]`) and `voice-win/src/wake.rs:7`. `cleanWakeName` stores the default as `''` (`wakename.mjs:13`).
  - Do: change all three to `tandem`. A stored custom name is kept. A stored `''` now means Tandem, which is intended.
  - Done when: the wakename tests are green; manual check: say "Tandem" in Classic mode and the app wakes.

- [x] **T1.6 Release names**
  - Do: rename the asset names in `get.sh`, `get.ps1` and `release.yml` together (AGENTS.md: keep them in step), plus the `latest.json` and update-feed names.
  - Done when: `git grep -n "Jarvis-macos\|Jarvis-windows\|Jarvis-linux"` returns nothing.

- [x] **T1.7 Permissions note**
  - Do: a new bundle id means macOS asks again for microphone, accessibility and screen recording, because those permissions are tied to the bundle id. Add this to `docs/phase-1/LOG.md` for M7. Onboarding step "Permissions" handles it.
  - Done when: LOG.md has the note.

## Gate M1
- `npm test` green and `./build.sh dev` green.
- The T0.6 count is re-run **outside `design/` and `docs/`** (those keep their historical file names, e.g. `design/jarvis-app.html`, and must not be renamed because this plan points at them). Every remaining hit is listed in LOG.md as credit, licence, migration code, or a Phase 2 item (`rebrand.mjs` sign-in pages, overlay strings).
- The app starts as Tandem with data and keys migrated (manual check, written to LOG.md).
