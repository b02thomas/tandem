# M38 · Monolith-Refactoring (Frontend & Backend)

**Priorität:** P1 · Schritt 4 in Phase 8  
**Bezug:** Entscheidungsfrage #5 („Alle großen Monolithen splitten“)

## Ziel
Die 5 größten Dateien in `tandem/` sauber nach Domäne bzw. Verantwortung aufteilen, **ohne** öffentliches Verhalten, Command-Verträge oder `ui/test/contract.test.mjs` zu brechen.

## Ziel-Dateien (Ist-Stand)
| Datei | Zeilen | Ziel-Aufteilung |
|---|---:|---|
| `ui/pages/chat.js` | 891 | `chat/view.js`, `chat/stream.js`, `chat/composer.js`, `chat/threads.js`, Einstieg `chat.js` |
| `brain/src/tandem_brain/tools/registry.py` | 886 | `tools/domains/{fitness,calendar,inbox,workspace,finance}.py`, schlanker Dispatcher `registry.py` |
| `ui/core.js` | 865 | `core/{dom,router,state,dialog,toast}.js`, Re-Export `core.js` |
| `brain/src/tandem_brain/main.py` | 832 | `bootstrap/{commands,handlers,services}.py`, schlankes `main.py` |
| `brain/src/tandem_brain/tools/documents.py` | 769 | `tools/docs/{pdf,docx,xlsx,pptx,reader}.py`, Fassade `documents.py` |

## Sicherheitsregeln
- Jede Aufteilung in **eigenen, kleinen Commits** (1 Datei → 1 Commit-Serie).
- Nach jedem Split sofort verifizieren:
  - `cd brain && uv run pytest -q`
  - `cd ui && node test/contract.test.mjs && node test/mux.test.mjs`
- Keine Verhaltensänderungen mit Struktur-Refactoring mischen.
- Gemeinsame `esc()`-Nutzung bei allen angefassten `innerHTML`-Stellen prüfen.

## Akzeptanzkriterien
- Keine der 5 Ziel-Dateien überschreitet ~350 Zeilen.
- Alle bestehenden `contract.test.mjs`-Tests (98 Commands) und `brain` pytest-Tests (574+) bleiben grün.
