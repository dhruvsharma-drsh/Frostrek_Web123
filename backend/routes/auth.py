from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse
import uuid, secrets, bcrypt, jwt, os
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from middleware.credit_guard import add_credits
from utils.auth import get_tenant_id as _get_tenant_id
from services.notification import send_system_email
from services.redis_client import get_redis_client
import logging

logger = logging.getLogger(__name__)

router = APIRouter()

# ── REGISTER ────────────────────────────────────────────────────────────────
@router.post("/auth/register")
async def register(request: Request):
    try:
        body = await request.json()
        owner_name = body.get("owner_name", "").strip()
        owner_email = body.get("owner_email", "").strip().lower()
        password = body.get("password", "")
        company_name = body.get("company_name", "").strip()
        industry = body.get("industry", "")
        phone = body.get("phone", "")

        if not owner_name or not owner_email or not password or not company_name:
            raise HTTPException(
                status_code=400,
                detail={"error": "Name, email, company and password are required"},
            )

        if len(password) < 8:
            raise HTTPException(
                status_code=400,
                detail={"error": "Password must be at least 8 characters"},
            )

        conn = get_connection()
        try:
            cur = conn.cursor()

            cur.execute(
                "SELECT tenant_id, email_verified FROM tenants WHERE owner_email = %s",
                (owner_email,),
            )
            row = cur.fetchone()
            if row:
                tenant_id, is_verified = row
                if is_verified:
                    raise HTTPException(
                        status_code=400,
                        detail={"error": "An account with this email already exists"},
                    )

                cur.execute(
                    "SELECT registration_otp_last_sent_at FROM tenants WHERE tenant_id = %s",
                    (tenant_id,),
                )
                last_sent = cur.fetchone()[0]
                if last_sent and datetime.utcnow() - last_sent < timedelta(minutes=1):
                    raise HTTPException(
                        status_code=429,
                        detail={"error": "Please wait 1 minute before requesting a new OTP"},
                    )

                otp_code = f"{secrets.randbelow(900000) + 100000}"
                otp_hash = bcrypt.hashpw(otp_code.encode(), bcrypt.gensalt()).decode()
                expires_at = datetime.utcnow() + timedelta(minutes=10)

                cur.execute(
                    """
                    UPDATE tenants
                    SET registration_otp_hash = %s,
                        registration_otp_expires_at = %s,
                        registration_otp_attempts = 0,
                        registration_otp_last_sent_at = %s,
                        updated_at = NOW()
                    WHERE tenant_id = %s
                    """,
                    (otp_hash, expires_at, datetime.utcnow(), tenant_id),
                )
                conn.commit()
                cur.close()

                subject = "Confirm your Frosty email registration"
                email_body = (
                    f"Welcome back! Enter the following OTP to verify your email and activate your account:\n\n"
                    f"{otp_code}\n\nThis OTP expires in 10 minutes."
                )
                sent = send_system_email(owner_email, subject, email_body)
                if not sent:
                    logger.warning(
                        "failed_to_send_otp_email_dev_fallback_active email=%s otp=%s",
                        owner_email,
                        otp_code,
                    )

                token = jwt.encode(
                    {
                        "tenant_id": tenant_id,
                        "email": owner_email,
                        "scope": "verification",
                        "exp": datetime.utcnow() + timedelta(minutes=15),
                    },
                    settings.JWT_SECRET,
                    algorithm="HS256",
                )
                response = JSONResponse(
                    {
                        "success": True,
                        "email_verified": False,
                        "token": token,
                        "access_token": token,
                        "token_type": "bearer",
                        "otp_debug_code": otp_code if not sent else None,
                        "message": "OTP verification required. Please check your email.",
                    }
                )
                response.set_cookie(
                    key="frosty_token",
                    value=token,
                    httponly=True,
                    max_age=15 * 60,
                    samesite="lax",
                    secure=False,
                )
                return response

            tenant_id = str(uuid.uuid4())
            api_key = f"frosty_{tenant_id[:8]}_{secrets.token_urlsafe(24)}"
            pw_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
            otp_code = f"{secrets.randbelow(900000) + 100000}"
            otp_hash = bcrypt.hashpw(otp_code.encode(), bcrypt.gensalt()).decode()
            expires_at = datetime.utcnow() + timedelta(minutes=10)

            cur.execute(
                """
                INSERT INTO tenants (
                    tenant_id, owner_name, owner_email, password_hash,
                    company_name, industry, phone, api_key,
                    status,
                    onboarding_completed, onboarding_step,
                    email_verified, registration_otp_hash,
                    registration_otp_expires_at, registration_otp_attempts,
                    registration_otp_last_sent_at,
                    created_at, updated_at
                ) VALUES (
                    %s, %s, %s, %s,
                    %s, %s, %s, %s,
                    'active',
                    FALSE, 1,
                    FALSE, %s,
                    %s, 0,
                    %s,
                    NOW(), NOW()
                )
            """,
                (
                    tenant_id,
                    owner_name,
                    owner_email,
                    pw_hash,
                    company_name,
                    industry,
                    phone,
                    api_key,
                    otp_hash,
                    expires_at,
                    datetime.utcnow(),
                ),
            )

            cur.execute(
                """
                INSERT INTO bot_config (
                    tenant_id, bot_name, company_name, tone,
                    model_provider, active_model, active_model_name,
                    persona, language, fallback_message
                ) VALUES (
                    %s, 'Frosty', %s, 'Professional',
                    'gemini', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
                    '', 'English',
                    'I''m sorry, I didn''t understand that. Can you rephrase?'
                )
            """,
                (tenant_id, company_name),
            )

            DEFAULT_FEATURES = [
                "website_bot", "whatsapp_bot", "email_tool",
                "calendar_tool", "slack_tool", "voice_tool",
                "crm_tool", "social_media_bot",
            ]
            for feat in DEFAULT_FEATURES:
                cur.execute(
                    """
                    INSERT INTO tenant_features (tenant_id, feature, is_enabled)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (tenant_id, feature) DO NOTHING
                """,
                    (tenant_id, feat, feat == "website_bot"),
                )

            conn.commit()
            cur.close()

        finally:
            release_connection(conn)

        new_tenant_id = str(tenant_id)
        # PAYG signup bonus removed — tenants activate via subscription billing.

        subject = "Confirm your Frosty email registration"
        email_body = (
            f"Welcome! Enter the following OTP to verify your email and activate your account:\n\n"
            f"{otp_code}\n\nThis OTP expires in 10 minutes."
        )
        sent = send_system_email(owner_email, subject, email_body)
        if not sent:
            logger.warning(
                "failed_to_send_otp_email_dev_fallback_new email=%s otp=%s",
                owner_email,
                otp_code,
            )

        token = jwt.encode(
            {
                "tenant_id": tenant_id,
                "email": owner_email,
                "scope": "verification",
                "exp": datetime.utcnow() + timedelta(minutes=15),
            },
            settings.JWT_SECRET,
            algorithm="HS256",
        )

        response = JSONResponse(
            {
                "success": True,
                "email_verified": False,
                "token": token,
                "access_token": token,
                "token_type": "bearer",
                "otp_debug_code": otp_code if not sent else None,
                "message": "OTP verification required. Please check your email.",
            }
        )
        response.set_cookie(
            key="frosty_token",
            value=token,
            httponly=True,
            max_age=15 * 60,
            samesite="lax",
            secure=False,
        )
        return response

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── LOGIN ────────────────────────────────────────────────────────────────────
@router.post("/auth/login")
async def login(request: Request):
    try:
        body = await request.json()
        owner_email = body.get("email", "").strip().lower()
        password = body.get("password", "")

        if not owner_email or not password:
            raise HTTPException(
                status_code=400, detail={"error": "Email and password are required"}
            )

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT tenant_id, owner_name, owner_email, password_hash,
                       company_name, api_key,
                       onboarding_completed, onboarding_step, email_verified
                FROM tenants
                WHERE owner_email = %s AND status = 'active'
            """,
                (owner_email,),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        if not row:
            raise HTTPException(
                status_code=401, detail={"error": "Invalid email or password"}
            )

        (
            tenant_id,
            owner_name,
            email,
            pw_hash,
            company_name,
            api_key,
            onboarding_completed,
            onboarding_step,
            email_verified,
        ) = row

        if not pw_hash or not bcrypt.checkpw(password.encode(), pw_hash.encode()):
            raise HTTPException(
                status_code=401, detail={"error": "Invalid email or password"}
            )

        if not email_verified:
            token = jwt.encode(
                {
                    "tenant_id": tenant_id,
                    "email": email,
                    "scope": "verification",
                    "exp": datetime.utcnow() + timedelta(minutes=15),
                },
                settings.JWT_SECRET,
                algorithm="HS256",
            )
            response = JSONResponse(
                status_code=403,
                content={
                    "success": False,
                    "email_verified": False,
                    "error": "Email verification required",
                    "token": token,
                    "access_token": token,
                    "token_type": "bearer",
                    "message": "Please verify your email address to log in.",
                },
            )
            response.set_cookie(
                key="frosty_token",
                value=token,
                httponly=True,
                max_age=15 * 60,
                samesite="lax",
                secure=False,
            )
            return response

        token = jwt.encode(
            {
                "tenant_id": tenant_id,
                "email": email,
                "scope": "full",
                "exp": datetime.utcnow() + timedelta(days=30),
            },
            settings.JWT_SECRET,
            algorithm="HS256",
        )

        response = JSONResponse(
            {
                "success": True,
                "token": token,
                "access_token": token,
                "token_type": "bearer",
                "tenant": {
                    "tenant_id": tenant_id,
                    "owner_name": owner_name,
                    "owner_email": email,
                    "company_name": company_name,
                    "api_key": api_key,
                    "onboarding_completed": onboarding_completed,
                    "onboarding_step": onboarding_step,
                },
            }
        )
        response.set_cookie(
            key="frosty_token",
            value=token,
            httponly=True,
            max_age=30 * 24 * 3600,
            samesite="lax",
            secure=False,
        )
        return response

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── VERIFY EMAIL OTP ─────────────────────────────────────────────────────────
@router.post("/auth/verify-email-otp")
async def verify_email_otp(request: Request):
    try:
        cookie_token = request.cookies.get("frosty_token")
        auth_header = request.headers.get("Authorization", "")
        token = cookie_token or auth_header.replace("Bearer ", "")
        if token == "undefined" or token == "null":
            token = ""

        if not token:
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
            tenant_id = payload.get("tenant_id")
            email = payload.get("email")
            scope = payload.get("scope")
        except jwt.ExpiredSignatureError:
            raise HTTPException(status_code=401, detail={"error": "Session expired"})
        except jwt.InvalidTokenError:
            raise HTTPException(status_code=401, detail={"error": "Invalid token"})

        if scope != "verification" or not tenant_id:
            raise HTTPException(
                status_code=400, detail={"error": "Invalid verification session"}
            )

        body = await request.json()
        otp_code = (body.get("otp_code") or "").strip()
        if not otp_code or len(otp_code) != 6 or not otp_code.isdigit():
            raise HTTPException(
                status_code=400, detail={"error": "Please enter a valid 6-digit OTP"}
            )

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT registration_otp_hash, registration_otp_expires_at, registration_otp_attempts,
                       owner_name, owner_email, company_name, api_key, onboarding_completed, onboarding_step
                FROM tenants
                WHERE tenant_id = %s FOR UPDATE
                """,
                (tenant_id,),
            )
            row = cur.fetchone()
            if not row:
                conn.rollback()
                raise HTTPException(status_code=404, detail={"error": "Account not found"})

            (
                otp_hash,
                expires_at,
                attempts,
                owner_name,
                owner_email,
                company_name,
                api_key,
                onboarding_completed,
                onboarding_step,
            ) = row
            now_utc = datetime.utcnow()

            if expires_at and expires_at < now_utc:
                conn.rollback()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "OTP expired. Please request a new OTP"},
                )

            if not otp_hash:
                conn.rollback()
                raise HTTPException(
                    status_code=400,
                    detail={"error": "No pending OTP. Please request a new OTP"},
                )

            if attempts >= 5:
                cur.execute(
                    "UPDATE tenants SET registration_otp_hash = NULL WHERE tenant_id = %s",
                    (tenant_id,),
                )
                conn.commit()
                raise HTTPException(
                    status_code=400,
                    detail={
                        "error": "Too many wrong attempts. Please request a new OTP"
                    },
                )

            if not bcrypt.checkpw(otp_code.encode(), otp_hash.encode()):
                cur.execute(
                    """
                    UPDATE tenants
                    SET registration_otp_attempts = registration_otp_attempts + 1
                    WHERE tenant_id = %s
                    """,
                    (tenant_id,),
                )
                conn.commit()
                raise HTTPException(
                    status_code=400, detail={"error": "Invalid OTP. Please try again"}
                )

            cur.execute(
                """
                UPDATE tenants
                SET email_verified = TRUE,
                    registration_otp_hash = NULL,
                    registration_otp_expires_at = NULL,
                    registration_otp_attempts = 0,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        rc = get_redis_client()
        if rc:
            try:
                rc.setex(f"email_verified:{tenant_id}", 3600, "true")
            except Exception:
                pass

        token = jwt.encode(
            {
                "tenant_id": tenant_id,
                "email": email,
                "scope": "full",
                "exp": datetime.utcnow() + timedelta(days=30),
            },
            settings.JWT_SECRET,
            algorithm="HS256",
        )

        response = JSONResponse(
            {
                "success": True,
                "token": token,
                "access_token": token,
                "token_type": "bearer",
                "tenant": {
                    "tenant_id": tenant_id,
                    "owner_name": owner_name,
                    "owner_email": owner_email,
                    "company_name": company_name,
                    "api_key": api_key,
                    "onboarding_completed": onboarding_completed,
                    "onboarding_step": onboarding_step,
                },
            }
        )
        response.set_cookie(
            key="frosty_token",
            value=token,
            httponly=True,
            max_age=30 * 24 * 3600,
            samesite="lax",
            secure=False,
        )
        return response

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── RESEND EMAIL OTP ─────────────────────────────────────────────────────────
@router.post("/auth/resend-email-otp")
async def resend_email_otp(request: Request):
    try:
        cookie_token = request.cookies.get("frosty_token")
        auth_header = request.headers.get("Authorization", "")
        token = cookie_token or auth_header.replace("Bearer ", "")
        if token == "undefined" or token == "null":
            token = ""

        if not token:
            raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
            tenant_id = payload.get("tenant_id")
            scope = payload.get("scope")
        except jwt.ExpiredSignatureError:
            raise HTTPException(status_code=401, detail={"error": "Session expired"})
        except jwt.InvalidTokenError:
            raise HTTPException(status_code=401, detail={"error": "Invalid token"})

        if scope != "verification" or not tenant_id:
            raise HTTPException(
                status_code=400, detail={"error": "Invalid verification session"}
            )

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT owner_email, registration_otp_last_sent_at, email_verified
                FROM tenants WHERE tenant_id = %s FOR UPDATE
                """,
                (tenant_id,),
            )
            row = cur.fetchone()
            if not row:
                conn.rollback()
                raise HTTPException(status_code=404, detail={"error": "Account not found"})

            owner_email, last_sent, email_verified = row
            if email_verified:
                conn.rollback()
                raise HTTPException(
                    status_code=400, detail={"error": "Email is already verified"}
                )

            now_utc = datetime.utcnow()
            if last_sent and now_utc - last_sent < timedelta(minutes=1):
                conn.rollback()
                raise HTTPException(
                    status_code=429,
                    detail={"error": "Please wait 1 minute before requesting a new OTP"},
                )

            otp_code = f"{secrets.randbelow(900000) + 100000}"
            otp_hash = bcrypt.hashpw(otp_code.encode(), bcrypt.gensalt()).decode()
            expires_at = now_utc + timedelta(minutes=10)

            cur.execute(
                """
                UPDATE tenants
                SET registration_otp_hash = %s,
                    registration_otp_expires_at = %s,
                    registration_otp_attempts = 0,
                    registration_otp_last_sent_at = %s,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (otp_hash, expires_at, now_utc, tenant_id),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        subject = "Confirm your Frosty email registration"
        email_body = (
            f"Welcome! Enter the following OTP to verify your email and activate your account:\n\n"
            f"{otp_code}\n\nThis OTP expires in 10 minutes."
        )
        sent = send_system_email(owner_email, subject, email_body)
        if not sent:
            logger.warning(
                "failed_to_send_otp_email_dev_fallback_resend email=%s otp=%s",
                owner_email,
                otp_code,
            )

        return JSONResponse(
            {
                "success": True,
                "otp_debug_code": otp_code if not sent else None,
                "message": "A new OTP has been sent. Please check your email.",
            }
        )

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── CHECK EMAIL ──────────────────────────────────────────────────────────────
@router.post("/auth/check-email")
async def check_email(request: Request):
    """Check if an email already exists in tenants table. Used by registration
    Google-prefill flow to prevent duplicate accounts."""
    try:
        body = await request.json()
        email = (body.get("email") or "").strip().lower()
        if not email:
            raise HTTPException(status_code=400, detail={"error": "Email is required"})

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT tenant_id FROM tenants WHERE owner_email = %s LIMIT 1",
                (email,),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        return JSONResponse({"exists": bool(row)})
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── SOCIAL LOGIN ─────────────────────────────────────────────────────────────
@router.post("/auth/social-login")
async def social_login(request: Request):
    try:
        body = await request.json()
        owner_email = (body.get("email") or "").strip().lower()
        owner_name = (body.get("name") or "Google User").strip() or "Google User"
        new_tenant_id = ""

        if not owner_email:
            raise HTTPException(status_code=400, detail={"error": "Email is required"})

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT tenant_id, owner_name, owner_email, company_name,
                       api_key, onboarding_completed, onboarding_step, email_verified
                FROM tenants
                WHERE owner_email = %s
            """,
                (owner_email,),
            )
            row = cur.fetchone()

            if row:
                (
                    tenant_id,
                    resolved_name,
                    email,
                    company_name,
                    api_key,
                    onboarding_completed,
                    onboarding_step,
                    email_verified,
                ) = row
                if not email_verified:
                    cur.execute(
                        "UPDATE tenants SET email_verified = TRUE WHERE tenant_id = %s",
                        (tenant_id,),
                    )
                    conn.commit()
                    rc = get_redis_client()
                    if rc:
                        try:
                            rc.setex(f"email_verified:{tenant_id}", 3600, "true")
                        except Exception:
                            pass
                    row = (
                        tenant_id,
                        resolved_name,
                        email,
                        company_name,
                        api_key,
                        onboarding_completed,
                        onboarding_step,
                        True,
                    )

            if not row:
                tenant_id = str(uuid.uuid4())
                new_tenant_id = str(tenant_id)
                api_key = f"frosty_{tenant_id[:8]}_{secrets.token_urlsafe(24)}"
                cur.execute(
                    """
                    INSERT INTO tenants (
                        tenant_id, owner_name, owner_email, password_hash,
                        company_name, industry, phone, api_key,
                        status,
                        onboarding_completed, onboarding_step,
                        email_verified,
                        created_at, updated_at
                    ) VALUES (
                        %s, %s, %s, %s,
                        %s, %s, %s, %s,
                        'active',
                        FALSE, 1,
                        TRUE,
                        NOW(), NOW()
                    )
                """,
                    (
                        tenant_id,
                        owner_name,
                        owner_email,
                        "",
                        body.get("company_name", ""),
                        body.get("industry", ""),
                        body.get("phone", ""),
                        api_key,
                    ),
                )

                cur.execute(
                    """
                    INSERT INTO bot_config (
                        tenant_id, bot_name, company_name, tone,
                        model_provider, active_model, active_model_name,
                        persona, language, fallback_message
                    ) VALUES (
                        %s, 'Frosty', %s, 'Professional',
                        'gemini', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
                        '', 'English',
                        'I''m sorry, I didn''t understand that. Can you rephrase?'
                    )
                    ON CONFLICT (tenant_id) DO NOTHING
                """,
                    (tenant_id, body.get("company_name", "N/A")),
                )

                conn.commit()

                cur.execute(
                    """
                    SELECT tenant_id, owner_name, owner_email, company_name,
                           api_key, onboarding_completed, onboarding_step, email_verified
                    FROM tenants
                    WHERE owner_email = %s
                """,
                    (owner_email,),
                )
                row = cur.fetchone()

                rc = get_redis_client()
                if rc and row:
                    try:
                        rc.setex(f"email_verified:{row[0]}", 3600, "true")
                    except Exception:
                        pass

            cur.close()
        finally:
            release_connection(conn)

        if new_tenant_id:
            pass  # PAYG signup bonus removed — subscription billing on checkout.

        if not row:
            raise HTTPException(
                status_code=500, detail={"error": "Failed to complete social login"}
            )

        (
            tenant_id,
            resolved_name,
            email,
            company_name,
            api_key,
            onboarding_completed,
            onboarding_step,
            email_verified,
        ) = row

        token = jwt.encode(
            {
                "tenant_id": tenant_id,
                "email": email,
                "scope": "full",
                "exp": datetime.utcnow() + timedelta(days=30),
            },
            settings.JWT_SECRET,
            algorithm="HS256",
        )

        response = JSONResponse(
            {
                "success": True,
                "token": token,
                "access_token": token,
                "token_type": "bearer",
                "tenant": {
                    "tenant_id": tenant_id,
                    "owner_name": resolved_name,
                    "owner_email": email,
                    "company_name": company_name,
                    "api_key": api_key,
                    "onboarding_completed": onboarding_completed,
                    "onboarding_step": onboarding_step,
                },
            }
        )
        response.set_cookie(
            key="frosty_token",
            value=token,
            httponly=True,
            max_age=30 * 24 * 3600,
            samesite="lax",
            secure=False,
        )
        return response

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── ME ───────────────────────────────────────────────────────────────────────
@router.get("/auth/me")
async def me(request: Request):
    try:
        auth_header = request.headers.get("Authorization", "")
        cookie_token = request.cookies.get("frosty_token")
        print(
            f"[DEBUG auth/me] Headers Auth: '{auth_header}' | Cookie: '{cookie_token}'"
        )

        token = cookie_token or auth_header.replace("Bearer ", "")

        # Guard against 'undefined' string from JS localStorage
        if token == "undefined" or token == "null":
            token = ""

        print(f"[DEBUG auth/me] Final token: '{token}'")

        if not token:
            return JSONResponse(
                {"authenticated": False, "tenant": None, "error": "Not authenticated"},
                status_code=200,
            )

        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")

        conn = get_connection()
        try:
            import psycopg2.extras
            cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
            
            # Attempt to fetch with all potential columns (no credit wallets)
            try:
                cur.execute("""
                    SELECT t.*,
                           COALESCE((SELECT SUM(total_tokens) FROM usage_logs WHERE tenant_id = t.tenant_id::text), 0) as total_tokens_from_logs,
                           g.access_token as google_access_token,
                           g.refresh_token as google_refresh_token,
                           g.email as google_email,
                           ts.status as subscription_status,
                           sp.code as plan_code,
                           sp.name as plan_name,
                           COALESCE(cup.used, 0) as conversations_used,
                           COALESCE(cup.limit_snapshot, sp.conversation_limit, 0) as conversation_limit
                    FROM tenants t
                    LEFT JOIN google_oauth_tokens g ON t.tenant_id = g.tenant_id AND g.connected = TRUE
                    LEFT JOIN tenant_subscriptions ts ON ts.tenant_id = t.tenant_id::text
                    LEFT JOIN subscription_plans sp ON sp.id = ts.plan_id
                    LEFT JOIN conversation_usage_periods cup
                      ON cup.tenant_id = t.tenant_id::text
                     AND cup.period_start = ts.period_start
                    WHERE t.tenant_id = %s AND t.status = 'active'
                """, (tenant_id,))
                row = cur.fetchone()
            except Exception:
                try:
                    if getattr(conn, 'closed', 0) == 0:
                        conn.rollback()
                except Exception:
                    pass
                cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
                cur.execute("SELECT * FROM tenants WHERE tenant_id = %s AND status = 'active'", (tenant_id,))
                row = cur.fetchone()
            
            cur.close()
        finally:
            release_connection(conn)

        if not row:
            # Stale JWT from another DB / deleted tenant — soft-fail like expired token
            # so the frontend can clear localStorage and send the user to login.
            return JSONResponse(
                {
                    "authenticated": False,
                    "tenant": None,
                    "error": "Tenant not found. Please log in again.",
                },
                status_code=200,
            )

        # Use dict() to safely use .get() on the row
        row_dict = dict(row)
        tenant_data = {
            "tenant_id": row_dict.get("tenant_id") or row_dict.get("id"),
            "owner_name": row_dict.get("owner_name") or row_dict.get("name"),
            "owner_email": row_dict.get("owner_email") or row_dict.get("email"),
            "company_name": row_dict.get("company_name"),
            "api_key": row_dict.get("api_key"),
            "onboarding_completed": row_dict.get("onboarding_completed") or row_dict.get("onboarding_complete") or False,
            "onboarding_step": row_dict.get("onboarding_step") or 1,
            "phone": row_dict.get("phone"),
            "industry": row_dict.get("industry"),
            "google_access_token": row_dict.get("google_access_token"),
            "google_refresh_token": row_dict.get("google_refresh_token"),
            "google_email": row_dict.get("google_email"),
            "whatsapp_access_token": None,  # never expose; use /whatsapp/status (masked)
            "whatsapp_business_account_id": row_dict.get("whatsapp_business_account_id"),
            "whatsapp_phone_number_id": row_dict.get("whatsapp_phone_number_id"),
            "connected_to_whatsapp": row_dict.get("connected_to_whatsapp"),
            # ─── Subscription billing (legacy credits_* kept as usage aliases) ───
            "credits_remaining": max(
                int(row_dict.get("conversation_limit") or 0) - int(row_dict.get("conversations_used") or 0),
                0,
            ),
            "credits_used": int(row_dict.get("conversations_used") or 0),
            "tokens_used": row_dict.get("total_tokens_from_logs") or row_dict.get("tokens_used") or 0,
            "plan": row_dict.get("plan_code") or row_dict.get("plan") or "none",
            "plan_name": row_dict.get("plan_name"),
            "subscription_status": row_dict.get("subscription_status"),
            "conversation_limit": int(row_dict.get("conversation_limit") or 0),
            "conversations_used": int(row_dict.get("conversations_used") or 0),
            "status": row_dict.get("status") or "active",
            "bot_name": row_dict.get("bot_name"),
        }
        
        return {"tenant": tenant_data}

    except jwt.ExpiredSignatureError:
        return JSONResponse(
            {"authenticated": False, "tenant": None, "error": "Session expired"},
            status_code=200,
        )
    except jwt.InvalidTokenError:
        return JSONResponse(
            {"authenticated": False, "tenant": None, "error": "Invalid token"},
            status_code=200,
        )
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc() # Print to console
        logger.error(f"AUTH ME FAILED: {e}")
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── PROFILE UPDATE ───────────────────────────────────────────────────────────
@router.post("/auth/logout")
async def logout():
    response = JSONResponse({"success": True})
    response.delete_cookie("frosty_token")
    return response


# ── WHATSAPP: SAVE CREDENTIALS ──────────────────────────────────────────────
