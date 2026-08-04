"""
credit_utils.py  —  frosty-langgraph
=====================================
Thin wrapper around credit_engine.atomic_deduct.
Drop-in replacement — same signature as before.
"""

from __future__ import annotations
from typing import Dict, Any

from credit_engine import atomic_deduct, check_credits as _check_credits


async def burn_credits(
    tenant_id:         str,
    tokens_used:       int,
    model:             str = "",
    session_id:        str = "",
    prompt_tokens:     int = 0,
    completion_tokens: int = 0,
    channel:           str = "website_bot",   # maps to bot_wallet.bot_id
) -> Dict[str, Any]:
    """
    Called by normal_chat_node after LLM generation.
    Atomically deducts credits — no race condition, no double-burn.
    """
    return await atomic_deduct(
        tenant_id         = tenant_id,
        tokens_used       = tokens_used,
        model             = model,
        session_id        = session_id,
        prompt_tokens     = prompt_tokens,
        completion_tokens = completion_tokens,
        bot_id            = channel,
    )


async def check_credits(
    tenant_id: str,
    bot_id:    str = "website_bot",
) -> Dict[str, Any]:
    """Pre-flight check before hitting LLM. Does NOT deduct."""
    return await _check_credits(tenant_id=tenant_id, bot_id=bot_id)
