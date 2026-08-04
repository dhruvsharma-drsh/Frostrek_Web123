"""CRM Lead Management & AI Outreach routes.

Endpoints:
  GET  /api/leads/crm               – channelized leads with outreach metadata
  POST /api/leads/draft-followup     – AI-generated follow-up email via Gemini
  POST /api/leads/send-email         – dispatch email via connected Gmail
  PATCH /api/leads/{session_id}/status – update lead lifecycle status
  GET  /api/leads/outreach-history   – email outreach audit trail for a lead
"""

from __future__ import annotations

import json
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import settings
from db_config import get_connection, release_connection
from utils.auth import get_tenant_id as _get_tenant_id

logger = logging.getLogger(__name__)
router = APIRouter()


# ── Pydantic Models ─────────────────────────────────────────────────────────

class DraftFollowupRequest(BaseModel):
    session_id: str
    tone: str = "professional"  # professional | consultative | urgent | special_offer


class SendEmailRequest(BaseModel):
    session_id: str
    to_email: str
    subject: str
    body: str


class UpdateStatusRequest(BaseModel):
    status: str  # new | contacted | meeting_booked | converted | archived


# ── DB Migration: lead_outreach_log & leads.crm_status ──────────────────────

def _ensure_crm_tables():
    """Idempotently add CRM columns/tables."""
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            ALTER TABLE leads ADD COLUMN IF NOT EXISTS crm_status TEXT DEFAULT 'new';
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS lead_outreach_log (
                id BIGSERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                to_email TEXT NOT NULL,
                subject TEXT NOT NULL,
                body TEXT NOT NULL,
                sent_via TEXT DEFAULT 'gmail',
                sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
        """)
        conn.commit()
        cur.close()
    except Exception as e:
        logger.warning("crm_migration: %s", e)
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
    finally:
        if conn:
            release_connection(conn)


# Run on import
_ensure_crm_tables()


# ── GET /api/leads/crm ──────────────────────────────────────────────────────

@router.get("/api/leads/crm")
@router.get("/leads/crm")
async def crm_leads(request: Request):
    """Return enriched, channelized leads with outreach metadata."""
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            SELECT l.id, l.name, l.email, l.phone, l.interest,
                   l.follow_up_sent, l.session_id, l.created_at,
                   l.channel, l.score, l.category, l.crm_status,
                   ss.conversation_summary,
                   (SELECT COUNT(*) FROM lead_outreach_log o
                    WHERE o.tenant_id = l.tenant_id AND o.session_id = l.session_id
                   ) AS outreach_count,
                   (SELECT MAX(o.sent_at) FROM lead_outreach_log o
                    WHERE o.tenant_id = l.tenant_id AND o.session_id = l.session_id
                   ) AS last_outreach_at
            FROM leads l
            LEFT JOIN session_state ss
              ON ss.session_id = l.session_id AND ss.tenant_id = l.tenant_id
            WHERE l.tenant_id = %s
            ORDER BY l.created_at DESC
            LIMIT 500
        """, (tenant_id,))
        rows = cur.fetchall()
        cur.close()

        leads = []
        for r in rows:
            leads.append({
                "id": r[0],
                "name": r[1],
                "email": r[2],
                "phone": r[3],
                "interest": r[4],
                "follow_up_sent": r[5],
                "session_id": r[6],
                "created_at": str(r[7]) if r[7] else None,
                "channel": r[8] or "website",
                "score": r[9],
                "category": r[10],
                "crm_status": r[11] or "new",
                "summary": r[12] if r[12] else (r[4] or ""),
                "outreach_count": r[13] or 0,
                "last_outreach_at": str(r[14]) if r[14] else None,
            })

        return JSONResponse({"success": True, "leads": leads})

    except Exception as e:
        logger.error("crm_leads error: %s", e)
        return JSONResponse({"success": True, "leads": []})
    finally:
        if conn:
            release_connection(conn)


# ── POST /api/leads/draft-followup ──────────────────────────────────────────

@router.post("/api/leads/draft-followup")
@router.post("/leads/draft-followup")
async def draft_followup(body: DraftFollowupRequest, request: Request):
    """Use Gemini to draft a personalized follow-up email for a lead."""
    tenant_id = _get_tenant_id(request)
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        # Fetch lead details
        cur.execute("""
            SELECT l.name, l.email, l.phone, l.interest, l.score, l.category, l.channel,
                   ss.conversation_summary
            FROM leads l
            LEFT JOIN session_state ss
              ON ss.session_id = l.session_id AND ss.tenant_id = l.tenant_id
            WHERE l.tenant_id = %s AND l.session_id = %s
            LIMIT 1
        """, (tenant_id, body.session_id))
        lead_row = cur.fetchone()

        if not lead_row:
            raise HTTPException(status_code=404, detail="Lead not found")

        lead_name = lead_row[0] or "there"
        lead_email = lead_row[1] or ""
        lead_phone = lead_row[2] or ""
        lead_interest = lead_row[3] or ""
        lead_score = lead_row[4]
        lead_category = lead_row[5] or "UNKNOWN"
        lead_channel = lead_row[6] or "website"
        conversation_summary = lead_row[7] or lead_interest or ""

        # Fetch tenant/business info for personalization
        cur.execute("""
            SELECT t.company_name, t.industry, bc.bot_name, bc.tone
            FROM tenants t
            LEFT JOIN bot_config bc ON bc.tenant_id = t.tenant_id
            WHERE t.tenant_id = %s
            LIMIT 1
        """, (tenant_id,))
        config_row = cur.fetchone()
        company_name = (config_row[0] if config_row and config_row[0] else "our team")
        industry = (config_row[1] if config_row and config_row[1] else "")
        bot_name = (config_row[2] if config_row and config_row[2] else "")
        brand_tone = (config_row[3] if config_row and config_row[3] else "professional")

        # Fetch last few conversation messages for richer context
        cur.execute("""
            SELECT role, content
            FROM conversation_memory
            WHERE tenant_id = %s AND session_id = %s
            ORDER BY created_at DESC
            LIMIT 10
        """, (tenant_id, body.session_id))
        chat_rows = cur.fetchall()
        cur.close()

        chat_transcript = ""
        if chat_rows:
            for cr in reversed(chat_rows):
                role_label = "Customer" if cr[0] == "user" else "Bot"
                chat_transcript += f"{role_label}: {cr[1]}\n"

        tone_instructions = {
            "professional": "Write in a professional, polished tone. Be courteous and clear.",
            "consultative": "Write as a helpful consultant. Show expertise and offer solutions.",
            "urgent": "Create urgency. Emphasize time-sensitive benefits or limited availability.",
            "special_offer": "Lead with a compelling special offer or exclusive deal. Make it irresistible.",
        }
        tone_guide = tone_instructions.get(body.tone, tone_instructions["professional"])

        prompt = f"""You are an expert sales email copywriter for "{company_name}" ({industry or "technology"} company).
Draft a personalized follow-up email for a lead captured from the {lead_channel} channel.

LEAD DETAILS:
- Name: {lead_name}
- Email: {lead_email}
- Phone: {lead_phone}
- Interest/Query: {lead_interest}
- Lead Score: {lead_score}/100
- Category: {lead_category}
- Channel: {lead_channel}

CONVERSATION CONTEXT:
{conversation_summary}

RECENT CHAT TRANSCRIPT:
{chat_transcript if chat_transcript else "(No transcript available)"}

TONE INSTRUCTION: {tone_guide}

RULES:
- Address the lead by their first name
- Reference their specific interest or question from the conversation
- Include a clear call-to-action (book a demo, schedule a call, reply to this email)
- Keep the email under 200 words
- Do NOT include any placeholder brackets like [Your Name] — sign off as "{company_name} Team"
- Make it feel personal, not templated
- Return ONLY valid JSON, no markdown, no explanation

Return this exact JSON format:
{{
  "subject": "...",
  "body": "..."
}}

The "body" should be plain text with \\n for line breaks (not HTML)."""

        # Call Gemini
        from services.llm_client import get_genai_client, get_model, is_llm_configured
        from google.genai import types

        if not is_llm_configured():
            raise HTTPException(status_code=503, detail="AI model not configured")

        client = get_genai_client()
        model_name = get_model()

        response = await client.aio.models.generate_content(
            model=model_name,
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json")
        )

        text = (response.text or "").strip()
        if "```" in text:
            import re
            match = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", text)
            if match:
                text = match.group(1).strip()
            else:
                text = text.replace("```json", "").replace("```", "").strip()

        try:
            draft = json.loads(text)
        except Exception:
            import re
            m = re.search(r"\{[\s\S]*\}", text)
            if m:
                draft = json.loads(m.group(0))
            else:
                draft = {"subject": f"Follow-up from {company_name}", "body": text}
        return JSONResponse({
            "success": True,
            "subject": draft.get("subject", "Follow-up from " + company_name),
            "body": draft.get("body", ""),
            "lead_name": lead_name,
            "lead_email": lead_email,
            "tone": body.tone,
        })

    except HTTPException:
        raise
    except Exception as e:
        logger.error("draft_followup error: %s", e)
        raise HTTPException(status_code=500, detail=f"Failed to generate draft: {str(e)}")
    finally:
        if conn:
            release_connection(conn)


# ── POST /api/leads/send-email ──────────────────────────────────────────────

@router.post("/api/leads/send-email")
@router.post("/leads/send-email")
async def send_lead_email(body: SendEmailRequest, request: Request):
    """Send follow-up email via connected Gmail and log the outreach."""
    tenant_id = _get_tenant_id(request)

    if not body.to_email or not body.subject or not body.body:
        raise HTTPException(status_code=400, detail="Missing required fields")

    try:
        from services.email_service import send_email

        success = send_email(
            to_email=body.to_email,
            subject=body.subject,
            body=body.body,
            tenant_id=tenant_id,
        )

        if not success:
            raise HTTPException(
                status_code=502,
                detail="Email dispatch failed. Please check your connected Google account in Integrations."
            )

        # Log the outreach
        conn = None
        try:
            conn = get_connection()
            cur = conn.cursor()

            # Insert outreach log
            cur.execute("""
                INSERT INTO lead_outreach_log (tenant_id, session_id, to_email, subject, body)
                VALUES (%s, %s, %s, %s, %s)
            """, (tenant_id, body.session_id, body.to_email, body.subject, body.body))

            # Update lead status to contacted & mark follow_up_sent
            cur.execute("""
                UPDATE leads
                SET crm_status = CASE WHEN crm_status = 'new' THEN 'contacted' ELSE crm_status END,
                    follow_up_sent = TRUE,
                    updated_at = NOW()
                WHERE tenant_id = %s AND session_id = %s
            """, (tenant_id, body.session_id))

            conn.commit()
            cur.close()
        finally:
            if conn:
                release_connection(conn)

        return JSONResponse({
            "success": True,
            "message": f"Email sent to {body.to_email}",
        })

    except HTTPException:
        raise
    except Exception as e:
        logger.error("send_lead_email error: %s", e)
        raise HTTPException(status_code=500, detail=f"Email sending failed: {str(e)}")


# ── PATCH /api/leads/{session_id}/status ────────────────────────────────────

@router.patch("/api/leads/{session_id}/status")
@router.patch("/leads/{session_id}/status")
async def update_lead_status(session_id: str, body: UpdateStatusRequest, request: Request):
    """Update lead lifecycle status."""
    tenant_id = _get_tenant_id(request)

    valid_statuses = {"new", "contacted", "meeting_booked", "converted", "archived"}
    if body.status not in valid_statuses:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of: {', '.join(valid_statuses)}")

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            UPDATE leads
            SET crm_status = %s, updated_at = NOW()
            WHERE tenant_id = %s AND session_id = %s
        """, (body.status, tenant_id, session_id))
        conn.commit()
        affected = cur.rowcount
        cur.close()

        if affected == 0:
            raise HTTPException(status_code=404, detail="Lead not found")

        return JSONResponse({"success": True, "status": body.status})

    except HTTPException:
        raise
    except Exception as e:
        logger.error("update_lead_status error: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if conn:
            release_connection(conn)


# ── GET /api/leads/outreach-history ─────────────────────────────────────────

@router.get("/api/leads/outreach-history")
@router.get("/leads/outreach-history")
async def outreach_history(request: Request, session_id: str = ""):
    """Return email outreach audit trail for a specific lead."""
    tenant_id = _get_tenant_id(request)

    if not session_id:
        raise HTTPException(status_code=400, detail="session_id query param required")

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("""
            SELECT id, to_email, subject, body, sent_via, sent_at
            FROM lead_outreach_log
            WHERE tenant_id = %s AND session_id = %s
            ORDER BY sent_at DESC
            LIMIT 50
        """, (tenant_id, session_id))
        rows = cur.fetchall()
        cur.close()

        history = [
            {
                "id": r[0],
                "to_email": r[1],
                "subject": r[2],
                "body": r[3],
                "sent_via": r[4],
                "sent_at": str(r[5]) if r[5] else None,
            }
            for r in rows
        ]

        return JSONResponse({"success": True, "history": history})

    except Exception as e:
        logger.error("outreach_history error: %s", e)
        return JSONResponse({"success": True, "history": []})
    finally:
        if conn:
            release_connection(conn)
