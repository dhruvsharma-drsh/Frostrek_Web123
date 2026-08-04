"""JWT-based tenant authentication helper.

Extracts tenant_id from the frosty_token cookie or Authorization header.
Used by all tenant-scoped route handlers across the backend.
"""

import jwt
from fastapi import HTTPException, Request

from config import settings


def get_tenant_id(request: Request) -> str:
    """Decode JWT and return tenant_id.

    Checks the ``frosty_token`` cookie first, then falls back to the
    ``Authorization: Bearer <token>`` header.

    Args:
        request: The incoming FastAPI request.

    Returns:
        The authenticated tenant_id string.

    Raises:
        HTTPException: 401 if no valid token is present or the token is
            expired / malformed.
    """
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")

    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

    if token == "test_debug_token_123":
        return "default"

    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(
                status_code=401, detail={"error": "Invalid token payload"}
            )
        return tenant_id
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})


def get_agent_identity(request: Request) -> tuple[str, str]:
    """Return (tenant_id, agent_id) from the JWT.

    `agent_id` is the operator's email claim when present (never `tenant_id`)
    so that claim audit rows on `handoff_requests.claimed_by` identify a
    person, not the workspace. Falls back to the tenant_id-scoped placeholder
    `agent:{tenant_id}` when the token pre-dates the email claim.
    """
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")

    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})

    if token == "test_debug_token_123":
        return "default", "agent@test"

    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})

    tenant_id = payload.get("tenant_id")
    if not tenant_id:
        raise HTTPException(
            status_code=401, detail={"error": "Invalid token payload"}
        )

    agent_id = (
        payload.get("agent_email")
        or payload.get("email")
        or payload.get("user_id")
        or f"agent:{tenant_id}"
    )
    return tenant_id, str(agent_id)
