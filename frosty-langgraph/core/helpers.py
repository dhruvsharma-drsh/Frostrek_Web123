import json
import re
from typing import cast
from state import State
from logger_config import logger

# ── Conditional RAG gate ──────────────────────────────────────────────────────
# These intents are action-oriented and never need a knowledge-base lookup.
SKIP_RAG_INTENTS: set[str] = {
    "schedule_meeting", "reschedule_meeting",
    "cancel_meeting", "send_email", "send_email_only", "send_proposal",
    "send_whatsapp", "missing_information", "out_of_scope",
    "confirmation_reply", "whatsapp_handoff",
}

# Messages starting with any of these don't need document retrieval.
_ACTION_RAG_SKIP: list[str] = [
    "schedule", "reschedule", "cancel", "book", "appointment",
    "connect with", "connect me", "speak with", "talk to", "get in touch",
    "reach out", "contact", "i want to connect", "i'd like to connect",
    "send email", "send mail", "whatsapp", "proposal", "quote",
]

_FILLER_RAG_SKIP: list[str] = [
    "hi", "hello", "hey", "ok", "okay", "alright",
    "sure", "yes", "no", "nope", "yep",
    "thanks", "thank you", "bye", "goodbye",
]

SKIP_RAG_KEYWORDS: list[str] = _ACTION_RAG_SKIP + _FILLER_RAG_SKIP

_TRANSIENT_FAILURE_MARKERS = (
    "unable to generate a response",
    "couldn't generate a response right now",
    "temporary technical issue",
    "cannot respond at this moment",
    "cannot process your request at this moment",
    "having trouble responding right now",
    "stream interrupted",
)


def safe_json_parse(text: str) -> dict:
    raw = text or ""
    raw = raw.strip()
    
    # Remove markdown fences if present
    raw = raw.replace("```json", "")
    raw = raw.replace("```", "")
    raw = raw.strip()

    decoder = json.JSONDecoder()

    def _raw_obj(s: str):
        obj, _end = decoder.raw_decode(s)
        return obj if isinstance(obj, dict) else None
    
    # Try direct parse first (also tolerates trailing extra text via raw_decode)
    try:
        parsed = _raw_obj(raw)
        if parsed is not None:
            return parsed
    except json.JSONDecodeError:
        pass
    
    # Fix smart quotes
    raw = raw.replace("\u2018", "'")
    raw = raw.replace("\u2019", "'")
    raw = raw.replace("\u201c", '"')
    raw = raw.replace("\u201d", '"')
    
    # Extract from first `{` (handles prose + JSON, or multiple JSON blobs)
    start = raw.find("{")
    if start >= 0:
        try:
            parsed = _raw_obj(raw[start:])
            if parsed is not None:
                return parsed
        except json.JSONDecodeError:
            pass

    match = re.search(r'\{.*\}', raw, re.DOTALL)
    if match:
        try:
            parsed = _raw_obj(match.group())
            if parsed is not None:
                return parsed
        except json.JSONDecodeError:
            pass
    
    # Last resort — if JSON parsing completely fails,
    # safely default to normal chat rather than guessing 
    # intents from the LLM's conversational text which causes hallucinations.
    logger.warning(
        "json_parse_failed raw=%s",
        repr(raw[:100])
    )
    
    return {
        "intent": "normal_chat",
        "reply": raw.strip() if raw.strip() else (
            "I'm here to help with "
            "anything related to Frostrek. "
            "What would you like to know?"
        ),
    }


def _is_transient_failure_reply(text: str) -> bool:
    normalized = " ".join((text or "").lower().split())
    if not normalized:
        return False
    return any(marker in normalized for marker in _TRANSIENT_FAILURE_MARKERS)


def _as_plain_text(content) -> str:
    """Normalize LLM reply payloads (str, list parts, dict blocks) to plain text."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                text = part.get("text")
                if text is not None:
                    parts.append(str(text))
            elif hasattr(part, "text"):
                parts.append(str(getattr(part, "text", "")))
            else:
                parts.append(str(part))
        return "".join(parts)
    if isinstance(content, dict):
        text = content.get("text") or content.get("reply")
        if text is not None:
            return _as_plain_text(text)
    return str(content)


def _extract_llm_usage(response, fallback_model: str = "") -> dict:
    """Best-effort extraction of usage metadata across providers."""
    tokens_used = 0
    prompt_tokens = 0
    completion_tokens = 0
    model = fallback_model or ""

    usage_metadata = getattr(response, "usage_metadata", None)
    if isinstance(usage_metadata, dict):
        tokens_used = int(usage_metadata.get("total_token_count") or usage_metadata.get("total_tokens") or 0)
        prompt_tokens = int(usage_metadata.get("input_tokens") or usage_metadata.get("prompt_tokens") or 0)
        completion_tokens = int(usage_metadata.get("output_tokens") or usage_metadata.get("completion_tokens") or 0)
    elif usage_metadata is not None:
        tokens_used = int(getattr(usage_metadata, "total_token_count", None) or getattr(usage_metadata, "total_tokens", 0) or 0)
        prompt_tokens = int(getattr(usage_metadata, "input_tokens", None) or getattr(usage_metadata, "prompt_tokens", 0) or 0)
        completion_tokens = int(getattr(usage_metadata, "output_tokens", None) or getattr(usage_metadata, "completion_tokens", 0) or 0)

    response_metadata = getattr(response, "response_metadata", None)
    if isinstance(response_metadata, dict):
        token_usage = response_metadata.get("token_usage", {}) or {}
        if not tokens_used:
            tokens_used = int(token_usage.get("total_tokens") or token_usage.get("total_token_count") or 0)
        if not prompt_tokens:
            prompt_tokens = int(token_usage.get("prompt_tokens") or token_usage.get("input_tokens") or 0)
        if not completion_tokens:
            completion_tokens = int(token_usage.get("completion_tokens") or token_usage.get("output_tokens") or 0)

        model_name = response_metadata.get("model_name")
        if model_name:
            model = str(model_name)

    # Some models like gemini-1.5 pass model inside usage_metadata too
    if not model and isinstance(usage_metadata, dict):
        model = usage_metadata.get("model_name", "") or model

    return {
        "tokens_used": max(0, int(tokens_used)),
        "prompt_tokens": max(0, int(prompt_tokens)),
        "completion_tokens": max(0, int(completion_tokens)),
        "model": model,
    }


def _merge_llm_usage(base: dict, extra: dict) -> dict:
    """Aggregate token usage from multiple LLM calls into one payload."""
    merged = {
        "tokens_used": int(base.get("tokens_used", 0) or 0) + int(extra.get("tokens_used", 0) or 0),
        "prompt_tokens": int(base.get("prompt_tokens", 0) or 0) + int(extra.get("prompt_tokens", 0) or 0),
        "completion_tokens": int(base.get("completion_tokens", 0) or 0) + int(extra.get("completion_tokens", 0) or 0),
        "model": str(extra.get("model") or base.get("model") or ""),
    }
    return merged


def needs_rag(message: str) -> bool:
    """Return True only when the message is likely a knowledge-base query.

    Filler words like "okay", "hi", "sure" only skip RAG when the total
    message is short (≤4 words) — "okay" alone is filler, but "okay tell
    me what you can do for me" is a real knowledge query.
    Action keywords like "schedule", "connect with" always skip RAG
    because they signal an action intent, not a knowledge question.
    """
    msg_lower = message.lower().strip()
    word_count = len(msg_lower.split())

    for kw in _ACTION_RAG_SKIP:
        if msg_lower.startswith(kw):
            return False

    for kw in _FILLER_RAG_SKIP:
        if msg_lower.startswith(kw) and word_count <= 4:
            return False

    return True


async def _ensure_bot_config(state: State, tenant_id: str) -> dict:
    """Return preloaded bot_config from state or fetch once and cache on state."""
    preloaded = state.get("bot_config")
    if isinstance(preloaded, dict) and preloaded:
        return preloaded
    from services.bot_config import get_bot_config
    cfg = await get_bot_config(tenant_id)
    state["bot_config"] = cfg
    return cfg
