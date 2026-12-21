"""Office & PDF document creation, reading, previewing and workspace search (Phase 7 M33).

Supports real on-disk `.pdf`, `.docx`, `.xlsx` and `.pptx` generation inside project folders
(default `<project>/deliverables/YYYY-MM-DD-<slug>.<ext>`), structured extraction for the
native continuous-scroll in-app viewer (`files.preview`), and full-text search across project files.

Security invariants:
- Every write is strictly confined below the resolved project root (`below(...)`).
- `sources/` is always read-only (`ReadOnly(sb).locks(target)`).
"""

from __future__ import annotations

from datetime import date
import os
from pathlib import Path
import re
import subprocess
from typing import Any

from tandem_brain.errors import CommandError
from tandem_brain.folders import ReadOnly, below, in_read_only
from tandem_brain.store import Store

DOC_KINDS = {".pdf": "pdf", ".docx": "docx", ".xlsx": "xlsx", ".pptx": "pptx"}
TEXT_SEARCH_EXTS = {".md", ".markdown", ".txt", ".py", ".js", ".mjs", ".ts", ".json", ".yaml", ".yml", ".csv", ".html", ".css", ".sql"}


def _slug(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return s[:64] or "dokument"


def _fmt_bytes(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.0f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _resolve_projects_root(store: Store, home: Path | None) -> tuple[Path, dict[str, Any] | None]:
    sb = store.settings_get().get("secondBrain")
    if isinstance(sb, str) and sb.strip():
        sb = {"root": sb.strip(), "projects": sb.strip()}
    if not isinstance(sb, dict) or not str(sb.get("root") or "").strip():
        if home is not None:
            try:
                from tandem_brain.workspace import load as load_workspace
                sb = load_workspace(home).second_brain
            except Exception:
                sb = None
    if isinstance(sb, dict):
        raw = str(sb.get("projects") or sb.get("root") or "").strip()
        if raw:
            p = Path(raw).expanduser().resolve()
            if p.is_dir():
                return p, sb
    if home is not None:
        fallback = (Path(home).expanduser().resolve() / "Projekte")
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback, sb if isinstance(sb, dict) else None
    raise CommandError("not_ready", "Second Brain projects folder is not configured")


def _resolve_project(store: Store, home: Path | None, project_ref: str) -> tuple[str, str, Path, dict[str, Any] | None]:
    root, sb = _resolve_projects_root(store, home)
    ref = str(project_ref or "").strip()
    if not ref:
        raise CommandError("bad_args", "project is required")
    rows = store.read({"entity": "project"})
    found = next(
        (r for r in rows if r.get("id") == ref or str(r.get("name") or "").casefold() == ref.casefold()),
        None,
    )
    if found:
        pid = str(found["id"])
        pname = str(found.get("name") or pid)
    else:
        if any(c in ref for c in ("/", "\\", "..")) or ref in {".", ".."}:
            raise CommandError("bad_args", f"Invalid project reference: {ref}")
        pid = _slug(ref)
        pname = ref
        store.apply(
            {"entity": "project", "op": "insert", "data": {"id": pid, "name": pname, "mono": pname[:2].upper(), "kw": [pname], "agent": None}},
            by="agent",
        )
    proj_dir = (root / pname).resolve()
    if below(proj_dir, root) is None:
        raise CommandError("scope_denied", "Project directory must stay inside projects root")
    proj_dir.mkdir(parents=True, exist_ok=True)
    return pid, pname, proj_dir, sb


def _prepare_output_path(
    proj_dir: Path,
    sb: dict[str, Any] | None,
    title: str,
    ext: str,
    rel_path: str | None = None,
) -> tuple[Path, str]:
    if rel_path and str(rel_path).strip():
        clean = str(rel_path).strip().lstrip("/")
        if ".." in Path(clean).parts:
            raise CommandError("scope_denied", "Path must not contain '..'")
        if not clean.lower().endswith(ext):
            clean = clean + ext
    else:
        clean = f"deliverables/{date.today().isoformat()}-{_slug(title)}{ext}"
    target = (proj_dir / clean).resolve()
    if below(target, proj_dir) is None:
        raise CommandError("scope_denied", "Output file must stay inside the project directory")
    if in_read_only(clean) or (sb and ReadOnly(sb).locks(target)):
        raise CommandError("read_only", "sources/ is read-only — save deliverables under deliverables/ or research/")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target, target.relative_to(proj_dir).as_posix()


def _register_project_file(store: Store, project_id: str, rel_path: str, kind: str, summary_text: str) -> None:
    parts = rel_path.split("/")
    if len(parts) > 1:
        acc = ""
        for folder in parts[:-1]:
            acc += folder + "/"
            dir_id = f"{project_id}:{acc}"
            if not store.read({"entity": "project_file", "id": dir_id}):
                store.apply({
                    "entity": "project_file", "op": "insert",
                    "data": {"id": dir_id, "project": project_id, "path": acc, "k": "dir", "t": None, "lock": in_read_only(acc)},
                }, by="agent")
    file_id = f"{project_id}:{rel_path}"
    data = {"id": file_id, "project": project_id, "path": rel_path, "k": kind, "t": summary_text[:16000], "lock": in_read_only(rel_path)}
    if store.read({"entity": "project_file", "id": file_id}):
        store.apply({"entity": "project_file", "op": "update", "id": file_id, "data": {"k": kind, "t": summary_text[:16000]}}, by="agent")
    else:
        store.apply({"entity": "project_file", "op": "insert", "data": data}, by="agent")


def _normalize_sections(sections: Any, fallback_body: str = "") -> list[dict[str, Any]]:
    if isinstance(sections, list) and sections:
        out = []
        for s in sections:
            if isinstance(s, dict):
                out.append(s)
            elif isinstance(s, str) and s.strip():
                out.append({"heading": "", "body": s.strip()})
        if out:
            return out
    return [{"heading": "Übersicht", "body": fallback_body or "Erstellt mit Tandem."}]


def create_pdf(
    store: Store,
    home: Path | None,
    *,
    project: str,
    title: str,
    subtitle: str = "",
    sections: list[dict[str, Any]] | None = None,
    path: str | None = None,
) -> dict[str, Any]:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    pid, pname, proj_dir, sb = _resolve_project(store, home, project)
    target, rel = _prepare_output_path(proj_dir, sb, title, ".pdf", path)
    sec_list = _normalize_sections(sections, subtitle)

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("TandemTitle", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=19, leading=24, textColor=colors.HexColor("#111827"), spaceAfter=4)
    sub_style = ParagraphStyle("TandemSub", parent=styles["Normal"], fontName="Helvetica", fontSize=10.5, leading=14, textColor=colors.HexColor("#4B5563"), spaceAfter=14)
    h2_style = ParagraphStyle("TandemH2", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=13, leading=17, textColor=colors.HexColor("#111827"), spaceBefore=12, spaceAfter=6)
    body_style = ParagraphStyle("TandemBody", parent=styles["Normal"], fontName="Helvetica", fontSize=10, leading=15, textColor=colors.HexColor("#1F2937"), spaceAfter=6)
    bullet_style = ParagraphStyle("TandemBullet", parent=body_style, leftIndent=14, bulletIndent=4, spaceAfter=3)

    def _safe(text: Any) -> str:
        return (
            str(text or "")
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\n", "<br/>")
        )

    story: list[Any] = [Paragraph(_safe(title), title_style)]
    if subtitle:
        story.append(Paragraph(_safe(subtitle), sub_style))
    story.append(Paragraph(_safe(f"{pname} · {date.today().isoformat()}"), sub_style))

    plain_chunks = [title, subtitle]
    for sec in sec_list:
        heading = str(sec.get("heading") or sec.get("title") or "").strip()
        if heading:
            story.append(Paragraph(_safe(heading), h2_style))
            plain_chunks.append(heading)
        body = str(sec.get("body") or sec.get("text") or "").strip()
        if body:
            for para in body.split("\n\n"):
                if para.strip():
                    story.append(Paragraph(_safe(para.strip()), body_style))
                    plain_chunks.append(para.strip())
        bullets = sec.get("bullets") or []
        if isinstance(bullets, list):
            for b in bullets:
                if str(b).strip():
                    story.append(Paragraph(_safe(b), bullet_style, bulletText="•"))
                    plain_chunks.append(f"- {b}")
        table = sec.get("table")
        if isinstance(table, list) and table and isinstance(table[0], list):
            tdata = [[_safe(cell) for cell in row] for row in table]
            tbl = Table(tdata, repeatRows=1)
            tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F3F4F6")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#111827")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#D1D5DB")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]))
            story.append(Spacer(1, 4))
            story.append(tbl)
            story.append(Spacer(1, 8))

    def _footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#6B7280"))
        canvas.drawString(20 * mm, 12 * mm, f"{pname} · {title[:48]}")
        canvas.drawRightString(A4[0] - 20 * mm, 12 * mm, f"Seite {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(str(target), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=20 * mm, bottomMargin=20 * mm, title=title)
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)

    preview = preview_file(store, home, pid, rel)
    _register_project_file(store, pid, rel, "pdf", "\n".join(c for c in plain_chunks if c))
    return _doc_result(pid, pname, target, rel, "pdf", title, preview)


def create_docx(
    store: Store,
    home: Path | None,
    *,
    project: str,
    title: str,
    subtitle: str = "",
    sections: list[dict[str, Any]] | None = None,
    path: str | None = None,
) -> dict[str, Any]:
    from docx import Document

    pid, pname, proj_dir, sb = _resolve_project(store, home, project)
    target, rel = _prepare_output_path(proj_dir, sb, title, ".docx", path)
    sec_list = _normalize_sections(sections, subtitle)

    doc = Document()
    doc.add_heading(title, level=0)
    if subtitle:
        doc.add_paragraph(subtitle)
    plain_chunks = [title, subtitle]

    for sec in sec_list:
        heading = str(sec.get("heading") or sec.get("title") or "").strip()
        if heading:
            doc.add_heading(heading, level=1)
            plain_chunks.append(heading)
        body = str(sec.get("body") or sec.get("text") or "").strip()
        if body:
            for para in body.split("\n\n"):
                if para.strip():
                    doc.add_paragraph(para.strip())
                    plain_chunks.append(para.strip())
        bullets = sec.get("bullets") or []
        if isinstance(bullets, list):
            for b in bullets:
                if str(b).strip():
                    doc.add_paragraph(str(b).strip(), style="List Bullet")
                    plain_chunks.append(f"- {b}")
        table = sec.get("table")
        if isinstance(table, list) and table and isinstance(table[0], list):
            cols = max(len(r) for r in table)
            t = doc.add_table(rows=len(table), cols=cols)
            for r_idx, row in enumerate(table):
                for c_idx, val in enumerate(row):
                    t.cell(r_idx, c_idx).text = str(val if val is not None else "")

    doc.save(str(target))
    preview = preview_file(store, home, pid, rel)
    _register_project_file(store, pid, rel, "docx", "\n".join(c for c in plain_chunks if c))
    return _doc_result(pid, pname, target, rel, "docx", title, preview)


def create_xlsx(
    store: Store,
    home: Path | None,
    *,
    project: str,
    title: str,
    sheets: list[dict[str, Any]],
    path: str | None = None,
) -> dict[str, Any]:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    pid, pname, proj_dir, sb = _resolve_project(store, home, project)
    target, rel = _prepare_output_path(proj_dir, sb, title, ".xlsx", path)

    if not isinstance(sheets, list) or not sheets:
        raise CommandError("bad_args", "sheets must be a non-empty list")

    wb = Workbook()
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    plain_chunks = [title]

    for idx, spec in enumerate(sheets):
        if not isinstance(spec, dict):
            continue
        sheet_name = str(spec.get("name") or f"Sheet{idx + 1}")[:31]
        ws = wb.active if idx == 0 else wb.create_sheet(title=sheet_name)
        ws.title = sheet_name
        plain_chunks.append(f"Sheet: {sheet_name}")

        columns = spec.get("columns") or []
        rows = spec.get("rows") or []
        row_offset = 1
        if isinstance(columns, list) and columns:
            for c_idx, col in enumerate(columns, start=1):
                cell = ws.cell(row=1, column=c_idx, value=col)
                cell.fill = header_fill
                cell.font = header_font
            row_offset = 2
            plain_chunks.append(" | ".join(str(c) for c in columns))

        for r_idx, row in enumerate(rows, start=row_offset):
            if not isinstance(row, list):
                continue
            for c_idx, val in enumerate(row, start=1):
                ws.cell(row=r_idx, column=c_idx, value=val)
            plain_chunks.append(" | ".join(str(v) for v in row))

        for col_cells in ws.columns:
            max_len = max((len(str(c.value or "")) for c in col_cells), default=8)
            col_letter = get_column_letter(col_cells[0].column)
            ws.column_dimensions[col_letter].width = min(44, max(12, max_len + 3))

    wb.save(str(target))
    preview = preview_file(store, home, pid, rel)
    _register_project_file(store, pid, rel, "xlsx", "\n".join(plain_chunks))
    return _doc_result(pid, pname, target, rel, "xlsx", title, preview)


def create_pptx(
    store: Store,
    home: Path | None,
    *,
    project: str,
    title: str,
    slides: list[dict[str, Any]],
    theme: str = "dark",
    path: str | None = None,
) -> dict[str, Any]:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    pid, pname, proj_dir, sb = _resolve_project(store, home, project)
    target, rel = _prepare_output_path(proj_dir, sb, title, ".pptx", path)

    if not isinstance(slides, list) or not slides:
        raise CommandError("bad_args", "slides must be a non-empty list")

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    is_dark = str(theme or "dark").lower() != "light"
    bg_rgb = RGBColor(0x0D, 0x0F, 0x16) if is_dark else RGBColor(0xFA, 0xFA, 0xFA)
    fg_rgb = RGBColor(0xF3, 0xF4, 0xF6) if is_dark else RGBColor(0x11, 0x18, 0x27)
    sub_rgb = RGBColor(0x9C, 0xA3, 0xAF) if is_dark else RGBColor(0x4B, 0x55, 0x63)
    accent_rgb = RGBColor(0xF5, 0x9E, 0x0B)

    plain_chunks = [title]

    for idx, spec in enumerate(slides, start=1):
        if not isinstance(spec, dict):
            continue
        slide = prs.slides.add_slide(blank)
        fill = slide.background.fill
        fill.solid()
        fill.fore_color.rgb = bg_rgb

        eyebrow = str(spec.get("eyebrow") or f"{pname.upper()} · FOLIE {idx}/{len(slides)}")
        stitle = str(spec.get("title") or title)
        subtitle = str(spec.get("subtitle") or "")
        bullets = spec.get("bullets") or []
        notes = str(spec.get("notes") or "")

        eb_box = slide.shapes.add_textbox(Inches(0.8), Inches(0.55), Inches(11.7), Inches(0.4))
        eb_tf = eb_box.text_frame
        eb_p = eb_tf.paragraphs[0]
        eb_p.text = eyebrow
        eb_p.font.size = Pt(11)
        eb_p.font.bold = True
        eb_p.font.color.rgb = accent_rgb

        t_box = slide.shapes.add_textbox(Inches(0.8), Inches(1.0), Inches(11.7), Inches(1.1))
        t_tf = t_box.text_frame
        t_tf.word_wrap = True
        t_p = t_tf.paragraphs[0]
        t_p.text = stitle
        t_p.font.size = Pt(34 if idx == 1 else 28)
        t_p.font.bold = True
        t_p.font.color.rgb = fg_rgb

        top_y = 2.15
        if subtitle:
            s_box = slide.shapes.add_textbox(Inches(0.8), Inches(top_y), Inches(11.5), Inches(0.8))
            s_tf = s_box.text_frame
            s_tf.word_wrap = True
            s_p = s_tf.paragraphs[0]
            s_p.text = subtitle
            s_p.font.size = Pt(17)
            s_p.font.color.rgb = sub_rgb
            top_y += 0.85

        if isinstance(bullets, list) and bullets:
            b_box = slide.shapes.add_textbox(Inches(0.8), Inches(top_y), Inches(11.5), Inches(4.2))
            b_tf = b_box.text_frame
            b_tf.word_wrap = True
            for bi, item in enumerate(bullets):
                p = b_tf.paragraphs[0] if bi == 0 else b_tf.add_paragraph()
                p.text = f"•  {item}"
                p.font.size = Pt(18)
                p.font.color.rgb = fg_rgb
                p.space_after = Pt(10)

        if notes:
            slide.notes_slide.notes_text_frame.text = notes

        plain_chunks.append(f"Slide {idx}: {stitle}")
        for item in bullets:
            plain_chunks.append(f"- {item}")

    prs.save(str(target))
    preview = preview_file(store, home, pid, rel)
    _register_project_file(store, pid, rel, "pptx", "\n".join(plain_chunks))
    return _doc_result(pid, pname, target, rel, "pptx", title, preview)


def _doc_result(
    project_id: str,
    project_name: str,
    target: Path,
    rel: str,
    kind: str,
    title: str,
    preview: dict[str, Any],
) -> dict[str, Any]:
    size = target.stat().st_size if target.exists() else 0
    return {
        "ok": True,
        "kind": kind,
        "title": title,
        "name": target.name,
        "project": project_id,
        "projectName": project_name,
        "relPath": rel,
        "diskPath": str(target),
        "sizeBytes": size,
        "sizeLabel": _fmt_bytes(size),
        "card": {
            "kind": "document",
            "docKind": kind,
            "title": title,
            "name": target.name,
            "project": project_id,
            "projectName": project_name,
            "path": rel,
            "sizeLabel": _fmt_bytes(size),
            "preview": preview,
        },
    }


def _extract_document(target: Path) -> dict[str, Any]:
    ext = target.suffix.lower()
    size = target.stat().st_size
    base: dict[str, Any] = {
        "kind": DOC_KINDS.get(ext, "text"),
        "name": target.name,
        "sizeBytes": size,
        "sizeLabel": _fmt_bytes(size),
    }
    if ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(str(target))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
            pages.append({
                "page": idx,
                "heading": lines[0][:90] if lines else f"Seite {idx}",
                "text": txt,
            })
        base["pageCount"] = len(pages)
        base["pages"] = pages
        base["text"] = "\n\n".join(p["text"] for p in pages)
        return base

    if ext == ".docx":
        from docx import Document
        doc = Document(str(target))
        blocks = []
        for p in doc.paragraphs:
            t = p.text.strip()
            if not t:
                continue
            style_name = (p.style.name if p.style else "") or ""
            blocks.append({"type": "heading" if "Heading" in style_name or style_name == "Title" else "paragraph", "style": style_name, "text": t})
        tables = []
        for tbl in doc.tables:
            rows = [[c.text.strip() for c in r.cells] for r in tbl.rows]
            if rows:
                tables.append(rows)
        # Group into natural readable pages (~18 blocks per page) so continuous scroll shows clean page separators
        pages = []
        if blocks:
            chunk = 18
            for pi in range(0, len(blocks), chunk):
                slice_b = blocks[pi:pi + chunk]
                pages.append({
                    "page": len(pages) + 1,
                    "heading": next((b["text"] for b in slice_b if b["type"] == "heading"), f"Abschnitt {len(pages) + 1}"),
                    "blocks": slice_b,
                    "text": "\n".join(b["text"] for b in slice_b),
                    "tables": tables if pi == 0 else [],
                })
        else:
            pages.append({"page": 1, "heading": target.stem, "blocks": [], "text": "", "tables": tables})
        base["pageCount"] = len(pages)
        base["pages"] = pages
        base["tables"] = tables
        base["text"] = "\n\n".join(b["text"] for b in blocks)
        return base

    if ext == ".xlsx":
        from openpyxl import load_workbook
        wb_f = load_workbook(str(target), data_only=False)
        wb_v = load_workbook(str(target), data_only=True)
        sheets = []
        text_parts = []
        for sname in wb_f.sheetnames:
            ws_f = wb_f[sname]
            ws_v = wb_v[sname]
            rows_data = []
            formulas: dict[str, str] = {}
            max_r = min(ws_f.max_row or 0, 200)
            max_c = min(ws_f.max_column or 0, 26)
            for r in range(1, max_r + 1):
                row_vals = []
                for c in range(1, max_c + 1):
                    raw_f = ws_f.cell(row=r, column=c).value
                    raw_v = ws_v.cell(row=r, column=c).value
                    if isinstance(raw_f, str) and raw_f.startswith("="):
                        coord = ws_f.cell(row=r, column=c).coordinate
                        formulas[coord] = raw_f
                        display = raw_v if raw_v is not None else raw_f
                    else:
                        display = raw_f
                    row_vals.append("" if display is None else str(display))
                if any(v != "" for v in row_vals):
                    rows_data.append(row_vals)
            sheets.append({"name": sname, "rows": rows_data, "formulas": formulas, "rowCount": len(rows_data)})
            text_parts.append(f"[{sname}]\n" + "\n".join(" | ".join(r) for r in rows_data[:40]))
        base["sheetCount"] = len(sheets)
        base["sheets"] = sheets
        base["text"] = "\n\n".join(text_parts)
        return base

    if ext == ".pptx":
        from pptx import Presentation
        prs = Presentation(str(target))
        slides = []
        text_parts = []
        for idx, slide in enumerate(prs.slides, start=1):
            texts: list[str] = []
            for shape in slide.shapes:
                if shape.has_text_frame:
                    for p in shape.text_frame.paragraphs:
                        t = p.text.strip()
                        if t:
                            texts.append(t)
                elif shape.has_table:
                    for r in shape.table.rows:
                        row_t = " | ".join(c.text.strip() for c in r.cells)
                        if row_t.strip(" |"):
                            texts.append(row_t)
            notes = ""
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                notes = slide.notes_slide.notes_text_frame.text.strip()
            eyebrow = texts[0] if len(texts) > 2 and len(texts[0]) < 60 and "·" in texts[0] else ""
            rest = texts[1:] if eyebrow else texts
            stitle = rest[0] if rest else f"Folie {idx}"
            bullets = rest[1:] if len(rest) > 1 else []
            slides.append({
                "index": idx,
                "eyebrow": eyebrow,
                "title": stitle,
                "bullets": bullets,
                "notes": notes,
            })
            text_parts.append(f"Folie {idx}: {stitle}\n" + "\n".join(bullets))
        base["slideCount"] = len(slides)
        base["slides"] = slides
        base["text"] = "\n\n".join(text_parts)
        return base

    # Fallback plain text
    txt = target.read_text(encoding="utf-8", errors="replace")[:64_000]
    base["text"] = txt
    return base


def read_document(store: Store, home: Path | None, *, path: str, project: str | None = None) -> dict[str, Any]:
    raw_path = str(path or "").strip()
    if not raw_path:
        raise CommandError("bad_args", "path is required")
    if project:
        pid, pname, proj_dir, _sb = _resolve_project(store, home, project)
        target = (proj_dir / raw_path.lstrip("/")).resolve()
        if below(target, proj_dir) is None:
            raise CommandError("scope_denied", "Path must stay inside the project directory")
    else:
        root, _sb = _resolve_projects_root(store, home)
        candidate = Path(raw_path).expanduser()
        target = candidate.resolve() if candidate.is_absolute() else (root / raw_path.lstrip("/")).resolve()
        if below(target, root) is None and (home is None or below(target, Path(home).expanduser().resolve()) is None):
            raise CommandError("scope_denied", "Path must stay inside your Tandem workspace or projects root")
        pid, pname = "", ""
    if not target.is_file():
        raise CommandError("not_found", f"File not found: {raw_path}")
    extracted = _extract_document(target)
    return {
        "ok": True,
        "project": pid,
        "projectName": pname,
        "path": raw_path,
        **extracted,
    }


def preview_file(store: Store, home: Path | None, project: str, rel_path: str) -> dict[str, Any]:
    pid, pname, proj_dir, _sb = _resolve_project(store, home, project)
    clean = str(rel_path or "").strip().lstrip("/")
    if not clean or ".." in Path(clean).parts:
        raise CommandError("bad_args", "Valid relative file path is required")
    target = (proj_dir / clean).resolve()
    if below(target, proj_dir) is None:
        raise CommandError("scope_denied", "File must stay inside the project directory")
    if not target.is_file():
        raise CommandError("not_found", f"File not found: {clean}")
    extracted = _extract_document(target)
    return {
        "ok": True,
        "project": pid,
        "projectName": pname,
        "path": target.relative_to(proj_dir).as_posix(),
        "diskPath": str(target),
        **extracted,
    }


def open_file_on_mac(store: Store, home: Path | None, project: str, rel_path: str) -> dict[str, Any]:
    pid, pname, proj_dir, _sb = _resolve_project(store, home, project)
    clean = str(rel_path or "").strip().lstrip("/")
    if not clean or ".." in Path(clean).parts:
        raise CommandError("bad_args", "Valid relative file path is required")
    target = (proj_dir / clean).resolve()
    if below(target, proj_dir) is None:
        raise CommandError("scope_denied", "File must stay inside the project directory")
    if not target.exists():
        raise CommandError("not_found", f"File not found: {clean}")
    proc = subprocess.run(["open", str(target)], capture_output=True, text=True, timeout=10)
    if proc.returncode != 0:
        raise CommandError("open_failed", proc.stderr.strip() or f"Could not open {target.name}")
    return {"ok": True, "project": pid, "projectName": pname, "path": clean}


def search_files(
    store: Store,
    home: Path | None,
    *,
    query: str,
    project: str | None = None,
    limit: int = 20,
) -> dict[str, Any]:
    q = str(query or "").strip()
    if not q:
        raise CommandError("bad_args", "query is required")
    q_low = q.casefold()
    cap = max(1, min(50, int(limit or 20)))

    roots: list[tuple[str, str, Path]] = []
    if project:
        pid, pname, proj_dir, _sb = _resolve_project(store, home, project)
        roots.append((pid, pname, proj_dir))
    else:
        proj_root, _sb = _resolve_projects_root(store, home)
        for p in store.read({"entity": "project"}):
            pname = str(p.get("name") or "")
            if not pname:
                continue
            pdir = (proj_root / pname).resolve()
            if below(pdir, proj_root) is not None and pdir.is_dir():
                roots.append((str(p["id"]), pname, pdir))

    hits: list[dict[str, Any]] = []
    skip_dirs = {".git", "node_modules", "__pycache__", ".venv"}

    for pid, pname, pdir in roots:
        for dirpath, dirs, filenames in os.walk(pdir):
            dirs[:] = [d for d in dirs if d not in skip_dirs and not d.startswith(".")]
            cur = Path(dirpath)
            for fname in filenames:
                if fname.startswith("."):
                    continue
                fpath = cur / fname
                ext = fpath.suffix.lower()
                if ext not in TEXT_SEARCH_EXTS and ext not in DOC_KINDS:
                    continue
                rel = fpath.relative_to(pdir).as_posix()
                try:
                    if ext in DOC_KINDS:
                        if fpath.stat().st_size > 15 * 1024 * 1024:
                            continue
                        content = str(_extract_document(fpath).get("text") or "")
                    else:
                        if fpath.stat().st_size > 2 * 1024 * 1024:
                            continue
                        content = fpath.read_text(encoding="utf-8", errors="replace")
                except Exception:
                    continue
                idx = content.casefold().find(q_low)
                if idx < 0 and q_low not in fname.casefold():
                    continue
                if idx >= 0:
                    start = max(0, idx - 80)
                    end = min(len(content), idx + len(q) + 120)
                    snippet = re.sub(r"\s+", " ", content[start:end]).strip()
                else:
                    snippet = re.sub(r"\s+", " ", content[:160]).strip()
                hits.append({
                    "project": pid,
                    "projectName": pname,
                    "path": rel,
                    "kind": DOC_KINDS.get(ext, "text"),
                    "snippet": snippet,
                })
                if len(hits) >= cap:
                    return {"query": q, "count": len(hits), "matches": hits}
    return {"query": q, "count": len(hits), "matches": hits}
