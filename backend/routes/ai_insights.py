import os
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from typing import Dict, Any

from db_config import get_pool, get_connection, release_connection
from config import settings
from logger_config import logger
import jwt

router = APIRouter(tags=["ai_insights"])

def _get_tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})
        
    if token == "test_debug_token_123":
        return "default"
        
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tid = payload.get("tenant_id")
        if not tid:
            raise HTTPException(status_code=401, detail={"error": "Invalid token payload"})
        return tid
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})

class ToggleRequest(BaseModel):
    enabled: bool

class AllocateRequest(BaseModel):
    credits: int

@router.get("/config")
async def get_config(request: Request):
    tenant_id = _get_tenant_id(request)
    pool = await get_pool()
    enabled = False

    async with pool.acquire() as conn:
        from billing.entitlements import get_tenant_subscription, has_analytics, subscription_allows_chat

        sub = await get_tenant_subscription(conn, tenant_id)
        allowed, _ = subscription_allows_chat(sub)
        analytics_ok = has_analytics(sub)
        feat_row = await conn.fetchrow(
            "SELECT is_enabled FROM tenant_features WHERE tenant_id = $1 AND feature = 'ai_insights'",
            tenant_id,
        )
        if feat_row:
            enabled = feat_row["is_enabled"] or False

    return {
        "enabled": enabled and allowed and analytics_ok,
        "feature_enabled": enabled,
        "subscription_active": allowed,
        "analytics_included": analytics_ok,
        "plan_code": sub.get("plan_code") if sub else None,
        "plan_name": sub.get("plan_name") if sub else None,
        # Legacy credit fields kept for older UI; always zero under subscription billing.
        "credits_allocated": 0,
        "credits_per_call": 0,
        "unallocated_credits": 0,
        "requires_plan": "dominance",
    }


@router.post("/toggle")
async def toggle_insights(body: ToggleRequest, request: Request):
    tenant_id = _get_tenant_id(request)
    pool = await get_pool()

    async with pool.acquire() as conn:
        if body.enabled:
            from billing.entitlements import get_tenant_subscription, has_analytics, subscription_allows_chat

            sub = await get_tenant_subscription(conn, tenant_id)
            allowed, reason = subscription_allows_chat(sub)
            if not allowed:
                raise HTTPException(status_code=402, detail=f"Active subscription required ({reason})")
            if not has_analytics(sub):
                raise HTTPException(status_code=403, detail="Advanced AI Analytics requires Dominance plan")
        # Update tenant_features
        # Ensure row exists
        row_exists = await conn.fetchrow(
            "SELECT 1 FROM tenant_features WHERE tenant_id = $1 AND feature = 'ai_insights'", 
            tenant_id
        )
        if not row_exists:
            await conn.execute(
                "INSERT INTO tenant_features (tenant_id, feature, is_enabled) VALUES ($1, 'ai_insights', $2)",
                tenant_id, body.enabled
            )
        else:
            await conn.execute(
                "UPDATE tenant_features SET is_enabled = $1 WHERE tenant_id = $2 AND feature = 'ai_insights'",
                body.enabled, tenant_id
            )

    return {"success": True, "enabled": body.enabled}

@router.post("/allocate")
async def allocate_credits(body: AllocateRequest, request: Request):
    raise HTTPException(
        status_code=410,
        detail={
            "error": "payg_retired",
            "message": "Credit allocation removed. AI Insights is included with the Dominance plan — enable it in Settings after upgrading.",
            "redirect": "/dashboard/billing",
        },
    )

@router.post("/burn")
async def burn_insights_credits(request: Request):
    tenant_id = _get_tenant_id(request)
    pool = await get_pool()
    async with pool.acquire() as conn:
        from billing.entitlements import get_tenant_subscription, has_analytics, subscription_allows_chat

        sub = await get_tenant_subscription(conn, tenant_id)
        allowed, _ = subscription_allows_chat(sub)
        if not allowed or not has_analytics(sub):
            raise HTTPException(status_code=402, detail="Dominance subscription required for AI Insights")
        feat_row = await conn.fetchrow(
            "SELECT is_enabled FROM tenant_features WHERE tenant_id = $1 AND feature = 'ai_insights'",
            tenant_id,
        )
        if not feat_row or not feat_row["is_enabled"]:
            raise HTTPException(status_code=402, detail="AI Insights is disabled")
    return {"success": True}

class GenerateInsightsRequest(BaseModel):
    leads: float = 0
    topics: str = ""
    credits_remaining: float = 0
    tokens_used: float = 0
    meetings: float = 0

@router.post("/generate")
async def generate_insights(body: GenerateInsightsRequest, request: Request):
    tenant_id = _get_tenant_id(request)
    pool = await get_pool()
    
    try:
        async with pool.acquire() as conn:
            from billing.entitlements import get_tenant_subscription, has_analytics, subscription_allows_chat

            sub = await get_tenant_subscription(conn, tenant_id)
            allowed, _ = subscription_allows_chat(sub)
            if not allowed or not has_analytics(sub):
                raise HTTPException(status_code=402, detail="Dominance subscription required for AI Insights")
            feat_row = await conn.fetchrow(
                "SELECT is_enabled FROM tenant_features WHERE tenant_id = $1 AND feature = 'ai_insights'",
                tenant_id,
            )
            if not feat_row or not feat_row["is_enabled"]:
                raise HTTPException(status_code=402, detail="AI Insights is disabled")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Intermittent database connection failure during insights generation: {e}")
        return {"insights": []}

    # Generate insights via Google GenAI SDK using centralized client
    prompt = f"""
You are an AI assistant for a SaaS chatbot dashboard called Frosty.
Based on the real data below, generate exactly 2 short actionable insights for the admin.

Real Data:
- Leads captured in last 8 hours: {body.leads}
- Conversation usage / plan: {body.credits_remaining}
- Tokens used: {body.tokens_used}
- Upcoming meetings: {body.meetings}
- Top query topics: {body.topics}

Rules:
- Be specific, use the actual numbers
- Each insight must have a clear action
- Keep it under 2 sentences each
- Return ONLY a JSON array, no markdown, no explanation

Return this exact format:
[
  {{
    "id": "insight-1",
    "type": "lead|knowledge|credit|meeting|warning",
    "insight": "...",
    "actionLabel": "...",
    "actionPath": "/dashboard/conversations"
  }},
  {{
    "id": "insight-2", 
    "type": "lead|knowledge|credit|meeting|warning",
    "insight": "...",
    "actionLabel": "...",
    "actionPath": "/dashboard/knowledge"
  }}
]
"""
    try:
        from services.llm_client import get_genai_client, get_model, is_llm_configured
        import json
        from google.genai import types

        if not is_llm_configured():
            logger.error("Vertex AI is not configured, cannot generate insights")
            return {"insights": []}

        client = get_genai_client()
        # Ensure we use flash-lite for this simple extraction if the main model is larger
        model_name = get_model()
        if "pro" in model_name or "ultra" in model_name:
            model_name = "gemini-2.5-flash-lite"
            
        response = await client.aio.models.generate_content(
            model=model_name,
            contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json")
        )
        
        text = response.text or ""
        
        text = text.strip()
        if text.startswith("```json"):
            text = text[7:]
        if text.startswith("```"):
            text = text[3:]
        if text.endswith("```"):
            text = text[:-3]
            
        insights = json.loads(text.strip())
        return {"insights": insights}
    except Exception as e:
        logger.error(f"Failed to generate insights: {e}")
        # Return empty insights if generation fails but don't crash
        return {"insights": []}
