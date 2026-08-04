"""Legacy PAYG credit helpers — retired. Prefer billing entitlements + conversation meter."""


def tokens_to_credits(tokens: int) -> float:
    return 0.0


def deduct_credits(tenant_id: str, tokens_used: int, description: str = "Bot usage") -> bool:
    return True


def add_credits(tenant_id: str, amount: float, description: str = "Credit top-up") -> bool:
    return False


def get_balance(tenant_id: str) -> dict:
    return {
        "credits_remaining": 0,
        "credits_used": 0,
        "billing": "subscription",
        "reason": "payg_retired",
    }
