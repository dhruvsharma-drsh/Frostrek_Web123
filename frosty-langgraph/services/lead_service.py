"""
Lead Capture Service for Frosty SaaS
Saves leads to the `leads` table in Postgres using db_config.
"""

import os
import json
import logging
import asyncio
from db_config import get_connection, release_connection

logger = logging.getLogger("lead_service")


def _parse_classifier_json(content: str) -> dict | None:
    """Parse first JSON object from LLM output (tolerates fences / trailing text)."""
    text = (content or "").strip()
    if text.startswith("```json"):
        text = text[7:]
    elif text.startswith("```"):
        text = text[3:]
    if text.endswith("```"):
        text = text[:-3]
    text = text.strip()
    if not text:
        return None

    decoder = json.JSONDecoder()
    try:
        obj, _ = decoder.raw_decode(text)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        pass

    start = text.find("{")
    if start >= 0:
        try:
            obj, _ = decoder.raw_decode(text[start:])
            return obj if isinstance(obj, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def upsert_lead(
    tenant_id: str,
    email: str | None = None,
    phone: str | None = None,
    name: str | None = None,
    interest: str | None = None,
    session_id: str | None = None,
    source: str = "chat",
    score: int | None = None,
    category: str | None = None,
) -> dict | None:
    """
    Atomic upsert a lead into the leads table using Postgres ON CONFLICT (tenant_id, session_id).
    Pass score/category only when you intend to set them — omit (None) to preserve existing values.
    """
    if not session_id:
        logger.debug("Lead skipped — session_id is required for unique constraint atomic upsert")
        return None

    insert_score = 0 if score is None else score
    update_clauses = [
        "email = COALESCE(EXCLUDED.email, leads.email)",
        "phone = COALESCE(EXCLUDED.phone, leads.phone)",
        "name = COALESCE(EXCLUDED.name, leads.name)",
        "interest = COALESCE(EXCLUDED.interest, leads.interest)",
        "source = COALESCE(EXCLUDED.source, leads.source)",
        "updated_at = NOW()",
    ]
    if score is not None:
        update_clauses.append("score = EXCLUDED.score")
    if category is not None:
        update_clauses.append("category = EXCLUDED.category")

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            f"""
            INSERT INTO leads (tenant_id, email, phone, name, interest, session_id, score, category, source, created_at, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, NOW(), NOW())
            ON CONFLICT (tenant_id, session_id) DO UPDATE SET
                {", ".join(update_clauses)}
            """,
            (tenant_id, email, phone, name, interest, session_id, insert_score, category, source)
        )
        conn.commit()
        logger.info("Lead atomic upsert successful for session_id=%s", session_id)
        return {"success": True}
    except Exception as exc:
        conn.rollback()
        logger.error("Lead atomic upsert Postgres failed: %s", exc, exc_info=True)
        return None
    finally:
        cur.close()
        release_connection(conn)
async def upsert_lead_async(
    tenant_id: str,
    email: str | None = None,
    phone: str | None = None,
    name: str | None = None,
    interest: str | None = None,
    session_id: str | None = None,
    source: str = "chat",
    score: int | None = None,
    category: str | None = None,
) -> dict | None:
    """Non-blocking async wrapper — use this in nodes.py so chat is never delayed."""
    return await asyncio.to_thread(
        upsert_lead,
        tenant_id=tenant_id,
        email=email,
        phone=phone,
        name=name,
        interest=interest,
        session_id=session_id,
        source=source,
        score=score,
        category=category,
    )


# Backward compat
def save_lead_to_supabase(tenant_id, email=None, phone=None, name=None):
    return upsert_lead(tenant_id=tenant_id, email=email, phone=phone, name=name)


def get_lead_snapshot(tenant_id: str, session_id: str) -> dict:
    """
    Read the lead row for this session. Returns
    {"category": str, "email": str|None, "phone": str|None} with category
    defaulting to "cold" when no lead exists yet.
    """
    snapshot = {"category": "cold", "email": None, "phone": None}
    if not session_id:
        return snapshot
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT category, email, phone
            FROM leads
            WHERE tenant_id = %s AND session_id = %s
            LIMIT 1
            """,
            (tenant_id, session_id),
        )
        row = cur.fetchone()
        cur.close()
        if row:
            snapshot["category"] = (row[0] or "cold").lower()
            snapshot["email"] = row[1]
            snapshot["phone"] = row[2]
    except Exception as exc:
        logger.warning("get_lead_snapshot failed session=%s: %s", session_id, exc)
    finally:
        release_connection(conn)
    return snapshot


def get_lead_category(tenant_id: str, session_id: str) -> str:
    """Lead category for this session ("hot"/"warm"/"cold"/...), default "cold"."""
    return get_lead_snapshot(tenant_id, session_id).get("category", "cold")


async def trigger_smart_lead_capture(session_id: str, user_message: str, tenant_id: str = "default"):
    """
    Invokes LLM structured JSON output to extract all available contact info and conversational intent
    from the current conversation scope. Called when heuristic filters detect a likely lead.
    """
    import json
    from session_store import get_connection, release_connection
    from services.bot_config import get_llm, get_bot_config

    # Sleep slightly so any preceding async saves complete
    await asyncio.sleep(0.5)

    # Get company/bot names to filter them out
    try:
        _cfg = await get_bot_config(tenant_id)
        _company_name = _cfg.get("company_name", "")
        _bot_name = _cfg.get("bot_name", "")
    except Exception:
        _company_name = ""
        _bot_name = ""

    conn = get_connection()
    history = []
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT role, content
            FROM conversation_memory
            WHERE tenant_id = %s AND session_id = %s
            ORDER BY created_at ASC
            LIMIT 10
            """,
            (tenant_id, session_id)
        )
        history = cur.fetchall()
    finally:
        if conn:
            release_connection(conn)

    if not history:
        return

    chat_text = "\n".join([f"{m[0]}: {m[1]}" for m in history])

    prompt = f"""You are a smart lead extraction tool. Extract the USER's (human's) contact information and intent based on the chat below.

IMPORTANT RULES:
- "name" must be the HUMAN USER's personal name ONLY. 
- Do NOT use company names, bot names, brand names, or organization names as the user's name.
- Names like "{_company_name}", "{_bot_name}", "Frostrek", "Frosty", "LLP", "LLC", "Inc" are NOT person names — return null for name if only these appear.
- Only return a name if the user explicitly said "my name is X" or "I am X".

Return exactly one JSON block, and NO OTHER text, matching this structure:
{{
    "name": "the user's personal name if they explicitly stated it, or null",
    "email": "email address if provided, or null",
    "phone": "phone number if provided, or null",
    "intent": "1 concise sentence explaining what product, service, or issue the user wants to engage with."
}}

Chat Log:
{chat_text}
"""

    llm = await get_llm(tenant_id, temperature=0.0)
    try:
        resp = await llm.ainvoke([{"role": "user", "content": prompt}])
        content = resp.content
        if isinstance(content, list):
            text_content = ""
            for part in content:
                if isinstance(part, str):
                    text_content += part
                elif isinstance(part, dict) and "text" in part:
                    text_content += part["text"]
                elif hasattr(part, "text"):
                    text_content += part.text
                elif hasattr(part, "get") and part.get("text"):
                    text_content += part.get("text")
            content = text_content
        elif not isinstance(content, str):
            content = str(content)

        content = content.strip()
        data = _parse_classifier_json(content)
        if not data:
            raise ValueError(f"lead classifier returned non-JSON: {content[:200]!r}")
        
        email = data.get("email")
        phone = data.get("phone")
        name = data.get("name")
        intent = data.get("intent")

        # Post-extraction safety: reject names that match company/bot names
        if name:
            _name_lower = name.lower().strip()
            _reject_names = {
                n.lower().strip() for n in
                [_company_name, _bot_name, "frostrek", "frosty", "frostrek llp", "guest"]
                if n
            }
            if _name_lower in _reject_names or any(rn in _name_lower for rn in _reject_names if rn):
                logger.info("smart_lead_name_rejected name=%s (matches company/bot)", name)
                name = None
        
        # Must have at least an email or phone to qualify as a saved "lead"
        if email or phone:
            await upsert_lead_async(
                tenant_id=tenant_id,
                email=email,
                phone=phone,
                name=name,
                interest=intent,
                session_id=session_id,
                source="chat_smart"
            )
            
            # Optionally update user profile
            from memory.user_profile import update_user_profile
            await asyncio.to_thread(
                update_user_profile,
                session_id,
                name,
                email,
                tenant_id=tenant_id
            )
            logger.info(f"Smart lead successfully captured for {email or phone}")

    except Exception as e:
        logger.error(f"trigger_smart_lead_capture failed: {e}")


async def run_lead_classifier(session_id: str, tenant_id: str = "default"):
    """
    Runs lead classification and scoring fresh on every turn using the full conversation log.
    Extracts name, email, phone, interest, score, category, and updates the database.
    """
    import json
    from services.bot_config import get_llm, get_bot_config

    logger.info("Running lead qualification classifier for session_id=%s tenant_id=%s", session_id, tenant_id)

    # Get company/bot names to filter out
    try:
        _cfg = await get_bot_config(tenant_id)
        _company_name = _cfg.get("company_name", "")
        _bot_name = _cfg.get("bot_name", "")
    except Exception:
        _company_name = ""
        _bot_name = ""

    conn = get_connection()
    history = []
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT role, content
            FROM conversation_memory
            WHERE tenant_id = %s AND session_id = %s
            ORDER BY created_at ASC
            LIMIT 100
            """,
            (tenant_id, session_id)
        )
        history = cur.fetchall()
    except Exception as e:
        logger.error("Failed to fetch conversation history for classifier: %s", e)
        return
    finally:
        if conn:
            release_connection(conn)

    if not history:
        logger.debug("No conversation history found for classifier: session_id=%s", session_id)
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT email, phone, name, interest, score, category
                FROM leads
                WHERE tenant_id = %s AND session_id = %s
                LIMIT 1
                """,
                (tenant_id, session_id),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        if not row:
            return

        email, phone, name, interest, existing_score, existing_category = row
        if existing_category and (existing_score or 0) > 0:
            return

        interest_l = (interest or "").lower()
        score = 0
        category = "cold"
        if email and phone:
            score, category = 75, "warm"
        elif email or phone:
            score, category = 55, "warm"
        if "meeting:" in interest_l or "schedule" in interest_l:
            score, category = max(score, 65), "warm"
        if interest_l.startswith("send_whatsapp") and phone:
            score, category = max(score, 70), "warm"
        if interest_l.startswith("send_proposal"):
            score, category = max(score, 60), "warm"
        if not email and not phone and score == 0:
            category = "not_qualified"

        await upsert_lead_async(
            tenant_id=tenant_id,
            email=email,
            phone=phone,
            name=name,
            interest=interest,
            session_id=session_id,
            score=score,
            category=category,
            source="chat_smart",
        )
        logger.info(
            "Classifier fallback (no history) session_id=%s score=%s category=%s",
            session_id,
            score,
            category,
        )
        return

    chat_text = "\n".join([f"{'User' if m[0] == 'user' else 'Assistant'}: {m[1]}" for m in history])

    prompt = f"""You are a lead-qualification classifier running silently alongside a customer-facing chat assistant.
Analyze the following conversation between the User (human) and the Assistant, and output a lead score, category, interest summary, contact info shared status, name, and contact details.

SCORING (0-100):
- 80-100 = HOT: Clear intent + contact info shared (phone/email) OR explicit request to be contacted,
  AND urgency/timeline signals present ("need this soon", "call me today", "ready to proceed").
- 50-79  = WARM: Clear interest/intent shown (specific, detailed questions about custom services, pricing models, or booking availability) but no contact info yet. Broad/general questions (like "what services do you provide?", "what do you do?", "tell me about your business") are strictly COLD.
- 1-49   = COLD: General/exploratory engagement only — broad questions, browsing, comparing — no specific
  need stated, no contact info shared.
- 0      = NOT_QUALIFIED: Spam, off-topic, job inquiry, competitor research, test message, or clearly
  outside what this business offers.

RULES:
1. Base the score only on what was actually said in this conversation — never assume or invent details.
2. If a phone number or email is newly shared in the current turn, treat it as a strong signal (WARM or HOT). However, if the contact info is already known/saved, do NOT force a WARM or HOT score on subsequent turns if the user is currently just asking general questions or browsing (it should be scored COLD).
3. If the user explicitly asks to speak to a human/agent/sales rep, score at least 50 (WARM) regardless
   of other signals.
4. Re-score fresh on every turn using the full conversation so far — the score can move up or down as
   the conversation develops.
5. If information is ambiguous or insufficient, score conservatively (lower) rather than guessing high.
6. "name" must be the HUMAN USER's personal name ONLY. Do NOT use company names, bot names, brand names, or organization names (like "{_company_name}", "{_bot_name}", "Frostrek", "Frosty", "LLP", "LLC", "Inc"). Return null for name if only these appear. Only return a name if the user explicitly said "my name is X" or "I am X".

Respond ONLY with a JSON object in this exact format, no extra text:
{{
  "score": <integer 0-100>,
  "category": "hot" | "warm" | "cold" | "not_qualified",
  "interest": "<one short phrase summarizing what they want, e.g. 'Pricing for 2BHK in Baner, urgent'>",
  "contact_shared": true | false,
  "name": "extracted human name or null",
  "email": "extracted email or null",
  "phone": "extracted phone number or null"
}}

Conversation Log:
{chat_text}
"""

    try:
        # PAYG credit gate removed — lead classification runs under subscription.
        llm = await get_llm(tenant_id, temperature=0.0)
        resp = await llm.ainvoke([{"role": "user", "content": prompt}])
        content = resp.content
        if isinstance(content, list):
            text_content = ""
            for part in content:
                if isinstance(part, str):
                    text_content += part
                elif isinstance(part, dict) and "text" in part:
                    text_content += part["text"]
                elif hasattr(part, "text"):
                    text_content += part.text
                elif hasattr(part, "get") and part.get("text"):
                    text_content += part.get("text")
            content = text_content
        elif not isinstance(content, str):
            content = str(content)

        content = content.strip()
        data = _parse_classifier_json(content)
        if not data:
            raise ValueError(f"lead classifier returned non-JSON: {content[:200]!r}")
        
        score = int(data.get("score", 0))
        category = data.get("category", "cold")
        interest = data.get("interest")
        contact_shared = bool(data.get("contact_shared", False))
        email = data.get("email")
        phone = data.get("phone")
        name = data.get("name")

        # Post-extraction safety: reject names that match company/bot names
        if name:
            _name_lower = name.lower().strip()
            _reject_names = {
                n.lower().strip() for n in
                [_company_name, _bot_name, "frostrek", "frosty", "frostrek llp", "guest"]
                if n
            }
            if _name_lower in _reject_names or any(rn in _name_lower for rn in _reject_names if rn):
                logger.info("run_lead_classifier name=%s rejected (matches company/bot)", name)
                name = None

        logger.info(
            "Classifier result for session_id=%s: score=%s, category=%s, interest=%s, email=%s, phone=%s",
            session_id, score, category, interest, email, phone
        )

        # Upsert lead
        await upsert_lead_async(
            tenant_id=tenant_id,
            email=email,
            phone=phone,
            name=name,
            interest=interest,
            session_id=session_id,
            score=score,
            category=category,
            source="chat_smart"
        )

        # Optionally update user profile if we have name or email
        if name or email:
            from memory.user_profile import update_user_profile
            await asyncio.to_thread(
                update_user_profile,
                session_id,
                name,
                email,
                tenant_id=tenant_id
            )
    except RuntimeError as e:
        if "Event loop is closed" in str(e):
            logger.debug("run_lead_classifier aborted (Event loop closed during reload/shutdown)")
        else:
            logger.error("run_lead_classifier failed: %s", e, exc_info=True)
    except Exception as e:
        logger.error("run_lead_classifier failed: %s", e, exc_info=True)


