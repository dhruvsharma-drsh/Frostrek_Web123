from fastapi import APIRouter, Request, HTTPException, Depends, Header
from fastapi.responses import JSONResponse, HTMLResponse
from typing import Optional, Dict, Any, List
import logging, datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/tenant/analytics/log-conversation")
@router.post("/api/tenant/analytics/log-conversation")
async def log_conversation(request: Request, x_api_key: Optional[str] = Header(None)):
    """Background hook from langgraph after chat — touch session analytics row."""
    api_key = (x_api_key or request.headers.get("x-api-key") or "").strip()
    if not api_key:
        raise HTTPException(status_code=401, detail="X-API-Key header missing")

    try:
        body = await request.json()
    except Exception:
        body = {}
    session_id = str((body or {}).get("session_id") or "").strip()
    if not session_id:
        return JSONResponse({"success": False, "error": "session_id required"}, status_code=400)

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT tenant_id FROM tenants WHERE api_key = %s", (api_key,))
        row = cur.fetchone()
        if not row or not row[0]:
            raise HTTPException(status_code=401, detail="Invalid API Key")
        tenant_id = str(row[0])

        cur.execute(
            """
            INSERT INTO chat_sessions (session_id, tenant_id, mode, created_at, updated_at)
            VALUES (%s, %s, 'ai', NOW(), NOW())
            ON CONFLICT (session_id) DO UPDATE
            SET updated_at = NOW(),
                tenant_id = COALESCE(NULLIF(chat_sessions.tenant_id, ''), EXCLUDED.tenant_id)
            """,
            (session_id, tenant_id),
        )
        conn.commit()
        cur.close()
    except HTTPException:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        logger.warning("log_conversation_failed session_id=%s err=%s", session_id, exc)
        return JSONResponse({"success": False, "error": "log_failed"}, status_code=500)
    finally:
        release_connection(conn)

    return JSONResponse({"success": True})

@router.get("/api/tenant/features")
async def get_tenant_features(request: Request):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT feature, is_enabled, updated_at
            FROM tenant_features
                        WHERE tenant_id = %s
                            AND feature <> 'master_bot'
            ORDER BY feature
        """, (tenant_id,))
        rows = cur.fetchall()

        # credit_costs is optional legacy pricing table
        costs: Dict[str, Any] = {}
        try:
            cur.execute("SELECT action, credits FROM credit_costs")
            costs = {r[0]: float(r[1] or 0) for r in cur.fetchall()}
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass

        # Prefer wallet balance; fall back to tenants.credits_remaining
        balance = 0
        try:
            cur.execute(
                """
                SELECT COALESCE(unallocated_credits, 0)
                     + COALESCE((
                         SELECT SUM(remaining_credits)
                         FROM bot_wallet WHERE tenant_id = %s
                       ), 0)
                FROM tenant_wallet WHERE tenant_id = %s
                """,
                (tenant_id, tenant_id),
            )
            bal = cur.fetchone()
            if bal:
                balance = int(float(bal[0] or 0))
            else:
                cur.execute(
                    "SELECT credits_remaining FROM tenants WHERE tenant_id = %s",
                    (tenant_id,),
                )
                bal = cur.fetchone()
                balance = int(float(bal[0] or 0)) if bal else 0
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            try:
                cur.execute(
                    "SELECT credits_remaining FROM tenants WHERE tenant_id = %s",
                    (tenant_id,),
                )
                bal = cur.fetchone()
                balance = int(float(bal[0] or 0)) if bal else 0
            except Exception:
                try:
                    conn.rollback()
                except Exception:
                    pass
                balance = 0
        cur.close()
    finally:
        release_connection(conn)

    return JSONResponse({
        "balance": balance,
        "features": [
            {
                "feature": r[0],
                "is_enabled": bool(r[1]),
                "updated_at": str(r[2]) if r[2] else None,
                "allocated_credits": 0,
                "credit_cost": float(
                    costs.get(
                        r[0].replace("_bot", "_message").replace("_tool", "_sent"),
                        0,
                    )
                    or 0
                ),
            }
            for r in rows
        ],
        "credit_costs": {k: float(v or 0) for k, v in costs.items()},
    })


@router.post("/api/tenant/features/{feature}/toggle")
async def toggle_feature(feature: str, request: Request):
    feature_key = str(feature).strip().lower()
    if feature_key == "master_bot":
        return JSONResponse({"success": False, "error": "Feature not available"}, status_code=404)

    tenant_id = _get_tenant_id(request)
    body = await request.json()
    enabled = bool(body.get("enabled", False))

    conn = get_connection()
    saved_enabled = enabled
    try:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO tenant_features (tenant_id, feature, is_enabled, updated_at)
            VALUES (%s, %s, %s, NOW())
            ON CONFLICT (tenant_id, feature) DO UPDATE SET
                is_enabled = EXCLUDED.is_enabled,
                updated_at = NOW()
            RETURNING is_enabled
        """, (tenant_id, feature_key, enabled))
        row = cur.fetchone()
        if not row:
            conn.rollback()
            return JSONResponse(
                {"success": False, "error": "Feature toggle did not persist"},
                status_code=500,
            )
        saved_enabled = bool(row[0])
        conn.commit()
        cur.close()
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        logger.error(
            "feature_toggle_failed tenant=%s feature=%s enabled=%s err=%s",
            tenant_id, feature_key, enabled, e,
        )
        return JSONResponse(
            {"success": False, "error": "Failed to save feature toggle"},
            status_code=500,
        )
    finally:
        release_connection(conn)

    # Invalidate Redis cache so LangGraph sees the change immediately
    try:
        from services.redis_client import get_redis_client
        rc = get_redis_client()
        if rc:
            rc.delete(f"feature:{feature_key}:{tenant_id}")
    except Exception as e:
        logger.warning("failed to invalidate feature cache: %s", e)

    if feature_key == "human_handoff":
        try:
            from services.handoff import invalidate_handoff_feature_cache
            invalidate_handoff_feature_cache(tenant_id)
        except Exception as e:
            logger.warning("failed to invalidate handoff feature cache: %s", e)

    logger.info(
        "feature_toggled tenant=%s feature=%s enabled=%s saved=%s",
        tenant_id, feature_key, enabled, saved_enabled,
    )
    return JSONResponse({
        "success": True,
        "feature": feature_key,
        "enabled": saved_enabled,
    })





@router.get("/api/tenant/credits")
def get_credits(request: Request):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT credits_remaining, credits_used FROM tenants WHERE tenant_id = %s",
            (tenant_id,)
        )
        row = cur.fetchone()
        cur.execute("""
            SELECT transaction_type, credits, notes, created_at
            FROM credit_transactions
            WHERE tenant_id = %s
            ORDER BY created_at DESC LIMIT 20
        """, (tenant_id,))
        txns = cur.fetchall()
        cur.close()
    finally:
        release_connection(conn)
    
    return JSONResponse({
        "balance": int(float(row[0] or 0)) if row else 0,
        "used": int(float(row[1] or 0)) if row else 0,
        "transactions": [
            {
                "type": t[0],
                "credits": int(float(t[1] or 0)),
                "description": t[2],
                "created_at": str(t[3])
            }
            for t in txns
        ]
    })



# ─────────────────────────────────────────────────────────────────
# Helper: detect whatsapp-style session_ids (pure digits, 10-15 chars)
# ─────────────────────────────────────────────────────────────────
_WA_SESSION_PATTERN = r"^[0-9]{10,15}$"


# ── 1. Overview ───────────────────────────────────────────────────
@router.get("/api/tenant/analytics/overview")
@router.get("/tenant/analytics/overview")
def tenant_analytics_overview(request: Request, days: int = 7, channel: str = "all"):
    """
    channel = 'all'       → website (conversation_memory) + whatsapp (whatsapp_log)
    channel = 'website'   → conversation_memory only
    channel = 'whatsapp'  → whatsapp_log only
    """
    tenant_id = _get_tenant_id(request)
    channel = (channel or "all").strip().lower()
    conn = get_connection()
    try:
        cur = conn.cursor()

        def pct_change(curr, prev):
            if prev == 0:
                return None
            return round(((curr - prev) / prev) * 100, 1)

        total_conversations = 0
        total_messages = 0
        prev_conversations = 0

        # ── Website conversations ──────────────────────────────────
        if channel in ("all", "website"):
            cur.execute(
                """
                SELECT COUNT(DISTINCT session_id), COUNT(CASE WHEN role='user' THEN 1 END)
                FROM conversation_memory
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                """,
                (tenant_id, days),
            )
            row = cur.fetchone()
            total_conversations += row[0] or 0
            total_messages += row[1] or 0

            cur.execute(
                """
                SELECT COUNT(DISTINCT session_id)
                FROM conversation_memory
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                  AND created_at <  NOW() - (%s * INTERVAL '1 day')
                """,
                (tenant_id, days * 2, days),
            )
            prev_conversations += cur.fetchone()[0] or 0

        # ── WhatsApp conversations ─────────────────────────────────
        if channel in ("all", "whatsapp"):
            cur.execute(
                """
                SELECT COUNT(DISTINCT from_number), COUNT(CASE WHEN direction='inbound' THEN 1 END)
                FROM whatsapp_log
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                """,
                (tenant_id, days),
            )
            row = cur.fetchone()
            total_conversations += row[0] or 0
            total_messages += row[1] or 0

            cur.execute(
                """
                SELECT COUNT(DISTINCT from_number)
                FROM whatsapp_log
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                  AND created_at <  NOW() - (%s * INTERVAL '1 day')
                """,
                (tenant_id, days * 2, days),
            )
            prev_conversations += cur.fetchone()[0] or 0

        # ── Average messages per session (website only for quality metric) ──
        avg_msg = 0
        if channel in ("all", "website"):
            cur.execute(
                """
                SELECT ROUND(AVG(msg_count)::numeric, 1)
                FROM (
                    SELECT session_id, COUNT(*) AS msg_count
                    FROM conversation_memory
                    WHERE tenant_id = %s
                      AND created_at >= NOW() - (%s * INTERVAL '1 day')
                    GROUP BY session_id
                ) s
                """,
                (tenant_id, days),
            )
            avg_msg = cur.fetchone()[0] or 0

        # ── Leads ──────────────────────────────────────────────────
        if channel == "website":
            lead_filter = "AND session_id !~ '^[0-9]{10,15}$'"
        elif channel == "whatsapp":
            lead_filter = "AND session_id ~ '^[0-9]{10,15}$'"
        else:
            lead_filter = ""

        cur.execute(
            f"""
            SELECT COUNT(*)
            FROM leads
            WHERE tenant_id = %s
              AND created_at >= NOW() - (%s * INTERVAL '1 day')
              {lead_filter}
            """,
            (tenant_id, days),
        )
        total_leads = cur.fetchone()[0] or 0

        cur.execute(
            f"""
            SELECT COUNT(*)
            FROM leads
            WHERE tenant_id = %s
              AND created_at >= NOW() - (%s * INTERVAL '1 day')
              AND created_at <  NOW() - (%s * INTERVAL '1 day')
              {lead_filter}
            """,
            (tenant_id, days * 2, days),
        )
        prev_leads = cur.fetchone()[0] or 0

        cur.close()
        return {
            "tenant_id": tenant_id,
            "days": days,
            "channel": channel,
            "total_conversations": total_conversations,
            "total_messages": total_messages,
            "total_leads": total_leads,
            "avg_messages_per_session": float(avg_msg),
            "trends": {
                "conversations": pct_change(total_conversations, prev_conversations),
                "leads": pct_change(total_leads, prev_leads),
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error("tenant_analytics_overview error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        release_connection(conn)


# ── 2. Conversations over time ─────────────────────────────────────
@router.get("/api/tenant/analytics/conversations-over-time")
@router.get("/tenant/analytics/conversations-over-time")
def tenant_conversations_over_time(request: Request, days: int = 30, channel: str = "all"):
    tenant_id = _get_tenant_id(request)
    channel = (channel or "all").strip().lower()
    conn = get_connection()
    try:
        cur = conn.cursor()
        rows_combined: dict = {}  # day_str -> {conversations, messages}

        if channel in ("all", "website"):
            cur.execute(
                """
                SELECT DATE(created_at) AS day,
                       COUNT(DISTINCT session_id) AS conversations,
                       COUNT(CASE WHEN role='user' THEN 1 END) AS messages
                FROM conversation_memory
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                GROUP BY DATE(created_at)
                ORDER BY day ASC
                """,
                (tenant_id, days),
            )
            for r in cur.fetchall():
                d = str(r[0])
                rows_combined[d] = rows_combined.get(d, {"conversations": 0, "messages": 0})
                rows_combined[d]["conversations"] += r[1] or 0
                rows_combined[d]["messages"] += r[2] or 0

        if channel in ("all", "whatsapp"):
            cur.execute(
                """
                SELECT DATE(created_at) AS day,
                       COUNT(DISTINCT from_number) AS conversations,
                       COUNT(CASE WHEN direction='inbound' THEN 1 END) AS messages
                FROM whatsapp_log
                WHERE tenant_id = %s
                  AND created_at >= NOW() - (%s * INTERVAL '1 day')
                GROUP BY DATE(created_at)
                ORDER BY day ASC
                """,
                (tenant_id, days),
            )
            for r in cur.fetchall():
                d = str(r[0])
                rows_combined[d] = rows_combined.get(d, {"conversations": 0, "messages": 0})
                rows_combined[d]["conversations"] += r[1] or 0
                rows_combined[d]["messages"] += r[2] or 0

        cur.close()
        data = [
            {"day": d, "conversations": v["conversations"], "messages": v["messages"]}
            for d, v in sorted(rows_combined.items())
        ]
        return {"days": days, "channel": channel, "data": data}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("conversations_over_time error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        release_connection(conn)


# ── 3. Leads over time ─────────────────────────────────────────────
@router.get("/api/tenant/analytics/leads-over-time")
@router.get("/tenant/analytics/leads-over-time")
def tenant_leads_over_time(request: Request, days: int = 30, channel: str = "all"):
    tenant_id = _get_tenant_id(request)
    channel = (channel or "all").strip().lower()
    if channel == "website":
        lead_filter = "AND session_id !~ '^[0-9]{10,15}$'"
    elif channel == "whatsapp":
        lead_filter = "AND session_id ~ '^[0-9]{10,15}$'"
    else:
        lead_filter = ""
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT DATE(created_at) AS day,
                   COUNT(*) AS leads,
                   COUNT(CASE WHEN follow_up_sent = TRUE THEN 1 END) AS followed_up
            FROM leads
            WHERE tenant_id = %s
              AND created_at >= NOW() - (%s * INTERVAL '1 day')
              {lead_filter}
            GROUP BY DATE(created_at)
            ORDER BY day ASC
            """,
            (tenant_id, days),
        )
        rows = cur.fetchall()
        cur.close()
        return {
            "days": days,
            "channel": channel,
            "data": [{"day": str(r[0]), "leads": r[1], "followed_up": r[2]} for r in rows],
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error("leads_over_time error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        release_connection(conn)


# ── 4. Top topics ──────────────────────────────────────────────────
@router.get("/api/tenant/analytics/top-topics")
@router.get("/tenant/analytics/top-topics")
def tenant_top_topics(request: Request, days: int = 30, limit: int = 8, channel: str = "all"):
    tenant_id = _get_tenant_id(request)
    channel = (channel or "all").strip().lower()
    conn = get_connection()
    STOP_WORDS = (
        "'what','when','where','which','that','this','with',"
        "'have','from','they','will','would','could','your',"
        "'about','just','like','more','then','than','into',"
        "'some','been','also','were','their','there','dont',"
        "'cant','need','help','want','tell','know','does',"
        "'please','hello','thanks','thank','okay','sure','yeah'"
    )
    try:
        cur = conn.cursor()
        word_rows: list = []

        if channel in ("all", "website"):
            cur.execute(
                f"""
                WITH words AS (
                    SELECT regexp_split_to_table(
                        lower(regexp_replace(content, '[^a-zA-Z ]', ' ', 'g')),
                        '\\s+'
                    ) AS word
                    FROM conversation_memory
                    WHERE tenant_id = %s
                      AND role = 'user'
                      AND created_at >= NOW() - (%s * INTERVAL '1 day')
                      AND length(content) > 3
                )
                SELECT word, COUNT(*) AS freq
                FROM words
                WHERE length(word) > 3
                  AND word NOT IN ({STOP_WORDS})
                GROUP BY word
                ORDER BY freq DESC
                LIMIT %s
                """,
                (tenant_id, days, limit),
            )
            word_rows.extend(cur.fetchall())

        if channel in ("all", "whatsapp"):
            cur.execute(
                f"""
                WITH words AS (
                    SELECT regexp_split_to_table(
                        lower(regexp_replace(message_body, '[^a-zA-Z ]', ' ', 'g')),
                        '\\s+'
                    ) AS word
                    FROM whatsapp_log
                    WHERE tenant_id = %s
                      AND direction = 'inbound'
                      AND created_at >= NOW() - (%s * INTERVAL '1 day')
                      AND length(message_body) > 3
                )
                SELECT word, COUNT(*) AS freq
                FROM words
                WHERE length(word) > 3
                  AND word NOT IN ({STOP_WORDS})
                GROUP BY word
                ORDER BY freq DESC
                LIMIT %s
                """,
                (tenant_id, days, limit),
            )
            word_rows.extend(cur.fetchall())

        cur.close()

        # Merge word counts from both sources and re-rank
        freq_map: dict = {}
        for word, freq in word_rows:
            freq_map[word] = freq_map.get(word, 0) + freq
        top = sorted(freq_map.items(), key=lambda x: -x[1])[:limit]
        return {"days": days, "channel": channel, "topics": [{"topic": w, "count": c} for w, c in top]}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("top_topics error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        release_connection(conn)



# ── 5. Hourly activity heatmap ────────────────────────────────────
@router.get("/api/tenant/analytics/heatmap")
@router.get("/tenant/analytics/heatmap")
def tenant_heatmap(request: Request, days: int = 30):
    """Returns message counts grouped by day-of-week and hour."""
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT
                EXTRACT(DOW  FROM created_at)::int AS dow,
                EXTRACT(HOUR FROM created_at)::int AS hour,
                COUNT(*) AS messages
            FROM conversation_memory
            WHERE tenant_id = %s
              AND role = 'user'
              AND created_at >= NOW() - (%s * INTERVAL '1 day')
            GROUP BY dow, hour
            ORDER BY dow, hour
        """,
            (tenant_id, days),
        )
        rows = cur.fetchall()
        cur.close()
        return {
            "days": days,
            "data": [{"dow": r[0], "hour": r[1], "messages": r[2]} for r in rows],
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        release_connection(conn)


@router.get("/cancel-meeting")
async def cancel_meeting_via_link(
    event_id: str, email: str, name: str = "there", title: str = "Meeting"
):
    from tools.calendar_tool import cancel_meeting
    from services.email_service import send_cancellation_email
    from services.bot_config import get_bot_config
    from config import settings

    try:
        tenant_id = _get_tenant_id(request)
    except Exception:
        tenant_id = "default"
    config = get_bot_config(tenant_id)
    admin_email = config.get("contact_email", settings.SMTP_FROM)

    result = cancel_meeting(event_id)

    if not result.get("success"):
        return HTMLResponse(
            content="""
        <html><body style='font-family:sans-serif;
        text-align:center;padding:50px;
        background:#0a0a0a;color:white'>
        <h2>Could not cancel meeting</h2>
        <p>Please contact us at """
            + admin_email
            + """</p>
        </body></html>
        """
        )

    send_cancellation_email(
        to_email=email,
        participant_name=name,
        meeting_title=title,
        meeting_time="as scheduled",
        admin_email=admin_email,
    )

    return HTMLResponse(
        content="""
    <html><body style='font-family:sans-serif;
    text-align:center;padding:50px;
    background:#0a0a0a;color:white'>
    <h1 style='color:#00d4ff'>Meeting Cancelled</h1>
    <p>Your meeting has been successfully cancelled.</p>
    <p>A confirmation email has been sent to """
        + email
        + """</p>
    <p style='color:#888;margin-top:40px'>
    Want to reschedule? Start a new chat with us.</p>
    </body></html>
    """
    )


