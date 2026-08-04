from app import app
from routes.service_onboarding_router import router as service_onboarding_router
from routes.wallet_router import router as wallet_router


# Compatibility entrypoint for deployments using `main:app`.
# Guard prevents duplicate route registration when app.py already includes this router.
if not any(getattr(route, "path", "") == "/api/onboarding/start" for route in app.routes):
    app.include_router(service_onboarding_router, prefix="/api/onboarding")

# Guard prevents duplicate route registration when app.py already includes this router.
if not any(getattr(route, "path", "") == "/api/wallet/balance" for route in app.routes):
    app.include_router(wallet_router, prefix="/api/wallet")
