# M9 · Identität und echte Benutzerdaten

Branch: `feat/m9-identity` · Contracts: `docs/phase-2/CONTRACTS.md` §10.

## Tickets

- [x] **T9.1 Zentrale Benutzeridentität im Brain (`workspace.profile`)**
  - Do:
    - `brain/src/tandem_brain/workspace/` liest `~/Tandem/_config/owner.md` + `settings.json` und stellt `workspace.profile` (sowie `hello.profile`) bereit: `{ name, initials, workspaceTitle, secondBrainRoot }`.
    - Initialen dynamisch aus dem echten Namen ableiten; Fallback bei leerem Profil neutral (`Tandem`, `TA`, `""`), niemals `Alex` oder `AB`.
  - Done when: `uv run pytest` testet echtes Profil, fehlendes Profil und Sonderzeichen/Umlaute; bestehende `owner.md` und `settings.json` bleiben unverändert.

- [x] **T9.2 „Alex“ und sämtliche statischen Beispieldaten aus dem UI entfernen**
  - Do:
    - Entferne alle hartkodierten Beispielwerte in `ui/core.js:242`, `ui/core.js:532`, `ui/core.js:545`, `ui/pages/chat.js:12`, `ui/pages/settings.js:17` sowie etwaige weitere Treffer (`rg -i "alex"` in `ui/`).
    - Sidebar, Header, Chat-Avatar, Projektzähler (`N Projekte`), Agentenzähler (`N Agenten`) und Pfad-Anzeigen beziehen ihre Werte ausschließlich aus `workspace.profile`, `store.read('project')` und `workspace.agents`.
    - Alle gerenderten Benutzerstrings korrekt escapen (`esc(...)`).
  - Done when: `rg -i "\bAlex\b" ui/ --glob '!adapters/fake*.js'` liefert 0 Treffer; Playwright-Test verifiziert echten Namen, Initialen und echte Zähler gegen das Live-Brain.

- [x] **T9.3 Migrations- & Bestands-Sicherheit prüfen**
  - Do:
    - Sicherstellen, dass bestehende `~/Tandem/`-Daten, Keychain-Einträge, Claude/ChatGPT-Logins und `Data/tandem.db` ohne Reset weiterfunktionieren.
  - Done when: Test auf einer Kopie eines bestehenden `~/Tandem/`-Ordners startet sauber und zeigt den echten Namen aus `owner.md` ohne Datenverlust.

## Gate M9
Alle 4 Suites + `./scripts/build.sh dev` grün. Code-Guardian Diff-Review auf `main..feat/m9-identity` ohne offene Findings.
