"""
PAYG billing retired — subscription billing lives in billing.routes.
These endpoints return 410 Gone for backward compatibility.
"""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse

_GONE = {
    "success": False,
    "error": "payg_retired",
    "message": "Pay-as-you-go credits are retired. Use /billing/plans and subscription checkout.",
}

_core = APIRouter()


@_core.get("/payg-config")
async def get_payg_config():
    return JSONResponse(status_code=410, content=_GONE)


@_core.post("/buy-credits")
async def buy_credits():
    return JSONResponse(status_code=410, content=_GONE)


@_core.post("/verify-payment")
async def verify_payment():
    return JSONResponse(status_code=410, content=_GONE)


@_core.get("/transactions")
async def transactions():
    return JSONResponse(status_code=410, content={**_GONE, "transactions": []})


router = APIRouter(tags=["billing-legacy"])
router.include_router(_core, prefix="/billing")
router.include_router(_core, prefix="/api/billing")
