# M28 · Inbox-Triage & `Prepared for you`-Qualität

Priorität: **P1** · unabhängig parallelisierbar

## Ziel
`Prepared for you` enthält wieder ausschließlich **wirklich relevante, handlungsbedürftige Freigaben** statt 40+ generischer Antwort-Karten für Werbe-Newsletter. Gleichzeitig zeigt die Inbox rechts die echte, nachvollziehbare Score-Berechnung für jede ausgewählte E-Mail.

---

## Tickets

- [x] **T28.1 Newsletter-, Bulk- & Low-Score-Filter vor der Approval-Card-Erzeugung**
  - **Problem:** Im Live-Test lagen **42 offene Karten** in `Prepared for you`, darunter reine Werbe-Newsletter (z. B. `HILLS Eyewear · Our bestselling frame`, Score 5, bereits erkannt als `Bulk/newsletter indicator (-40)`), für die dennoch automatisch eine generische Antwort (*„Hallo, vielen Dank für die Nachricht…“*) angelegt wurde.
  - **Dateien:** `brain/src/tandem_brain/connectors/composio.py`, `brain/src/tandem_brain/triage/`
  - **Do:**
    - Feste Schwellwert- & Kategorie-Regel beim Auto-Sync / Triage:
      - Keine automatische Antwort-Karte für Mails mit `Bulk/newsletter`, `no-reply` / `noreply` / `notifications@` / `unsubscribe`-Header oder Score `< 35` (konfigurierbar in Settings).
      - Keine generische Platzhalter-Antwort (*„vielen Dank für die Nachricht…“*) ohne echten Gesprächskontext — lieber nur bei echten Personen-Nachrichten mit Frage/Handlungsbedarf einen Entwurf vorschlagen.
    - Bestehende falsch klassifizierte Newsletter-Karten per einmaliger Aufräum-Aktion („Bulk-Dismiss für Newsletter / FYI-Karten“ in `Prepared for you`) leicht aufräumbar machen.
  - **Done when:**
    - `pytest`: Newsletter mit `List-Unsubscribe` / `noreply@` / Score < 35 landet in der Inbox als `FYI`, erzeugt aber **0** Karten in `Prepared for you`.
    - Echte Personen-Mail mit Frage (Score ≥ 40) erzeugt weiterhin eine saubere Karte.

- [x] **T28.2 Korrekte Card-Klassifizierung (kein falsches `Invoice`-Label auf Newslettern)**
  - **Problem:** In `Prepared for you` zeigte die Newsletter-Karte (`HILLS Eyewear`) im Kartenkörper das Label `Invoice` + `Extracted details` (`thread`, `provider_message_id`), obwohl es gar keine Rechnung war.
  - **Dateien:** `ui/pages/ready.js`, `brain/src/tandem_brain/connectors/composio.py`, `brain/src/tandem_brain/cards/__init__.py`
  - **Do:**
    - `Invoice`-Badge und Rechnungs-Extraktionsbox nur anzeigen, wenn tatsächlich eine Rechnung/Betrag/Fälligkeit erkannt wurde (`kind == "invoice"` oder echte Rechnungsfelder vorhanden).
    - Technische IDs (`provider_message_id`, `gmail:ca_...`) aus dem Hauptbereich entfernen oder einklappbar unter „Details“ verstecken.
  - **Done when:**
    - `pytest` + Playwright-Check: Normale E-Mail-Karten zeigen keinen `Invoice`-Abschnitt und keine rohen Provider-IDs.

- [x] **T28.3 Echte Score-Begründung in der Inbox-Kontextspalte (keine statischen Platzhalter)**
  - **Problem:** In der rechten Inbox-Spalte (`WHY THIS SCORE · DETERMINISTIC`) standen bei einem Indeed-Job-Newsletter harte Beispielzeilen (`Contains direct question (+15)`, `Time-sensitive deadline keyword (+25)`, `Matches project 'Second Brain' (+30)` → `70 → Priority`), die nicht zum echten Score der Mail passten.
  - **Dateien:** `ui/pages/inbox.js`, `brain/src/tandem_brain/triage/`, `brain/src/tandem_brain/connectors/composio.py`
  - **Do:**
    - Die echten Scoring-Gründe (`reasons: [{ label, delta }]`) beim Triage-Scoring pro Thread im Store speichern.
    - `ui/pages/inbox.js` rendert ausschließlich die gespeicherten Gründe und den echten Gesamtscore des ausgewählten Threads (oder „Noch nicht bewertet“).
  - **Done when:**
    - `pytest` + Live-Test in `Tandem.app`: Verschiedene Mails in der Inbox zeigen jeweils ihre individuellen, nachvollziehbaren Score-Faktoren.
