from fastapi import APIRouter, Request, HTTPException, Depends, Header
from typing import Optional
from pydantic import BaseModel
from fastapi.responses import JSONResponse, RedirectResponse
import os, urllib.parse, logging, requests
from datetime import datetime
from db_config import get_connection, release_connection
from config import settings
from utils.auth import get_tenant_id as _get_tenant_id

logger = logging.getLogger(__name__)

router = APIRouter()

@router.get("/auth/slack")
async def slack_auth(tenant_id: str = "default"):
    """
    Step 1: Generate Slack OAuth URL.
    Admin panel opens this in a popup.
    """
    from config import settings

    if not settings.SLACK_CLIENT_ID:
        raise HTTPException(status_code=500, detail="SLACK_CLIENT_ID not configured")
    params = urllib.parse.urlencode(
        {
            "client_id": settings.SLACK_CLIENT_ID,
            "scope": ",".join(
                [
                    "chat:write",
                    "chat:write.public",
                    "channels:read",
                    "incoming-webhook",
                ]
            ),
            "redirect_uri": (f"{settings.BASE_URL}/auth/slack/callback"),
            "state": tenant_id,
        }
    )
    auth_url = f"https://slack.com/oauth/v2/authorize?{params}"
    return {"success": True, "auth_url": auth_url}


@router.get("/auth/slack/callback")
async def slack_callback(code: str = None, state: str = "default", error: str = None):
    """
    Step 2: Slack redirects here after
    admin approves. Exchange code for
    bot token. Store in DB. Close popup.
    """
    from config import settings

    if error:
        return HTMLResponse(
            content=f"""
        <script>
          window.opener && window.opener
            .postMessage({{
              type: 'SLACK_AUTH_ERROR',
              error: '{error}'
            }}, '*');
          window.close();
        </script>
        """
        )

    if not code:
        return HTMLResponse(
            content="""
        <script>
          window.opener && window.opener
            .postMessage({{
              type: 'SLACK_AUTH_ERROR',
              error: 'no_code'
            }}, '*');
          window.close();
        </script>
        """
        )

    try:
        # Exchange code for token
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://slack.com/api/oauth.v2.access",
                data={
                    "client_id": settings.SLACK_CLIENT_ID,
                    "client_secret": settings.SLACK_CLIENT_SECRET,
                    "code": code,
                    "redirect_uri": (f"{settings.BASE_URL}/auth/slack/callback"),
                },
            )
        data = resp.json()

        if not data.get("ok"):
            raise Exception(data.get("error", "oauth_failed"))

        bot_token = data["access_token"]
        team_name = data.get("team", {}).get("name", "")
        authed_user = data.get("authed_user", {}).get("id", "")
        incoming = data.get("incoming_webhook", {})
        channel_id = incoming.get("channel_id", "")
        channel_name = incoming.get("channel", "")

        # Save to DB
        from session_store import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO slack_tokens
            (tenant_id, bot_token,
             channel_id, channel_name,
             team_name, authed_user,
             updated_at)
            VALUES (%s,%s,%s,%s,%s,%s,NOW())
            ON CONFLICT (tenant_id)
            DO UPDATE SET
              bot_token    = EXCLUDED.bot_token,
              channel_id   = EXCLUDED.channel_id,
              channel_name = EXCLUDED.channel_name,
              team_name    = EXCLUDED.team_name,
              authed_user  = EXCLUDED.authed_user,
              updated_at   = NOW()
            """,
            (state, bot_token, channel_id, channel_name, team_name, authed_user),
        )
        conn.commit()
        cur.close()
        release_connection(conn)

        return HTMLResponse(
            content=f"""
        <script>
          window.opener && window.opener
            .postMessage({{
              type: 'SLACK_AUTH_SUCCESS',
              team: '{team_name}',
              channel: '{channel_name}'
            }}, '*');
          window.close();
        </script>
        """
        )

    except Exception as e:
        logger.error("slack_callback error: %s", e)
        return HTMLResponse(
            content=f"""
        <script>
          window.opener && window.opener
            .postMessage({{
              type: 'SLACK_AUTH_ERROR',
              error: '{str(e)}'
            }}, '*');
          window.close();
        </script>
        """
        )


@router.get("/auth/slack/status")
async def slack_status(tenant_id: str = "default"):
    """
    Check if Slack is connected
    for this tenant.
    """
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT channel_name, team_name
            FROM slack_tokens
            WHERE tenant_id = %s
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        release_connection(conn)

        if row:
            return {"connected": True, "channel": row[0], "team": row[1]}
        return {"connected": False}

    except Exception as e:
        logger.error("slack_status error: %s", e)
        return {"connected": False}


@router.delete("/auth/slack/disconnect")
async def slack_disconnect(tenant_id: str = "default", x_admin_key: str = Header(None)):
    """
    Disconnect Slack for this tenant.
    """
    if x_admin_key != settings.ADMIN_KEY:
        raise HTTPException(status_code=403, detail="Forbidden")
    try:
        from db_config import get_connection, release_connection

        conn = get_connection()
        cur = conn.cursor()
        cur.execute("DELETE FROM slack_tokens WHERE tenant_id = %s", (tenant_id,))
        conn.commit()
        cur.close()
        release_connection(conn)
        return {"success": True}
    except Exception as e:
        logger.error("slack_disconnect error: %s", e)
        raise HTTPException(status_code=500, detail=str(e))


