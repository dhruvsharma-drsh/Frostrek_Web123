"""Checkout: setup, subscribe, addons."""

from __future__ import annotations

import logging
import os
import uuid

logger = logging.getLogger(__name__)

import jwt
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from billing.entitlements import get_tenant_subscription
from billing.ledger import create_charge, mark_charge_paid
from billing.plans import plan_to_dict
from billing.razorpay.orders import create_order
from billing.razorpay.subscriptions import create_subscription
from billing.razorpay.verify import verify_payment_signature
from billing.subscriptions import (
    ensure_subscription_for_setup,
    ensure_tenant_subscription_row,
    get_plan_by_code,
    mark_setup_paid,
    sync_pending_subscription_from_razorpay,
    tenant_has_paid_setup,
)
from config import settings
from db_config import get_pool

router = APIRouter()


def _tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tenant_id = payload.get("tenant_id")
        if not tenant_id:
            raise HTTPException(status_code=401, detail="Invalid token")
        return str(tenant_id)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")


class SetupVerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


class SubscribeRequest(BaseModel):
    plan_code: str


class AddonRequest(BaseModel):
    addon_type: str  # website | whatsapp


class AddonVerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
    addon_type: str


@router.get("/subscription")
async def get_subscription(request: Request):
    tenant_id = _tenant_id(request)
    pool = await get_pool()
    async with pool.acquire() as conn:
        # Heal: if setup charge was paid but subscription row missing/unmarked.
        await tenant_has_paid_setup(conn, tenant_id)
        # Heal: payment succeeded in Razorpay but webhook never marked us active.
        await sync_pending_subscription_from_razorpay(conn, tenant_id)
        sub = await get_tenant_subscription(conn, tenant_id)
    if not sub:
        return {"subscription": None}
    return {
        "subscription": {
            "status": sub.get("status"),
            "plan_code": sub.get("plan_code"),
            "plan_name": sub.get("plan_name"),
            "setup_paid_at": sub.get("setup_paid_at"),
            "setup_waived": sub.get("setup_waived"),
            "period_start": sub.get("period_start"),
            "period_end": sub.get("period_end"),
            "extra_website_count": sub.get("extra_website_count", 0),
            "extra_whatsapp_count": sub.get("extra_whatsapp_count", 0),
            "conversation_limit": sub.get("conversation_limit_effective"),
            "overage_rate_inr": sub.get("overage_rate_inr"),
            "includes_analytics": sub.get("includes_analytics"),
        }
    }


@router.post("/checkout/setup")
async def checkout_setup(request: Request):
    tenant_id = _tenant_id(request)
    pool = await get_pool()
    async with pool.acquire() as conn:
        await ensure_subscription_for_setup(conn, tenant_id)
        if await tenant_has_paid_setup(conn, tenant_id):
            return JSONResponse({"success": True, "already_paid": True})

        plan = await conn.fetchrow(
            "SELECT setup_fee_inr FROM subscription_plans WHERE is_active = TRUE ORDER BY setup_fee_inr LIMIT 1"
        )
        amount = int(plan["setup_fee_inr"]) if plan else 30000

        # Reuse an open pending setup order instead of creating duplicates.
        pending = await conn.fetchrow(
            """
            SELECT razorpay_order_id, amount_inr
            FROM billing_charges
            WHERE tenant_id = $1
              AND charge_type = 'setup'
              AND status = 'pending'
              AND razorpay_order_id IS NOT NULL
            ORDER BY created_at DESC
            LIMIT 1
            """,
            tenant_id,
        )
        if pending and pending["razorpay_order_id"]:
            return {
                "success": True,
                "order_id": pending["razorpay_order_id"],
                "amount_inr": int(pending["amount_inr"] or amount),
                "razorpay_key": settings.RAZORPAY_KEY_ID or os.getenv("RAZORPAY_KEY_ID", ""),
                "reused_pending": True,
            }

        order = create_order(
            amount_inr=amount,
            tenant_id=tenant_id,
            receipt_prefix="setup",
            notes={"charge_type": "setup", "tenant_id": tenant_id},
        )
        await create_charge(
            conn,
            tenant_id=tenant_id,
            charge_type="setup",
            amount_inr=amount,
            idempotency_key=f"setup:{tenant_id}:{order['id']}",
            razorpay_order_id=order["id"],
            metadata={"charge_type": "setup"},
        )
    return {
        "success": True,
        "order_id": order["id"],
        "amount_inr": amount,
        "razorpay_key": settings.RAZORPAY_KEY_ID or os.getenv("RAZORPAY_KEY_ID", ""),
    }


@router.post("/checkout/setup/verify")
async def verify_setup(request: Request, body: SetupVerifyRequest):
    tenant_id = _tenant_id(request)
    verify_payment_signature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)
    pool = await get_pool()
    async with pool.acquire() as conn:
        await ensure_subscription_for_setup(conn, tenant_id)
        await mark_charge_paid(
            conn,
            razorpay_order_id=body.razorpay_order_id,
            razorpay_payment_id=body.razorpay_payment_id,
        )
        await mark_setup_paid(conn, tenant_id)
        sub = await get_tenant_subscription(conn, tenant_id)
    return {
        "success": True,
        "setup_paid_at": sub.get("setup_paid_at") if sub else True,
        "subscription": {
            "status": sub.get("status") if sub else "pending",
            "setup_paid_at": sub.get("setup_paid_at") if sub else True,
            "setup_waived": bool(sub.get("setup_waived")) if sub else False,
            "plan_code": sub.get("plan_code") if sub else "growth",
            "plan_name": sub.get("plan_name") if sub else "Growth",
        },
    }


class SubscribeVerifyRequest(BaseModel):
    razorpay_subscription_id: str | None = None
    razorpay_payment_id: str | None = None
    razorpay_signature: str | None = None


@router.post("/checkout/subscribe")
async def checkout_subscribe(request: Request, body: SubscribeRequest):
    tenant_id = _tenant_id(request)
    plan_code = body.plan_code.lower().strip()
    if plan_code not in ("growth", "dominance"):
        raise HTTPException(status_code=400, detail="Invalid plan")

    pool = await get_pool()
    async with pool.acquire() as conn:
        plan = await get_plan_by_code(conn, plan_code)
        if not plan:
            raise HTTPException(status_code=404, detail="Plan not found")
        sub = await get_tenant_subscription(conn, tenant_id)
        if not sub:
            await ensure_tenant_subscription_row(conn, tenant_id, str(plan["id"]))
            sub = await get_tenant_subscription(conn, tenant_id)
        if not sub.get("setup_paid_at") and not sub.get("setup_waived"):
            raise HTTPException(status_code=402, detail="Setup fee not paid")

        # Already on this active plan — don't open another Razorpay checkout.
        if (
            str(sub.get("status") or "").lower() in ("active", "trialing")
            and str(sub.get("plan_code") or "").lower() == plan_code
        ):
            return {
                "success": True,
                "already_subscribed": True,
                "plan": plan_to_dict(plan),
            }

        # Pending sub already paid in Razorpay — sync instead of charging again.
        synced = await sync_pending_subscription_from_razorpay(conn, tenant_id)
        if synced:
            sub = await get_tenant_subscription(conn, tenant_id)
            if (
                str(sub.get("status") or "").lower() in ("active", "trialing")
                and str(sub.get("plan_code") or "").lower() == plan_code
            ):
                return {
                    "success": True,
                    "already_subscribed": True,
                    "plan": plan_to_dict(plan),
                    "subscription": {
                        "status": sub.get("status"),
                        "plan_code": sub.get("plan_code"),
                        "plan_name": sub.get("plan_name"),
                        "setup_paid_at": sub.get("setup_paid_at"),
                        "period_start": sub.get("period_start"),
                        "period_end": sub.get("period_end"),
                        "conversation_limit": sub.get("conversation_limit_effective"),
                        "overage_rate_inr": sub.get("overage_rate_inr"),
                    },
                }

    try:
        rz_sub = create_subscription(plan_code=plan_code, tenant_id=tenant_id, plan_db_row=dict(plan) if plan else None)
    except ValueError as e:
        logger.error("Checkout subscribe configuration error: %s", e)
        raise HTTPException(status_code=503, detail=str(e)) from e
    except Exception as e:
        logger.error("Checkout subscribe Razorpay gateway error: %s", e, exc_info=True)
        raise HTTPException(status_code=502, detail=f"Razorpay gateway error: {str(e)}") from e

    async with pool.acquire() as conn:
        await conn.execute(
            """
            UPDATE tenant_subscriptions
            SET plan_id = $2::uuid, razorpay_subscription_id = $3, status = 'pending', updated_at = NOW()
            WHERE tenant_id = $1
            """,
            tenant_id,
            str(plan["id"]),
            rz_sub.get("id"),
        )

    return {
        "success": True,
        "subscription_id": rz_sub.get("id"),
        "razorpay_key": settings.RAZORPAY_KEY_ID or os.getenv("RAZORPAY_KEY_ID", ""),
        "plan": plan_to_dict(plan),
    }


@router.post("/checkout/subscribe/verify")
async def verify_subscribe(request: Request, body: SubscribeVerifyRequest):
    """Confirm Razorpay subscription payment and activate locally (webhook-independent)."""
    tenant_id = _tenant_id(request)
    pool = await get_pool()
    async with pool.acquire() as conn:
        if body.razorpay_subscription_id:
            await conn.execute(
                """
                UPDATE tenant_subscriptions
                SET razorpay_subscription_id = $2, updated_at = NOW()
                WHERE tenant_id = $1
                """,
                tenant_id,
                body.razorpay_subscription_id,
            )
        rz = await sync_pending_subscription_from_razorpay(conn, tenant_id)
        sub = await get_tenant_subscription(conn, tenant_id)
        if not sub:
            raise HTTPException(status_code=404, detail="Subscription not found")
        if str(sub.get("status") or "").lower() not in ("active", "trialing") and not rz:
            # Still pending on Razorpay — return current state without failing hard.
            return {
                "success": False,
                "pending": True,
                "subscription": {
                    "status": sub.get("status"),
                    "plan_code": sub.get("plan_code"),
                    "plan_name": sub.get("plan_name"),
                    "setup_paid_at": sub.get("setup_paid_at"),
                },
            }
    return {
        "success": True,
        "subscription": {
            "status": sub.get("status"),
            "plan_code": sub.get("plan_code"),
            "plan_name": sub.get("plan_name"),
            "setup_paid_at": sub.get("setup_paid_at"),
            "period_start": sub.get("period_start"),
            "period_end": sub.get("period_end"),
            "extra_website_count": sub.get("extra_website_count", 0),
            "extra_whatsapp_count": sub.get("extra_whatsapp_count", 0),
            "conversation_limit": sub.get("conversation_limit_effective"),
            "overage_rate_inr": sub.get("overage_rate_inr"),
            "includes_analytics": sub.get("includes_analytics"),
        },
    }


@router.post("/addons/order")
async def addon_order(request: Request, body: AddonRequest):
    tenant_id = _tenant_id(request)
    addon_type = body.addon_type.lower().strip()
    if addon_type not in ("website", "whatsapp"):
        raise HTTPException(status_code=400, detail="Invalid addon type")

    pool = await get_pool()
    async with pool.acquire() as conn:
        sub = await get_tenant_subscription(conn, tenant_id)
        if not sub or sub.get("status") not in ("active", "trialing"):
            raise HTTPException(status_code=402, detail="Active subscription required")
        amount = int(sub.get("addon_price_inr") or 15000)
        order = create_order(
            amount_inr=amount,
            tenant_id=tenant_id,
            receipt_prefix=f"addon_{addon_type}",
            notes={"charge_type": f"addon_{addon_type}", "addon_type": addon_type},
        )
        await create_charge(
            conn,
            tenant_id=tenant_id,
            charge_type=f"addon_{addon_type}",
            amount_inr=amount,
            idempotency_key=f"addon:{addon_type}:{order['id']}",
            razorpay_order_id=order["id"],
            metadata={"addon_type": addon_type},
        )
    return {
        "success": True,
        "order_id": order["id"],
        "amount_inr": amount,
        "razorpay_key": settings.RAZORPAY_KEY_ID or os.getenv("RAZORPAY_KEY_ID", ""),
    }


@router.post("/addons/verify")
async def addon_verify(request: Request, body: AddonVerifyRequest):
    tenant_id = _tenant_id(request)
    verify_payment_signature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)
    addon_type = body.addon_type.lower().strip()
    pool = await get_pool()
    async with pool.acquire() as conn:
        await mark_charge_paid(
            conn,
            razorpay_order_id=body.razorpay_order_id,
            razorpay_payment_id=body.razorpay_payment_id,
        )
        from billing.subscriptions import increment_addon
        await increment_addon(conn, tenant_id, addon_type)
    return {"success": True}
