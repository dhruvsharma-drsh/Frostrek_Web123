from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import JSONResponse
import uuid, secrets, bcrypt, jwt, os, urllib.parse, base64, json, requests, time
from datetime import datetime, timedelta
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id
from utils.sanitization import mask_email_for_logs as _mask_email_for_logs, mask_phone_for_logs as _mask_phone_for_logs
import logging
from cryptography.fernet import Fernet

logger = logging.getLogger(__name__)

router = APIRouter()

@router.post("/auth/whatsapp/save")
async def whatsapp_save(request: Request):
    """
    Manual WhatsApp credentials → whatsapp_credentials (encrypted) per tenant.
    Body: { tenant_id, whatsapp_access_token, whatsapp_business_account_id, whatsapp_phone_number_id }
    """
    from services.token_crypto import encrypt_secret

    try:
        body = await request.json()
        # Prefer JWT tenant; fall back to body for Next.js server routes
        try:
            tenant_id = _get_tenant_id(request)
        except Exception:
            tenant_id = (body.get("tenant_id") or body.get("tenantId") or "").strip()

        wa_access_token = (body.get("whatsapp_access_token") or "").strip()
        wa_business_account_id = (body.get("whatsapp_business_account_id") or "").strip()
        wa_phone_number_id = (body.get("whatsapp_phone_number_id") or "").strip()
        display_phone = (body.get("display_phone_number") or "").strip() or None

        if wa_access_token.startswith("•"):
            raise HTTPException(
                status_code=400,
                detail={"error": "Token looks masked. Paste a full Meta access token."},
            )

        if not all([tenant_id, wa_access_token, wa_business_account_id, wa_phone_number_id]):
            raise HTTPException(
                status_code=400, detail={"error": "All four fields are required."}
            )

        enc_token = encrypt_secret(wa_access_token)

        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO whatsapp_credentials
                    (tenant_id, whatsapp_access_token, whatsapp_phone_number_id,
                     whatsapp_business_account_id, display_phone_number, is_active)
                VALUES (%s, %s, %s, %s, %s, TRUE)
                ON CONFLICT (tenant_id) DO UPDATE SET
                    whatsapp_access_token = EXCLUDED.whatsapp_access_token,
                    whatsapp_phone_number_id = EXCLUDED.whatsapp_phone_number_id,
                    whatsapp_business_account_id = EXCLUDED.whatsapp_business_account_id,
                    display_phone_number = COALESCE(EXCLUDED.display_phone_number, whatsapp_credentials.display_phone_number),
                    is_active = TRUE,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (
                    tenant_id,
                    enc_token,
                    wa_phone_number_id,
                    wa_business_account_id,
                    display_phone,
                ),
            )
            cur.execute(
                """
                UPDATE whatsapp_credentials
                SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
                WHERE whatsapp_phone_number_id = %s AND tenant_id <> %s
                """,
                (wa_phone_number_id, tenant_id),
            )
            cur.execute(
                """
                UPDATE tenants
                SET connected_to_whatsapp = TRUE, updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)

        logger.info(
            "whatsapp_credentials_saved_encrypted tenant=%s waba=%s phone=%s",
            tenant_id,
            wa_business_account_id,
            wa_phone_number_id,
        )
        return {"success": True, "message": "WhatsApp credentials saved."}

    except HTTPException:
        raise
    except Exception as e:
        logger.error("whatsapp_save_failed: %s", e)
        raise HTTPException(status_code=500, detail={"error": str(e)})


# ── WHATSAPP: DEBUG TOKEN INSPECTION ────────────────────────────────────────
@router.post("/auth/whatsapp/debug")
async def whatsapp_debug(request: Request):
    """
    Exchange a Meta auth code and return all raw Graph API responses for debugging.
    Body: { code: string }
    """
    import httpx

    body = await request.json()
    code = body.get("code", "")
    app_id = os.getenv("NEXT_PUBLIC_META_APP_ID", "")
    app_secret = os.getenv("META_APP_SECRET", "")
    app_token = f"{app_id}|{app_secret}"
    result: dict = {}

    async with httpx.AsyncClient(timeout=15) as client:
        # 1. Exchange code for user token
        token_resp = await client.get(
            "https://graph.facebook.com/v19.0/oauth/access_token",
            params={"client_id": app_id, "client_secret": app_secret, "code": code},
        )
        token_data = token_resp.json()
        result["token_exchange"] = token_data
        if token_data.get("error") or not token_data.get("access_token"):
            return JSONResponse(result)

        token = token_data["access_token"]

        # 2. Debug token — scopes + granular target_ids
        debug_resp = await client.get(
            "https://graph.facebook.com/v19.0/debug_token",
            params={"input_token": token, "access_token": app_token},
        )
        result["debug_token"] = debug_resp.json()

        # 3. /me?fields=whatsapp_business_accounts (whatsapp_business_management scope)
        me_resp = await client.get(
            "https://graph.facebook.com/v19.0/me",
            params={
                "fields": "id,name,whatsapp_business_accounts{id,name}",
                "access_token": token,
            },
        )
        result["me_with_waba"] = me_resp.json()

        # 4. /me/businesses (needs business_management — may fail)
        biz_resp = await client.get(
            "https://graph.facebook.com/v19.0/me/businesses",
            params={"fields": "id,name", "access_token": token},
        )
        result["me_businesses"] = biz_resp.json()

        # 5. App Token strategy — app's own business → owned/client WABAs
        app_info_resp = await client.get(
            f"https://graph.facebook.com/v19.0/{app_id}",
            params={"fields": "id,name,business", "access_token": app_token},
        )
        app_info = app_info_resp.json()
        result["app_info"] = app_info

        app_biz_id = (app_info.get("business") or {}).get("id")
        if app_biz_id:
            owned = await client.get(
                f"https://graph.facebook.com/v19.0/{app_biz_id}/owned_whatsapp_business_accounts",
                params={"fields": "id,name,currency", "access_token": app_token},
            )
            result["app_owned_wabas"] = owned.json()

            client_wabas = await client.get(
                f"https://graph.facebook.com/v19.0/{app_biz_id}/client_whatsapp_business_accounts",
                params={"fields": "id,name", "access_token": app_token},
            )
            result["app_client_wabas"] = client_wabas.json()

        # 6. Per-business WABA query (if /me/businesses succeeded)
        result["waba_per_business"] = []
        for biz in result["me_businesses"].get("data") or []:
            owned = await client.get(
                f"https://graph.facebook.com/v19.0/{biz['id']}/owned_whatsapp_business_accounts",
                params={"fields": "id,name,currency", "access_token": token},
            )
            client_wabas = await client.get(
                f"https://graph.facebook.com/v19.0/{biz['id']}/client_whatsapp_business_accounts",
                params={"fields": "id,name", "access_token": token},
            )
            result["waba_per_business"].append(
                {
                    "business_id": biz["id"],
                    "business_name": biz.get("name"),
                    "owned_wabas": owned.json(),
                    "client_wabas": client_wabas.json(),
                }
            )

    return JSONResponse(result)


# ---- Admin Panel Route ----


@router.get("/whatsapp/status")
async def whatsapp_status(request: Request):
    """Check if WhatsApp is connected for this tenant. Never returns raw token."""
    from services.token_crypto import mask_secret

    try:
        tenant_id = _get_tenant_id(request)
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT display_phone_number, whatsapp_phone_number_id, is_active,
                       whatsapp_access_token, whatsapp_business_account_id
                FROM whatsapp_credentials
                WHERE tenant_id = %s AND is_active = TRUE
                ORDER BY updated_at DESC LIMIT 1
            """,
                (tenant_id,),
            )
            row = cur.fetchone()
            cur.close()
        finally:
            release_connection(conn)

        if row and row[2]:
            return JSONResponse(
                {
                    "connected": True,
                    "phone_number": row[0] or "",
                    "phone_number_id": row[1] or "",
                    "access_token": mask_secret(row[3] or ""),
                    "access_token_set": bool(row[3]),
                    "waba_id": row[4] or "",
                }
            )
        return JSONResponse({"connected": False, "access_token_set": False})
    except Exception as e:
        return JSONResponse({"connected": False, "access_token_set": False})

@router.get("/debug_creds")
async def debug_creds():
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute("SELECT tenant_id, whatsapp_phone_number_id, display_phone_number, is_active FROM whatsapp_credentials")
        rows = cur.fetchall()
        cur.close()
        from db_config import release_connection
        release_connection(conn)
        return {"creds": rows}
    except Exception as e:
        return {"error": str(e)}


@router.delete("/whatsapp/disconnect")
async def whatsapp_disconnect(request: Request):
    """Disconnect WhatsApp for this tenant."""
    try:
        tenant_id = _get_tenant_id(request)
        conn = get_connection()
        try:
            cur = conn.cursor()
            # Update whatsapp_credentials table (consolidated table)
            cur.execute(
                "UPDATE whatsapp_credentials SET is_active = FALSE, updated_at = NOW() WHERE tenant_id = %s",
                (tenant_id,),
            )
            # Also update tenants table for backward compatibility
            cur.execute(
                "UPDATE tenants SET connected_to_whatsapp = FALSE, updated_at = NOW() WHERE tenant_id = %s",
                (tenant_id,),
            )
            conn.commit()
            cur.close()
        finally:
            release_connection(conn)
        return JSONResponse({"success": True})
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


