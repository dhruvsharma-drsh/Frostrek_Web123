"""
tools/gdocs_tool.py

Creates a professionally formatted .docx file in memory and returns it
as bytes. No Google API / extra OAuth scopes required — uses python-docx.

The .docx is then attached to the quotation email.

Public API
----------
build_quotation_docx(
    recipient_email, company_name, bot_name,
    contact_email, subject, sections
) -> bytes | None
"""
from __future__ import annotations

import io
import logging
from datetime import datetime
from typing import Any

logger = logging.getLogger(__name__)


def build_quotation_docx(
    *,
    recipient_email: str,
    company_name: str,
    bot_name: str,
    contact_email: str,
    subject: str,
    sections: list[dict[str, Any]],
) -> bytes | None:
    """
    Build a professionally styled Word (.docx) quotation document.
    Returns the raw bytes of the file, or None on failure.
    """
    try:
        from docx import Document
        from docx.shared import Pt, RGBColor, Inches, Cm
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.oxml.ns import qn
        from docx.oxml import OxmlElement
        import copy

        doc = Document()

        # ── Page margins ────────────────────────────────────────────────────
        for section in doc.sections:
            section.top_margin = Cm(2)
            section.bottom_margin = Cm(2)
            section.left_margin = Cm(2.5)
            section.right_margin = Cm(2.5)

        # ── Helper: add a shaded header block ───────────────────────────────
        def add_header_band():
            """Dark gradient-style header using a table with shading."""
            table = doc.add_table(rows=1, cols=1)
            table.style = "Table Grid"
            cell = table.cell(0, 0)

            # Apply dark background shading
            tc_pr = cell._tc.get_or_add_tcPr()
            shd = OxmlElement("w:shd")
            shd.set(qn("w:val"), "clear")
            shd.set(qn("w:color"), "auto")
            shd.set(qn("w:fill"), "1E3A5F")  # dark navy
            tc_pr.append(shd)

            # Remove border
            tc_borders = OxmlElement("w:tcBorders")
            for side in ("top", "left", "bottom", "right"):
                border = OxmlElement(f"w:{side}")
                border.set(qn("w:val"), "nil")
                tc_borders.append(border)
            tc_pr.append(tc_borders)

            cell.paragraphs[0].clear()

            # Company name
            p1 = cell.paragraphs[0]
            p1.paragraph_format.space_before = Pt(12)
            p1.paragraph_format.space_after = Pt(2)
            p1.paragraph_format.left_indent = Inches(0.15)
            r1 = p1.add_run(company_name)
            r1.bold = True
            r1.font.size = Pt(22)
            r1.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
            r1.font.name = "Calibri"

            # Subtitle
            p2 = cell.add_paragraph()
            p2.paragraph_format.space_before = Pt(2)
            p2.paragraph_format.space_after = Pt(2)
            p2.paragraph_format.left_indent = Inches(0.15)
            r2 = p2.add_run("Quotation & Proposal")
            r2.font.size = Pt(12)
            r2.font.color.rgb = RGBColor(0xBF, 0xDB, 0xFE)
            r2.font.name = "Calibri"

            # Meta line
            today = datetime.now().strftime("%B %d, %Y")
            p3 = cell.add_paragraph()
            p3.paragraph_format.space_before = Pt(10)
            p3.paragraph_format.space_after = Pt(12)
            p3.paragraph_format.left_indent = Inches(0.15)
            r3 = p3.add_run(f"Date: {today}   |   Prepared for: {recipient_email or 'Valued Client'}")
            r3.font.size = Pt(9)
            r3.font.color.rgb = RGBColor(0x93, 0xC5, 0xFD)
            r3.font.name = "Calibri"

        add_header_band()

        # Spacer
        sp = doc.add_paragraph()
        sp.paragraph_format.space_after = Pt(4)

        # ── Greeting paragraph ───────────────────────────────────────────────
        intro = doc.add_paragraph()
        intro.paragraph_format.space_after = Pt(8)
        r = intro.add_run(f"Dear {recipient_email or 'Valued Client'},")
        r.font.size = Pt(11)
        r.font.name = "Calibri"
        r.font.color.rgb = RGBColor(0x37, 0x41, 0x51)

        intro2 = doc.add_paragraph()
        intro2.paragraph_format.space_after = Pt(16)
        r2 = intro2.add_run(
            f"Thank you for your interest in {company_name}. "
            "Please find our detailed quotation and proposal below."
        )
        r2.font.size = Pt(11)
        r2.font.name = "Calibri"
        r2.font.color.rgb = RGBColor(0x37, 0x41, 0x51)

        # ── Sections ─────────────────────────────────────────────────────────
        def add_section_heading(text: str):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(14)
            p.paragraph_format.space_after = Pt(4)
            run = p.add_run(text.upper())
            run.bold = True
            run.font.size = Pt(11)
            run.font.name = "Calibri"
            run.font.color.rgb = RGBColor(0x11, 0x18, 0x27)

            # Bottom border on the paragraph
            pPr = p._p.get_or_add_pPr()
            pBdr = OxmlElement("w:pBdr")
            bottom = OxmlElement("w:bottom")
            bottom.set(qn("w:val"), "single")
            bottom.set(qn("w:sz"), "4")
            bottom.set(qn("w:space"), "1")
            bottom.set(qn("w:color"), "E5E7EB")
            pBdr.append(bottom)
            pPr.append(pBdr)

        def add_body_line(text: str):
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(3)
            run = p.add_run(text)
            run.font.size = Pt(11)
            run.font.name = "Calibri"
            run.font.color.rgb = RGBColor(0x37, 0x41, 0x51)

        def add_bullet_line(text: str):
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_before = Pt(1)
            p.paragraph_format.space_after = Pt(3)
            p.paragraph_format.left_indent = Inches(0.3)
            run = p.add_run(text.lstrip("•").strip())
            run.font.size = Pt(11)
            run.font.name = "Calibri"
            run.font.color.rgb = RGBColor(0x37, 0x41, 0x51)

        for sec in sections:
            heading = (sec.get("heading") or "").strip()
            lines: list[str] = sec.get("lines") or []
            if heading:
                add_section_heading(heading)
            for line in lines:
                stripped = (line or "").strip()
                if not stripped:
                    continue
                if stripped.startswith("•") or stripped.startswith("-"):
                    add_bullet_line(stripped)
                else:
                    add_body_line(stripped)

        # ── Divider + Footer ─────────────────────────────────────────────────
        doc.add_paragraph().paragraph_format.space_after = Pt(8)

        # Thin horizontal rule via a table row
        hr_table = doc.add_table(rows=1, cols=1)
        hr_cell = hr_table.cell(0, 0)
        hr_tc_pr = hr_cell._tc.get_or_add_tcPr()
        hr_shd = OxmlElement("w:shd")
        hr_shd.set(qn("w:val"), "clear")
        hr_shd.set(qn("w:color"), "auto")
        hr_shd.set(qn("w:fill"), "E5E7EB")
        hr_tc_pr.append(hr_shd)
        hr_cell.paragraphs[0].paragraph_format.space_before = Pt(1)
        hr_cell.paragraphs[0].paragraph_format.space_after = Pt(1)

        doc.add_paragraph().paragraph_format.space_after = Pt(6)

        if contact_email:
            contact_p = doc.add_paragraph()
            r = contact_p.add_run(f"Questions?  Contact us at {contact_email}")
            r.font.size = Pt(10)
            r.font.name = "Calibri"
            r.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

        sig = doc.add_paragraph()
        sig.paragraph_format.space_before = Pt(4)
        rs = sig.add_run(f"{bot_name}  |  {company_name}")
        rs.bold = True
        rs.font.size = Pt(10)
        rs.font.name = "Calibri"
        rs.font.color.rgb = RGBColor(0x1E, 0x3A, 0x5F)

        # ── Serialize to bytes ────────────────────────────────────────────────
        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        return buf.read()

    except Exception as e:
        logger.error("build_quotation_docx failed: %s", e)
        return None
