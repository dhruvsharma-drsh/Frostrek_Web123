"""LLM provider and model normalization.

All provider/model mapping logic lives here so route handlers and services
can validate and normalize user-supplied model names consistently.
"""

import logging
from typing import Optional

from fastapi import HTTPException

logger = logging.getLogger("backend")

OPENAI_MODEL_PREFIXES = ("gpt-", "o1", "o3", "text-")
GEMINI_DEFAULT_MODEL = "gemini-3.5-flash"


def infer_provider_from_model(model_name: str) -> Optional[str]:
    """Infer the LLM provider from a model name string.

    Args:
        model_name: The model identifier (e.g. ``gemini-3.5-flash``).

    Returns:
        ``"gemini"`` if matched, else ``None``.
    """
    normalized = (model_name or "").strip().lower()
    if not normalized:
        return None
    if normalized.startswith("gemini"):
        return "gemini"
    if normalized.startswith(OPENAI_MODEL_PREFIXES):
        return "gemini"
    return None


def normalize_provider_model(provider: str, model_name: str) -> tuple[str, str]:
    """Validate and normalize a provider + model pair.

    Forces all providers to ``gemini`` and remaps legacy OpenAI model
    names to the current Gemini default.

    Args:
        provider: Raw provider string from the client.
        model_name: Raw model name string from the client.

    Returns:
        A ``(provider, model_name)`` tuple, both normalized.

    Raises:
        HTTPException: 400 if the provider is unsupported or model is empty.
    """
    normalized_provider = (provider or "").strip().lower()
    normalized_model = (model_name or "").strip()

    if normalized_provider in ("google", "openai", ""):
        normalized_provider = "gemini"

    if normalized_provider != "gemini":
        raise HTTPException(
            status_code=400, detail="Invalid provider. Only gemini is supported."
        )
    if not normalized_model:
        raise HTTPException(status_code=400, detail="Model name required")

    if normalized_model.lower().startswith(OPENAI_MODEL_PREFIXES) or normalized_model.lower() in (
        "openai", "gpt-4o-mini", "gpt-4o", "gpt-4-turbo"
    ):
        normalized_model = GEMINI_DEFAULT_MODEL

    inferred_provider = infer_provider_from_model(normalized_model)
    if inferred_provider and inferred_provider != normalized_provider:
        logger.warning(
            "normalizing_provider_model_mismatch provider=%s model=%s normalized_provider=%s",
            normalized_provider,
            normalized_model,
            inferred_provider,
        )
        normalized_provider = inferred_provider

    if not normalized_model.lower().startswith("gemini"):
        normalized_model = GEMINI_DEFAULT_MODEL

    return "gemini", normalized_model
