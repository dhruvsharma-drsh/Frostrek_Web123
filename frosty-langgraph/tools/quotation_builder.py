"""
tools/quotation_builder.py

Generates a structured quotation/proposal using the LLM.
Returns sections for the .docx attachment + plain-text + HTML for the email.
"""
from __future__ import annotations

import json
import logging
from typing import Any

logger = logging.getLogger(__name__)


def _build_system_prompt(
    *,
    company_name: str,
    bot_name: str,
    contact_email: str,
    tone: str,
    persona: str,
    kb_block: str,
    ctx_block: str,
) -> str:
    """
    Build the system prompt by string concatenation — NOT .format() —
    so that curly braces in RAG / conversation content never crash the call.
    """
    prompt = (
        "You are an expert proposal / quotation writer.\n"
        "Output ONLY a valid JSON object — no markdown fence, no commentary, no extra text.\n\n"
        'Schema (your output must match this exactly):\n'
        '{\n'
        '  "subject": "<short professional email subject>",\n'
        '  "sections": [\n'
        '    {\n'
        '      "heading": "<section title>",\n'
        '      "lines": ["<line 1>", "<line 2>", ...]\n'
        '    }\n'
        '  ]\n'
        '}\n\n'
        "Required sections — use these headings verbatim, in this order:\n"
        '1. "Introduction"\n'
        '2. "Our Services"         — bullet list, each item starts with • (U+2022)\n'
        '3. "Why Choose Us"        — bullet list, each item starts with • (U+2022)\n'
        '4. "Pricing & Timeline"   — based on context; if unknown write "Please contact us for a custom quote."\n'
        '5. "Next Steps"\n'
        '6. "Terms & Conditions"   — 2-3 short lines, standard professional terms\n\n'
        "Rules:\n"
        f"- Company name: {company_name}\n"
        f"- Signer / AI name: {bot_name}\n"
        f"- Contact email for follow-up: {contact_email}\n"
        f"- Tone: {tone}\n"
        f"- Persona / style notes: {persona or 'None'}\n"
        "- Plain text only — no markdown asterisks, no HTML tags.\n"
        "- Bullet items MUST start with • (U+2022 bullet character).\n"
        "- Keep each line under 120 characters.\n"
        "- Draw content from the conversation context and knowledge base provided below.\n"
        "- Include specific details about services / offerings from the knowledge base.\n"
        "- Never invent specific prices unless they appear in the knowledge base.\n"
        '- In "Next Steps", invite the client to reply or schedule a call.\n'
        "- All 6 sections are mandatory — do not skip any.\n"
    )
    if kb_block:
        prompt += f"\n--- Knowledge Base ---\n{kb_block}\n"
    if ctx_block:
        prompt += f"\n--- Conversation Context ---\n{ctx_block}\n"
    return prompt


async def build_quotation(
    *,
    draft_basis: str,
    company_name: str,
    bot_name: str,
    contact_email: str,
    tone: str = "Professional",
    persona: str = "",
    rag_context: str = "",
    recent_context: str = "",
    recipient_email: str = "",
    tenant_id: str = "default",
) -> dict[str, Any]:
    """
    Generate a structured quotation. Returns subject, sections,
    plain_text email body, and html_body.
    """
    from services.bot_config import get_llm
    from langchain_core.messages import SystemMessage, HumanMessage

    kb_block = rag_context.strip() if rag_context else ""
    ctx_block = recent_context.strip() if recent_context else ""

    system_content = _build_system_prompt(
        company_name=company_name,
        bot_name=bot_name,
        contact_email=contact_email,
        tone=tone,
        persona=persona,
        kb_block=kb_block,
        ctx_block=ctx_block,
    )

    llm = await get_llm(tenant_id=tenant_id)
    human_msg = (
        draft_basis.strip()
        if draft_basis and draft_basis.strip()
        else "Please create a detailed and professional quotation based on the information above."
    )
    messages = [
        SystemMessage(content=system_content),
        HumanMessage(content=human_msg),
    ]

    parsed: dict[str, Any] = {}
    try:
        response = await llm.ainvoke(messages)
        raw = (getattr(response, "content", "") or "").strip()
        # Strip any markdown code fence the model might add
        raw = raw.replace("```json", "").replace("```", "").strip()
        # Strip any leading/trailing non-JSON junk (some models add a preamble)
        brace_start = raw.find("{")
        brace_end = raw.rfind("}")
        if brace_start != -1 and brace_end != -1:
            raw = raw[brace_start : brace_end + 1]
        parsed = json.loads(raw)
        logger.info(
            "quotation_builder: LLM returned %d sections for tenant=%s",
            len(parsed.get("sections") or []),
            tenant_id,
        )
    except Exception as e:
        logger.error(
            "quotation_builder LLM call or parse failed tenant=%s: %s",
            tenant_id, e,
        )

    # ── Fallback if LLM failed or returned bad JSON ───────────────────────────
    if not parsed or not parsed.get("sections"):
        logger.warning("quotation_builder using fallback content for tenant=%s", tenant_id)
        parsed = {
            "subject": f"Quotation from {company_name}",
            "sections": [
                {
                    "heading": "Introduction",
                    "lines": [
                        f"Thank you for reaching out to {company_name}.",
                        "We are delighted to present this quotation tailored to your specific requirements.",
                        "Our team has carefully reviewed your needs and prepared the following proposal.",
                    ],
                },
                {
                    "heading": "Our Services",
                    "lines": [
                        "• End-to-end project consultation and planning",
                        "• Custom solution development aligned to your goals",
                        "• Dedicated support and account management",
                        "• Regular progress updates and transparent reporting",
                    ],
                },
                {
                    "heading": "Why Choose Us",
                    "lines": [
                        "• Proven track record with clients across multiple industries",
                        "• Experienced team of specialists committed to your success",
                        "• Flexible engagement models — fixed-price or time & materials",
                        "• Strong focus on quality, timelines, and communication",
                    ],
                },
                {
                    "heading": "Pricing & Timeline",
                    "lines": [
                        "Pricing is customised based on scope and complexity.",
                        "Please contact us to discuss your requirements in detail and receive a precise quote.",
                        f"Reach us at: {contact_email}" if contact_email else "Please get in touch to discuss pricing.",
                    ],
                },
                {
                    "heading": "Next Steps",
                    "lines": [
                        "We would love to connect and walk you through this proposal in detail.",
                        f"Please reply to this email or contact us at {contact_email} to schedule a call." if contact_email
                        else "Please reply to this email to schedule a discovery call.",
                        "We look forward to the opportunity to work with you!",
                    ],
                },
                {
                    "heading": "Terms & Conditions",
                    "lines": [
                        "This quotation is valid for 30 days from the date of issue.",
                        "All work is subject to a formal agreement to be signed prior to commencement.",
                        "Payment terms and milestones will be defined in the project contract.",
                    ],
                },
            ],
        }

    subject = parsed.get("subject") or f"Quotation from {company_name}"
    sections: list[dict] = parsed.get("sections") or []

    # ── Plain-text email body ──────────────────────────────────────────────────
    plain_lines: list[str] = [
        f"Dear {recipient_email or 'Valued Client'},",
        "",
        f"Thank you for your interest in {company_name}.",
        "Please find below our detailed quotation and proposal.",
        "",
    ]
    for sec in sections:
        plain_lines.append(sec.get("heading", ""))
        plain_lines.append("-" * len(sec.get("heading", "")))
        for line in sec.get("lines") or []:
            plain_lines.append(line)
        plain_lines.append("")
    if contact_email:
        plain_lines.append(f"Questions? Contact us at {contact_email}")
    plain_lines += [
        "",
        "Warm regards,",
        f"{bot_name}  |  {company_name}",
    ]
    plain_text = "\n".join(plain_lines)

    # ── HTML email body ────────────────────────────────────────────────────────
    html_sections_html = ""
    for sec in sections:
        heading = sec.get("heading", "")
        rendered_parts: list[str] = []
        bullet_buffer: list[str] = []

        def _flush_bullets() -> None:
            if bullet_buffer:
                items = "".join(
                    f'<li style="margin:5px 0;color:#374151;line-height:1.55;">{t}</li>'
                    for t in bullet_buffer
                )
                rendered_parts.append(
                    f'<ul style="padding-left:22px;margin:8px 0;list-style:disc;">'
                    f"{items}</ul>"
                )
                bullet_buffer.clear()

        for line in sec.get("lines") or []:
            stripped = (line or "").strip()
            if not stripped:
                _flush_bullets()
                rendered_parts.append("<br/>")
            elif stripped.startswith("•") or stripped.startswith("-"):
                bullet_buffer.append(stripped.lstrip("•-").strip())
            else:
                _flush_bullets()
                rendered_parts.append(
                    f'<p style="margin:4px 0 8px;color:#374151;line-height:1.6;">'
                    f"{stripped}</p>"
                )
        _flush_bullets()
        lines_html = "".join(rendered_parts)

        html_sections_html += f"""
        <div style="margin-bottom:26px;">
          <h3 style="margin:0 0 8px;font-size:13px;font-weight:700;
                     color:#111827;text-transform:uppercase;letter-spacing:0.06em;
                     border-bottom:2px solid #e5e7eb;padding-bottom:6px;">{heading}</h3>
          {lines_html}
        </div>"""

    from datetime import datetime
    today = datetime.now().strftime("%B %d, %Y")

    contact_html = (
        f'<a href="mailto:{contact_email}" style="color:#2563eb;">{contact_email}</a>'
        if contact_email
        else "<em>Please reply to this email</em>"
    )

    html_body = f"""<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f3f4f6;
             font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:700px;margin:32px auto;background:#ffffff;
              border-radius:16px;overflow:hidden;
              box-shadow:0 4px 24px rgba(0,0,0,0.09);">

    <!-- Header banner -->
    <div style="background:linear-gradient(135deg,#1e3a5f 0%,#2d6a4f 100%);
                padding:36px 44px 28px;">
      <div style="font-size:24px;font-weight:800;color:#ffffff;letter-spacing:-0.5px;">{company_name}</div>
      <div style="font-size:13px;color:rgba(255,255,255,0.72);margin-top:5px;">Quotation &amp; Proposal</div>
      <div style="margin-top:18px;font-size:11px;color:rgba(255,255,255,0.60);">
        Date: {today} &nbsp;|&nbsp; Prepared for: {recipient_email or 'Valued Client'}
      </div>
    </div>

    <!-- Body -->
    <div style="padding:38px 44px;">
      <p style="margin:0 0 28px;font-size:15px;color:#374151;line-height:1.75;">
        Dear <strong>{recipient_email or 'Valued Client'}</strong>,<br/><br/>
        Thank you for your interest in <strong>{company_name}</strong>.
        Please find our detailed quotation below.
        <!-- DOC_ATTACH_NOTICE -->
      </p>

      {html_sections_html}

      <!-- Divider -->
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0;"/>

      <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.6;">
        Questions? Reach us at {contact_html}
      </p>
    </div>

    <!-- Footer -->
    <div style="background:#f8fafc;padding:22px 44px;border-top:1px solid #e5e7eb;">
      <div style="font-size:13px;font-weight:700;color:#1e3a5f;">{bot_name}</div>
      <div style="font-size:12px;color:#9ca3af;margin-top:2px;">{company_name}</div>
    </div>
  </div>
</body>
</html>"""

    return {
        "subject": subject,
        "sections": sections,
        "plain_text": plain_text,
        "html_body": html_body,
    }
