# M33 · Dokumente (PDF, DOCX, XLSX, PPTX), Chat-Anzeige & Projekt-Workspace

**Ziel:** Tandem kann vollwertige **PDF-, DOCX-, XLSX- und PPTX-Dateien** sowohl **lesen** als auch **erstellen**, speichert sie automatisch ordentlich im passenden **Projektordner** ab (ohne jemals `sources/` zu verändern) und zeigt sie im **Tandem-Chat** mit klarer, interaktiver Vorschau an. Zusätzlich kommen Worktree-Diff/Merge-UI und Second-Brain-Volltextsuche dazu.

> **Interaktives Design-Mockup:** Siehe [m33-documents-preview.html](m33-documents-preview.html) für 3 konkrete Darstellungs-Optionen im Tandem-Chat, Stage-Vorschau (inkl. Folien-Karussell für PPTX & Tabellen-Ansicht für XLSX) und Projektordner-Ablage.

---

## Tickets

### [x] T33.1 · Dokument-Erstellungs- & Lese-Tools (`doc.create_pdf`, `doc.create_docx`, `doc.create_xlsx`, `doc.create_pptx`, `doc.read`)
- **Dateien:** `brain/src/tandem_brain/tools/documents.py` (neu), `brain/src/tandem_brain/tools/schemas/doc.*.json` (neu), `brain/src/tandem_brain/tools/registry.py`, `brain/pyproject.toml`
- **Aufgabe:**
  - **Lesen (`doc.read`):** Extrahiert Text, Tabellen, Folien und Metadaten aus `.pdf` (`pypdf`/`pymupdf`), `.docx` (`python-docx`), `.xlsx` (`openpyxl`) und `.pptx` (`python-pptx`) innerhalb des erlaubten Agent-Scopes.
  - **Erstellen & im Projektordner speichern:**
    - `doc.create_pdf`: Sauberes Layout (Titel, Abschnitte, Tabellen, Aufzählungen, Kopf-/Fußzeile, Seitenzahlen) via HTML→PDF oder ReportLab/WeasyPrint.
    - `doc.create_docx`: Strukturierte Word-Dokumente (Überschriften, Absätze, Tabellen, Callouts) via `python-docx`.
    - `doc.create_xlsx`: Mehrere Tabellenblätter, echte Excel-Formeln (`=SUM(...)`, `=AVERAGE(...)`), Spaltenbreiten, Zahlen-/Währungsformate und Header-Styling via `openpyxl`.
    - `doc.create_pptx`: Professionelle Präsentationen (Titelfolie, Inhaltsfolien, Bullet-Layouts, 2-Spalten-Vergleiche, KPI-Karten, Tabellen, Speaker Notes) via `python-pptx` (inkl. optionaler PNG-Thumbnails pro Folie für die Vorschau).
  - **Speicherort-Konvention:**
    - Standardmäßig in `<Projektordner>/deliverables/` (bzw. `<Projektordner>/research/`, je nach Scope) mit sauberem Dateinamen `YYYY-MM-DD-<titel>.<ext>`.
    - Strikte `below(...)`- & `ReadOnly` (`sources/`)-Prüfung — niemals außerhalb des erlaubten Projektordners schreiben.
    - Jedes Tool liefert ein einheitliches **Artifact-Payload** zurück (`path`, `project`, `kind`, `title`, `sizeBytes`, `summary`, `pages`/`slides`/`sheets`, `previewData`), das direkt als Chat-Karte gerendert wird.
- **Akzeptanzkriterien:**
  - Alle 4 Dateitypen (`PDF`, `DOCX`, `XLSX`, `PPTX`) werden real auf der Festplatte im Ziel-Projektordner erzeugt, sind in macOS Vorschau / Word / Excel / PowerPoint / Keynote fehlerfrei öffenbar und lassen sich mit `doc.read` wieder sauber auslesen.

### [x] T33.2 · Visuelle Datei-Karten im Tandem-Chat (Option A) & nativ scrollbarer In-App-Viewer
- **Dateien:** `ui/pages/chat.js`, `ui/pages/projects.js`, `ui/app.css`, `brain/src/tandem_brain/chat.py`, `brain/src/tandem_brain/main.py`
- **Aufgabe:**
  - Umsetzung von **Option A** im exakten **Tandem Geist-Dark-Style** (abgestimmt über [m33-documents-preview.html](m33-documents-preview.html)):
    - **Kein Typ-Filter im Chat-Header** (Chat-Header bleibt unverändert mit `Zugriff`, `@Agent`, `Browser`, `+ New agent`, `Neuer Chat`).
    - **Inline-Datei-Karte im Chat:** Typ-Badge (`PDF` rot, `DOCX` blau, `XLSX` grün, `PPTX` orange), Dateiname, Projektordner-Pfad und **nativ durchscrollbare, ruhige Tandem-Dark-Vorschau**:
      - **PDF, Word (DOCX) & PowerPoint (PPTX):** Alle Seiten/Folien liegen untereinander in einem nativen Scroll-Container — man scrollt einfach flüssig von Seite 1 bis Seite N (bzw. Folie 1 bis N), ohne Seiten-Buttons umschalten zu müssen.
      - **XLSX:** Mini-Tabelle mit Tabellenblatt-Tabs und Summen-/Formel-Anzeige.
    - **Aktionen direkt auf der Karte:**
      1. **Vorschau** (öffnet den großen Stage-Document-Viewer: ebenfalls **durchgängig nativ scrollbare** Seiten/Folien, startet im ruhigen **Tandem Dark Reader**, optional umschaltbar auf **Druck-A4**, Zoom `85–120 %`, linke Gliederungsleiste springt sanft zur Stelle),
      2. **Im Projekt** (springt in `Projekte → <Projekt>/deliverables/` und öffnet die Datei dort direkt),
      3. **Auf Mac öffnen ↗** (öffnet Originaldatei in Vorschau / Word / Excel / PowerPoint / Keynote),
      4. **Überarbeiten** (füllt das Chat-Feld mit Kontext auf genau diese Datei).
    - **Direkter, durchgängig scrollbarer In-App-Viewer auch auf der Seite `Projekte` (`ui/pages/projects.js`):**
      - Klickt man links im Projektbaum (`context/`, `sources/`, `research/`, `deliverables/`) auf eine `.pptx`, `.pdf`, `.docx` oder `.xlsx`, öffnen sich **alle Seiten / Folien direkt untereinander zum flüssigen Durchscrollen** im rechten Bereich (inkl. `Tandem Dark | Druck-A4`, `Use as agent context`, `Synced to disk`; bei XLSX mit Sheet-Tabs + Formel-Leiste `fx`).
      - Alle Datei-Badges (`MD`, `PDF`, `DOCX`, `PPTX`, `XLSX`) sitzen links bündig mit sauberem Ellipsis ohne 2-Zeilen-Umbruch.
  - Bridge-Commands `files.preview` (liefert gerenderte Seiten-/Folien-/Tabellen-Vorschau für PDF/DOCX/XLSX/PPTX) & `files.reveal`.
- **Akzeptanzkriterien:**
  - Nach *„Erstelle eine 5-Folien-Präsentation zu meinem Projekt BMV Weichs als PPTX“* erscheint die Datei im Ordner `Projekte/BMV Weichs/deliverables/`, die Chat-Karte zeigt Folien-Vorschau + Aktionen, und der Stage-Viewer blättert flüssig durch alle 5 Folien.

### [x] T33.3 · Worktree-Diff & Merge-UI für Multi-Agent-Runs
- **Dateien:** `ui/core.js`, `ui/pages/chat.js`, `brain/src/tandem_brain/main.py`
- **Aufgabe:**
  - Neues Bridge-Command `runs.merge_worktree` (mit Approval-Card / Bestätigung, prüft sauberen Ziel-Branch und führt Merge/Cherry-Pick aus).
  - Im Right-Pane (Run-Liste) und im Chat eines Worktree-Agenten erscheinen Buttons **Diff ansehen** (`runs.diff`), **Übernehmen (Merge)** und **Verwerfen** (`runs.discard_worktree`).
- **Akzeptanzkriterien:**
  - Änderungen eines isolierten Code-Agenten lassen sich visuell prüfen und per Klick übernehmen oder sauber entfernen.

### [x] T33.4 · Second-Brain-Volltextsuche (`workspace.search_files`) & Alltags-Bridges
- **Dateien:** `brain/src/tandem_brain/tools/registry.py`, `brain/src/tandem_brain/tools/schemas/workspace.search_files.json`
- **Aufgabe:**
  - `workspace.search_files(query, project?, extensions?)`: Durchsucht alle Projekte im Second Brain (Markdown, Text, PDF/DOCX-Textauszüge) schnell nach Stichworten und liefert Datei, Projekt und Treffer-Ausschnitt.
  - Optional (mit Freigabe): `clipboard.read` / `clipboard.write` für schnelle Übergabe zwischen Mac-Apps und Tandem.
- **Akzeptanzkriterien:**
  - Main-Agent findet Inhalte quer über alle 9 Projekte mit einem Tool-Aufruf.

---

## Verifikation
- `pytest tests/test_phase7_m33.py` (erstellt echte PDF, DOCX, XLSX, PPTX in `tmp_path`, liest sie zurück und verifiziert Formeln/Folien/Seiten + `sources/`-Sperre).
- Live Computer-Use-Test in `Tandem.app`: Erzeugung einer PPTX & XLSX in einem Test-Projekt, Prüfung der Chat-Karte & Stage-Vorschau.
