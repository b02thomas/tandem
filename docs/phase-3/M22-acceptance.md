# M22 · Abnahme Phase 3

Branch: `feat/m22-acceptance` · erst nach M17–M21.

## Tickets

- [x] **T22.1 Frischer Workspace**
  - Do: Neues `TANDEM_HOME`, Onboarding komplett, dann Fitness-Einrichtung, Health-Einstieg, Finance-Checkliste und einen Projekt-Agent anlegen.
  - Done when: Screenshots jeder Station in `docs/phase-3/shots/fresh-*.png`; kein Ordner mit `_` im Workspace (`find "$TANDEM_HOME" -name '_*' -type d` leer).

- [x] **T22.2 Migrierter Workspace**
  - Do: Kopie eines Phase-2-Workspace mit `_context/_research/_raw/_config/_templates` und einem Second Brain mit mindestens 3 Projekten. App starten, Migrationskarte prüfen, freigeben.
  - Done when: Alle Ordner umbenannt; Konfliktfall (vorher präpariert) gemeldet und unverändert; Agents lesen `context/`; Schreibversuch in `sources/` wird abgelehnt.

- [ ] **T22.3 Wearables über Nacht** — BLOCKED: Owner (keine verbundenen Konten, kein Composio-Key auf diesem Rechner)
  - Do: Verbundene Quellen (soweit Konten vorhanden) 24 h laufen lassen.
  - Done when: `health_daily` hat den neuen Tag je Quelle; der Run-Log zeigt die Abgleiche im eingestellten Takt; keine Duplikate in `workout`.

- [ ] **T22.4 Gates & Build** — offen: Größenbudget verfehlt (273,45 MiB, siehe LOG), signierte DMG auf frischem Account ist ein Owner-Schritt
  - Do: 4 Suites, `./scripts/build.sh dev` und `release`, Code-Guardian-Diff-Review über alle Phase-3-Commits, signierte DMG auf frischem macOS-Account.
  - Done when: Alles grün in `LOG.md`; `Tandem.app` bleibt unter dem Budget aus M13b (220 MB) trotz `garminconnect`; die DMG startet.
