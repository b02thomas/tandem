# M4 · Workspace window: the prototype UI on the fake Bridge

Branch `feat/m4-ui`. Source: `design/jarvis-app.html`, `design/app/{core,pages-1..5,motion}.js`, `design/app/app.css`, `design/assets/`. Contract: CONTRACTS §2.

The prototype is a set of classic scripts sharing a global `J`:
- `J.page(id, {render, actions, prd})` registers a page.
- `J.act[name]` holds the click handlers (wired through `data-act`), `J.inp` the input handlers.
- `J.dlg(key, {...})` registers a dialog.
- `J.toast`, `J.pop`, `J.confirm` and `J.render`/`J.refresh` are helpers.
- `motion.js` wraps these functions after they are defined.

Keep that design; change the packaging.

- [ ] **T4.1 Window**
  - Do: a Tauri window `workspace` that loads `ui/index.html`. Toggle shortcut: ⌃⌥J on macOS, Ctrl+Shift+J on Windows and Linux (same rule as `senses/sidekick.mjs:123-127`, because Ctrl+Alt is AltGr there). Remember its size and position. Closing it hides it.
  - Done when (manual, logged): the shortcut toggles the window; it reopens at the same position.

- [ ] **T4.2 Port to ES modules**
  - Do:
    - `ui/core.js` exports what `J` held; each page becomes `ui/pages/<id>.js`, where `<id>` is one of: home, ready, chat, inbox, calendar, fitness, health, finance, projects, automations, apps, settings.
    - `ui/motion/index.js` is from `motion.js`; `ui/tokens.css` and `ui/app.css` are from `app.css`; logos go to `ui/assets/logos/`.
    - The order of side effects must match the old script order in `design/jarvis-app.html` (core → pages-1…5 → motion). Use one `ui/main.js` that imports in that order.
    - Pages read and write data only through `ui/brain.js` (`request`/`on`), never through module-level arrays.
  - Done when: `ui/index.html` served by `npx serve ui` (or the Tauri window) looks and behaves like `design/jarvis-app.html`. Proof: the T4.4 suite is green.

- [ ] **T4.3 Fake adapter**
  - Do: move the prototype's data and in-memory behaviour into `ui/adapters/fake.js` as command handlers (`cards.snooze`, `store.read`, …) plus emitted events. Name commands by module, as in CONTRACTS §2.
  - Done when: `ui/test/contract.test.mjs` passes. It finds every `request('<cmd>'` in `ui/` and asserts the fake implements it.

- [ ] **T4.4 Playwright suite**
  - Do: port `design/tests/{check,ready,ac2,mot,mdl,ob3}.mjs` to `ui/test/`, pointed at `ui/index.html` with the fake adapter. Add `ui/package.json` with `@playwright/test`, through DEPENDENCIES.md. `npm test` runs all suites headless; `ob3` waits for M7.
  - Done when: `cd ui && npm test` is green and the run is stable 3 times in a row. One earlier prototype run of `mdl.mjs` failed once and then passed 3 of 3, so suspect timing; use Playwright's waiting assertions instead of fixed timeouts.

- [ ] **T4.5 WebSocket adapter + per-command routing**
  - Do:
    - `ui/adapters/ws.js` (connect with `bridge_info()`, reconnect with backoff).
    - `ui/adapters/mux.js` routes each command to `ws` when the brain's `hello.commands` lists it, and to `fake` otherwise. This lets pages move to real data one at a time in M5–M8.
    - In release builds the fake is not bundled, and a command the brain lacks is an error.
  - Done when:
    - A test with a stub WebSocket server checks routing: a listed command goes to ws, an unlisted one to fake; the stub's `changed` event reaches `on()`.
    - Manual: the app window shows the prototype UI while the brain runs.

## Gate M4
`ui` suite green 3× in a row. `contract.test.mjs` green. The window opens from the app with the full UI.
