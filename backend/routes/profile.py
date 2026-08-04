from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse, RedirectResponse
import uuid, secrets, bcrypt, jwt, os, urllib.parse
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import mask_email_for_logs as _mask_email_for_logs
from services.notification import send_profile_email_change_emails as _send_profile_email_change_emails, build_profile_email_confirmation_link as _build_profile_email_confirmation_link
from services.redis_client import get_redis_client
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

@router.put("/auth/profile")
async def update_profile(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        token = cookie_token or auth_header.replace("Bearer ", "")

        if token in ("undefined", "null"):
            token = ""
        if not token:
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail={"error": "Invalid session"})

        body = await request.json()
        owner_name = (body.get("owner_name") or "").strip()
        owner_email = (body.get("owner_email") or "").strip().lower()
        company_name = (body.get("company_name") or "").strip()
        phone = (body.get("phone") or "").strip()
        industry = (body.get("industry") or "").strip()

        if not owner_name or not owner_email or not company_name:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "Full name, email, and company name are required"
                },
            )

        if "@" not in owner_email or "." not in owner_email.split("@")[-1]:
            raise HTTPException(
                status_code=400,
                detail={"error": "Please provide a valid email address"},
            )

        conn = get_connection()
        email_change_pending = False
        confirmation_email_sent = False
        pending_email = None
        effective_email = owner_email
        confirmation_token = ""
        confirmation_otp = ""
        otp_debug_code = None
        otp_sent_to = ""
        old_email = ""
        old_phone = ""
        try:
            cur = conn.cursor()

            cur.execute(
                """
            SELECT owner_email, phone
                FROM tenants
                WHERE tenant_id = %s
                LIMIT 1
                """,
                (tenant_id,),
            )
            tenant_row = cur.fetchone()
            if not tenant_row:
                raise HTTPException(status_code=404, detail={"error": "Profile not found"})

            old_email = (tenant_row[0] or "").strip().lower()
            old_phone = (tenant_row[1] or "").strip()
            email_changed = owner_email != old_email

            if email_changed:
                cur.execute(
                    """
                    SELECT tenant_id
                    FROM tenants
                    WHERE owner_email = %s AND tenant_id <> %s
                    LIMIT 1
                    """,
                    (owner_email, tenant_id),
                )
                if cur.fetchone():
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "This email is already used by another account"},
                    )

                cur.execute(
                    """
                    UPDATE tenants
                    SET owner_name = %s,
                        company_name = %s,
                        phone = %s,
                        industry = %s,
                        updated_at = NOW()
                    WHERE tenant_id = %s
                    """,
                    (
                        owner_name,
                        company_name,
                        phone,
                        industry,
                        tenant_id,
                    ),
                )

                confirmation_token = secrets.token_urlsafe(32)
                confirmation_otp = f"{secrets.randbelow(1_000_000):06d}"
                confirmation_otp_hash = bcrypt.hashpw(
                    confirmation_otp.encode(),
                    bcrypt.gensalt(),
                ).decode()
                cur.execute(
                    """
                    UPDATE profile_email_change_tokens
                    SET used_at = NOW()
                    WHERE tenant_id = %s
                      AND used_at IS NULL
                    """,
                    (tenant_id,),
                )
                cur.execute(
                    """
                    INSERT INTO profile_email_change_tokens
                    (tenant_id, old_email, new_email, token, otp_code_hash, expires_at)
                    VALUES (%s, %s, %s, %s, %s, NOW() + INTERVAL '10 minutes')
                    """,
                    (
                        tenant_id,
                        old_email,
                        owner_email,
                        confirmation_token,
                        confirmation_otp_hash,
                    ),
                )

                email_change_pending = True
                pending_email = owner_email
                effective_email = old_email
                otp_sent_to = _mask_email_for_logs(old_email)
            else:
                cur.execute(
                    """
                    UPDATE tenants
                    SET owner_name = %s,
                        owner_email = %s,
                        company_name = %s,
                        phone = %s,
                        industry = %s,
                        updated_at = NOW()
                    WHERE tenant_id = %s
                    """,
                    (
                        owner_name,
                        owner_email,
                        company_name,
                        phone,
                        industry,
                        tenant_id,
                    ),
                )

            cur.execute(
                """
                SELECT t.tenant_id, t.owner_name, t.owner_email, t.company_name,
                       t.api_key, t.onboarding_completed, t.onboarding_step,
                       t.phone, t.industry,
                       g.access_token as google_access_token,
                       g.refresh_token as google_refresh_token,
                       g.email as google_email,
                       t.whatsapp_access_token,
                       t.whatsapp_business_account_id,
                       t.whatsapp_phone_number_id,
                       t.connected_to_whatsapp
                FROM tenants t
                LEFT JOIN google_oauth_tokens g ON t.tenant_id = g.tenant_id AND g.connected = TRUE
                WHERE t.tenant_id = %s
                LIMIT 1
                """,
                (tenant_id,),
            )
            row = cur.fetchone()

            if email_change_pending:
                confirmation_email_sent = _send_profile_email_change_emails(
                    tenant_id=tenant_id,
                    owner_name=owner_name,
                    old_email=old_email,
                    new_email=owner_email,
                    otp_code=confirmation_otp,
                )
                if not confirmation_email_sent:
                    runtime_env = (settings.ENVIRONMENT or "").strip().lower()
                    if runtime_env not in ("development", "dev", "local", "test"):
                        conn.rollback()
                        raise HTTPException(
                            status_code=500,
                            detail={
                                "error": "We could not send a confirmation email right now. Please try again."
                            },
                        )

                    logger.warning(
                        "email_confirmation_otp_send_failed_dev_fallback tenant=%s email=%s",
                        tenant_id,
                        _mask_email_for_logs(owner_email),
                    )
                    otp_debug_code = confirmation_otp

            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        if not row:
            raise HTTPException(status_code=404, detail={"error": "Profile not found"})

        (
            tid,
            oname,
            oemail,
            cname,
            apikey,
            ob_done,
            ob_step,
            resolved_phone,
            resolved_industry,
            g_access,
            g_refresh,
            g_email,
            wa_token,
            wa_waba_id,
            wa_phone_id,
            wa_connected,
        ) = row

        return {
            "success": True,
            "email_change_pending": email_change_pending,
            "otp_required": email_change_pending,
            "confirmation_email_sent": confirmation_email_sent,
            "pending_email": pending_email,
            "otp_sent_to": otp_sent_to,
            "otp_expires_in_minutes": 10 if email_change_pending else None,
            "otp_debug_code": otp_debug_code,
            "message": (
                "Profile updated. Enter the OTP sent to your current email to confirm this change."
                if email_change_pending and confirmation_email_sent
                else (
                    "Profile updated. OTP delivery is unavailable in local mode. Use the debug OTP from this response."
                    if email_change_pending
                    else "Profile saved successfully."
                )
            ),
            "tenant": {
                "tenant_id": tid,
                "owner_name": oname,
                "owner_email": effective_email,
                "company_name": cname,
                "api_key": apikey,
                "onboarding_completed": ob_done,
                "onboarding_step": ob_step,
                "phone": resolved_phone,
                "industry": resolved_industry,
                "google_access_token": g_access,
                "google_refresh_token": g_refresh,
                "google_email": g_email,
                "whatsapp_access_token": wa_token,
                "whatsapp_business_account_id": wa_waba_id,
                "whatsapp_phone_number_id": wa_phone_id,
                "connected_to_whatsapp": wa_connected,
            },
        }

    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid session token"})
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


@router.post("/auth/profile/confirm-email-otp")
async def confirm_profile_email_change_with_otp(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        token = cookie_token or auth_header.replace("Bearer ", "")

        if token in ("undefined", "null"):
            token = ""
        if not token:
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail={"error": "Invalid session"})

        body = await request.json()
        otp_code = (body.get("otp_code") or "").strip()
        if not otp_code or len(otp_code) != 6 or not otp_code.isdigit():
            raise HTTPException(
                status_code=400,
                detail={"error": "Please enter a valid 6-digit OTP"},
            )

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id, new_email, expires_at, used_at, otp_code_hash
                FROM profile_email_change_tokens
                WHERE tenant_id = %s
                  AND used_at IS NULL
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                FOR UPDATE
                """,
                (tenant_id,),
            )
            row = cur.fetchone()

            if not row:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "No pending email change request found"},
                )

            token_id, pending_new_email, expires_at, used_at, otp_code_hash = row
            now_utc = datetime.utcnow()

            if used_at is not None:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "This email change request has already been used"},
                )

            if expires_at is not None and expires_at < now_utc:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "OTP expired. Please request email change again"},
                )

            if not otp_code_hash or not bcrypt.checkpw(
                otp_code.encode(),
                otp_code_hash.encode(),
            ):
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Invalid OTP. Please try again"},
                )

            cur.execute(
                """
                SELECT tenant_id
                FROM tenants
                WHERE owner_email = %s AND tenant_id <> %s
                LIMIT 1
                """,
                (pending_new_email, tenant_id),
            )
            if cur.fetchone():
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "This email is already in use by another account"},
                )

            cur.execute(
                """
                UPDATE tenants
                SET owner_email = %s,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (pending_new_email, tenant_id),
            )
            cur.execute(
                """
                UPDATE profile_email_change_tokens
                SET used_at = NOW()
                WHERE id = %s
                """,
                (token_id,),
            )

            cur.execute(
                """
                SELECT t.tenant_id, t.owner_name, t.owner_email, t.company_name,
                       t.api_key, t.onboarding_completed, t.onboarding_step,
                       t.phone, t.industry,
                       g.access_token as google_access_token,
                       g.refresh_token as google_refresh_token,
                       g.email as google_email,
                       t.whatsapp_access_token,
                       t.whatsapp_business_account_id,
                       t.whatsapp_phone_number_id,
                       t.connected_to_whatsapp
                FROM tenants t
                LEFT JOIN google_oauth_tokens g ON t.tenant_id = g.tenant_id AND g.connected = TRUE
                WHERE t.tenant_id = %s
                LIMIT 1
                """,
                (tenant_id,),
            )
            tenant_row = cur.fetchone()

            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        if not tenant_row:
            raise HTTPException(status_code=404, detail={"error": "Profile not found"})

        (
            tid,
            oname,
            oemail,
            cname,
            apikey,
            ob_done,
            ob_step,
            resolved_phone,
            resolved_industry,
            g_access,
            g_refresh,
            g_email,
            wa_token,
            wa_waba_id,
            wa_phone_id,
            wa_connected,
        ) = tenant_row

        return {
            "success": True,
            "message": "Your new email has been confirmed successfully.",
            "tenant": {
                "tenant_id": tid,
                "owner_name": oname,
                "owner_email": oemail,
                "company_name": cname,
                "api_key": apikey,
                "onboarding_completed": ob_done,
                "onboarding_step": ob_step,
                "phone": resolved_phone,
                "industry": resolved_industry,
                "google_access_token": g_access,
                "google_refresh_token": g_refresh,
                "google_email": g_email,
                "whatsapp_access_token": wa_token,
                "whatsapp_business_account_id": wa_waba_id,
                "whatsapp_phone_number_id": wa_phone_id,
                "connected_to_whatsapp": wa_connected,
            },
        }
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid session token"})
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


@router.post("/auth/profile/confirm-phone-otp")
async def confirm_profile_phone_change_with_otp(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        token = cookie_token or auth_header.replace("Bearer ", "")

        if token in ("undefined", "null"):
            token = ""
        if not token:
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail={"error": "Invalid session"})

        body = await request.json()
        otp_code = (body.get("otp_code") or "").strip()
        if not otp_code or len(otp_code) != 6 or not otp_code.isdigit():
            raise HTTPException(
                status_code=400,
                detail={"error": "Please enter a valid 6-digit OTP"},
            )

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id, new_phone, expires_at, used_at, otp_code_hash
                FROM profile_phone_change_tokens
                WHERE tenant_id = %s
                  AND used_at IS NULL
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                FOR UPDATE
                """,
                (tenant_id,),
            )
            row = cur.fetchone()

            if not row:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "No pending phone change request found"},
                )

            token_id, pending_new_phone, expires_at, used_at, otp_code_hash = row
            now_utc = datetime.utcnow()

            if used_at is not None:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "This phone change request has already been used"},
                )

            if expires_at is not None and expires_at < now_utc:
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "OTP expired. Please request phone change again"},
                )

            if not otp_code_hash or not bcrypt.checkpw(
                otp_code.encode(),
                otp_code_hash.encode(),
            ):
                conn.rollback()
                cur.close()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "Invalid OTP. Please try again"},
                )

            cur.execute(
                """
                UPDATE tenants
                SET phone = %s,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (pending_new_phone, tenant_id),
            )
            cur.execute(
                """
                UPDATE profile_phone_change_tokens
                SET used_at = NOW()
                WHERE id = %s
                """,
                (token_id,),
            )

            cur.execute(
                """
                SELECT t.tenant_id, t.owner_name, t.owner_email, t.company_name,
                       t.api_key, t.onboarding_completed, t.onboarding_step,
                       t.phone, t.industry,
                       g.access_token as google_access_token,
                       g.refresh_token as google_refresh_token,
                       g.email as google_email,
                       t.whatsapp_access_token,
                       t.whatsapp_business_account_id,
                       t.whatsapp_phone_number_id,
                       t.connected_to_whatsapp
                FROM tenants t
                LEFT JOIN google_oauth_tokens g ON t.tenant_id = g.tenant_id AND g.connected = TRUE
                WHERE t.tenant_id = %s
                LIMIT 1
                """,
                (tenant_id,),
            )
            tenant_row = cur.fetchone()

            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        if not tenant_row:
            raise HTTPException(status_code=404, detail={"error": "Profile not found"})

        (
            tid,
            oname,
            oemail,
            cname,
            apikey,
            ob_done,
            ob_step,
            resolved_phone,
            resolved_industry,
            g_access,
            g_refresh,
            g_email,
            wa_token,
            wa_waba_id,
            wa_phone_id,
            wa_connected,
        ) = tenant_row

        return {
            "success": True,
            "message": "Your new phone number has been confirmed successfully.",
            "tenant": {
                "tenant_id": tid,
                "owner_name": oname,
                "owner_email": oemail,
                "company_name": cname,
                "api_key": apikey,
                "onboarding_completed": ob_done,
                "onboarding_step": ob_step,
                "phone": resolved_phone,
                "industry": resolved_industry,
                "google_access_token": g_access,
                "google_refresh_token": g_refresh,
                "google_email": g_email,
                "whatsapp_access_token": wa_token,
                "whatsapp_business_account_id": wa_waba_id,
                "whatsapp_phone_number_id": wa_phone_id,
                "connected_to_whatsapp": wa_connected,
            },
        }
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid session token"})
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


@router.get("/auth/profile/confirm-email")
async def confirm_profile_email_change(token: str):
    token = (token or "").strip()
    frontend_base = (settings.FRONTEND_URL or "").strip().rstrip("/")

    def response_for(status: str, message: str):
        if frontend_base:
            query = urllib.parse.urlencode(
                {
                    "email_change": status,
                    "email_change_message": message,
                }
            )
            return RedirectResponse(
                f"{frontend_base}/dashboard/profile?{query}",
                status_code=302,
            )
        code = 200 if status == "confirmed" else 400
        return HTMLResponse(f"<h3>{message}</h3>", status_code=code)

    if not token:
        return response_for("invalid", "Invalid confirmation link.")

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, tenant_id, old_email, new_email, expires_at, used_at
            FROM profile_email_change_tokens
            WHERE token = %s
            LIMIT 1
            FOR UPDATE
            """,
            (token,),
        )
        row = cur.fetchone()

        if not row:
            conn.rollback()
            cur.close()
            return response_for("invalid", "This confirmation link is invalid.")

        token_id, tenant_id, old_email, new_email, expires_at, used_at = row
        now_utc = datetime.utcnow()

        if used_at is not None:
            conn.rollback()
            cur.close()
            return response_for("used", "This confirmation link has already been used.")

        if expires_at is not None and expires_at < now_utc:
            conn.rollback()
            cur.close()
            return response_for("expired", "This confirmation link has expired.")

        cur.execute(
            """
            SELECT tenant_id
            FROM tenants
            WHERE owner_email = %s AND tenant_id <> %s
            LIMIT 1
            """,
            (new_email, tenant_id),
        )
        if cur.fetchone():
            conn.rollback()
            cur.close()
            return response_for(
                "conflict",
                "This email is already in use by another account.",
            )

        cur.execute(
            """
            UPDATE tenants
            SET owner_email = %s,
                updated_at = NOW()
            WHERE tenant_id = %s
            """,
            (new_email, tenant_id),
        )
        cur.execute(
            """
            UPDATE profile_email_change_tokens
            SET used_at = NOW()
            WHERE id = %s
            """,
            (token_id,),
        )

        conn.commit()
        cur.close()

        return response_for(
            "confirmed",
            "Your new email has been confirmed successfully.",
        )
    except Exception:
        conn.rollback()
        raise
    finally:
        release_connection(conn)


# ── ONBOARDING STEP ─────────────────────────────────────────────────────────
@router.post("/auth/onboarding/step")
async def onboarding_step(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        token = cookie_token or auth_header.replace("Bearer ", "")
        if not token or token in ("undefined", "null"):
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")

        body = await request.json()
        step = body.get("step", 1)
        data = body.get("data", {})

        conn = get_connection()
        try:
            cur = conn.cursor()

            # Step 1 — profile info
            if step == 1:
                cur.execute(
                    """
                    UPDATE tenants
                    SET owner_name = %s, company_name = %s, phone = %s,
                        industry = %s, onboarding_step = 2, updated_at = NOW()
                    WHERE tenant_id = %s
                """,
                    (
                        data.get("owner_name"),
                        data.get("company_name"),
                        data.get("phone"),
                        data.get("industry"),
                        tenant_id,
                    ),
                )

            # Step 2 — bot config
            elif step == 2:
                _bot_name = data.get("bot_name", "Frosty") or "Frosty"
                # Prevent owner name being saved as bot name
                # Bot name must not be the same as owner name
                _owner_name = ""
                try:
                    cur2 = conn.cursor()
                    cur2.execute(
                        "SELECT owner_name FROM tenants WHERE tenant_id = %s",
                        (tenant_id,),
                    )
                    _owner_row = cur2.fetchone()
                    cur2.close()
                    if _owner_row:
                        _owner_name = _owner_row[0] or ""
                except Exception:
                    pass
                if _bot_name.strip().lower() == _owner_name.strip().lower():
                    _bot_name = "Frosty"

                cur.execute(
                    """
                    INSERT INTO bot_config (tenant_id, bot_name, persona, tone, language, fallback_message, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW())
                    ON CONFLICT (tenant_id) DO UPDATE SET
                        bot_name         = EXCLUDED.bot_name,
                        persona          = EXCLUDED.persona,
                        tone             = EXCLUDED.tone,
                        language         = EXCLUDED.language,
                        fallback_message = EXCLUDED.fallback_message,
                        updated_at       = NOW()
                """,
                    (
                        tenant_id,
                        _bot_name,
                        data.get("persona", ""),
                        data.get("tone", "Professional"),
                        data.get("language", "English"),
                        data.get("fallback_message", ""),
                    ),
                )
                cur.execute(
                    """
                    UPDATE tenants SET onboarding_step = 3, updated_at = NOW()
                    WHERE tenant_id = %s
                """,
                    (tenant_id,),
                )

            # Step 3 — integrations (just advance step, OAuth handled separately)
            elif step == 3:
                cur.execute(
                    """
                    UPDATE tenants SET onboarding_step = 4, updated_at = NOW()
                    WHERE tenant_id = %s
                """,
                    (tenant_id,),
                )

            # Step 4 — final step: mark onboarding complete and return api_key
            elif step == 4:
                cur.execute(
                    """
                    UPDATE tenants
                    SET onboarding_completed = TRUE, onboarding_step = 5, updated_at = NOW()
                    WHERE tenant_id = %s
                """,
                    (tenant_id,),
                )

            # Step 5 — legacy: also mark onboarding complete if called
            elif step == 5:
                cur.execute(
                    """
                    UPDATE tenants
                    SET onboarding_completed = TRUE, onboarding_step = 5, updated_at = NOW()
                    WHERE tenant_id = %s
                """,
                    (tenant_id,),
                )

            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        return {"success": True, "step": step}

    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})
    except HTTPException:
        raise
    except Exception as e:
        import traceback

        print(f"[DEBUG onboarding/step] Error: {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── LOGOUT ───────────────────────────────────────────────────────────────────
