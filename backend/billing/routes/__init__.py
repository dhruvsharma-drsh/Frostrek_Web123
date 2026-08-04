"""Billing HTTP routes — mounted at /billing and /api/billing."""

from fastapi import APIRouter

from billing.routes.catalog import router as catalog_router
from billing.routes.checkout import router as checkout_router
from billing.routes.usage import router as usage_router
from billing.routes.webhooks import router as webhooks_router
from billing.routes.admin import router as admin_router

_core = APIRouter()
_core.include_router(catalog_router)
_core.include_router(checkout_router)
_core.include_router(usage_router)
_core.include_router(webhooks_router)
_core.include_router(admin_router)

# Next.js generic rewrite strips /api → backend sees /billing/...
# Direct /api/billing/... also supported for tools and the billing-specific rewrite.
router = APIRouter(tags=["billing"])
router.include_router(_core, prefix="/billing")
router.include_router(_core, prefix="/api/billing")
