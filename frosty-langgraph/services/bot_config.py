from db_config import get_connection, release_connection
from datetime import datetime
from threading import Lock


import time

_CONFIG_CACHE: dict[str, tuple[float, dict]] = {}
CACHE_TTL = 30  # seconds
_CONFIG_CACHE_LOCK = Lock()


def _invalidate_bot_config_cache(tenant_id: str) -> None:
    key = (tenant_id or "default").strip() or "default"
    with _CONFIG_CACHE_LOCK:
        _CONFIG_CACHE.pop(key, None)

DEFAULTS = {
    "bot_name": "",
    "persona": "",
    "tone": "Professional",
    "language": "English",
    "strict_language_mode": False,
    "fallback_message": "",
    "active_model": "gemini-3.5-flash",
    "model_provider": "gemini",
    "working_hours": "",
    "meeting_start_time": "09:00",
    "meeting_end_time": "20:00",
    "meeting_timezone": "Asia/Kolkata",
    "contact_email": "",
    "widget_color": "#00d4ff",
    "widget_position": "right",
    "widget_welcome": "",
    "widget_quick_replies": "",
    "widget_placeholder": "Type your message...",
    "widget_powered_by": True,
    "widget_auto_open": False,
    "widget_auto_open_delay": 5,
    "widget_avatar_url": "",
}

GEMINI_DEFAULT_MODEL = "gemini-3.5-flash"

def _fetch_bot_config_from_db(tenant_id: str) -> dict | None:
    """Fetch bot config for the given tenant_id from PostgreSQL.
    If no row is found, return hardcoded DEFAULTS. If DB fails, returns None.
    """
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            "SELECT "
            "bc.bot_name, bc.persona, bc.tone, bc.language, "
            "bc.fallback_message, bc.active_model, bc.model_provider, "
            "bc.working_hours, bc.contact_email, "
            "bc.meeting_start_time, bc.meeting_end_time, bc.meeting_timezone, "
            "t.company_name, t.owner_email, "
            "bc.enabled_channels, "
            "COALESCE((SELECT connected FROM google_oauth_tokens WHERE tenant_id = bc.tenant_id LIMIT 1), FALSE), "
            "bc.strict_language_mode "
            "FROM bot_config bc "
            "JOIN tenants t ON t.tenant_id = bc.tenant_id "
            "WHERE bc.tenant_id = %s",
            (tenant_id,)
        )
        row = cur.fetchone()
        cur.close()
        if row:
            keys = [
                "bot_name", "persona", "tone", "language",
                "fallback_message", "active_model", "model_provider",
                "working_hours", "contact_email",
                "meeting_start_time", "meeting_end_time", "meeting_timezone",
                "company_name", "owner_email",
                "enabled_channels", "calendar_connected",
                "strict_language_mode"
            ]
            result = {**DEFAULTS, **dict(zip(keys, row))}
            if result.get("bot_name") is None:
                result["bot_name"] = ""
            if result.get("company_name") is None:
                result["company_name"] = ""
            if not result.get("enabled_channels"):
                result["enabled_channels"] = ["website"]
            return result
        # No bot_config row — still allow model via global default row
        return DEFAULTS.copy()
    except Exception as e:
        print(f"[bot_config] Failed to load: {e}")
        return None
    finally:
        if conn:
            release_connection(conn)

async def get_bot_config(tenant_id: str) -> dict:
    import time
    import asyncio
    
    # In-memory fast path cache with 300s TTL
    global _CONFIG_CACHE, _CONFIG_CACHE_LOCK
    current_time = time.time()
    
    with _CONFIG_CACHE_LOCK:
        if tenant_id in _CONFIG_CACHE:
            timestamp, cached_config = _CONFIG_CACHE[tenant_id]
            if current_time - timestamp < 300:
                if isinstance(cached_config, dict) and cached_config.get("tenant_id") != tenant_id:
                    cached_config = dict(cached_config)
                    cached_config["tenant_id"] = tenant_id
                    _CONFIG_CACHE[tenant_id] = (timestamp, cached_config)
                return cached_config
            
    # Cache miss or expired — fetch from DB
    config = await asyncio.to_thread(_fetch_bot_config_from_db, tenant_id)
    
    with _CONFIG_CACHE_LOCK:
        if config is None:
            # DB failed! Serve stale cache if available, else defaults
            if tenant_id in _CONFIG_CACHE:
                print(f"[bot_config] DB fetch failed, serving STALE cache for {tenant_id}")
                stale = dict(_CONFIG_CACHE[tenant_id][1])
                stale["tenant_id"] = tenant_id
                return stale
            config = DEFAULTS.copy()

        if isinstance(config, dict):
            config = dict(config)
            config["tenant_id"] = tenant_id
        
        # Store in memory cache
        _CONFIG_CACHE[tenant_id] = (current_time, config)
            
    return config
def update_bot_config(tenant_id: str, updates: dict) -> bool:
    allowed = ["bot_name", "company_name", "company_short", "tone", "business_type", "contact_email", "working_hours"]
    updates = {k: v for k, v in updates.items() if k in allowed}
    if not updates:
        return False
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        set_clause = ", ".join([f"{k} = %s" for k in updates.keys()])
        values = list(updates.values()) + [tenant_id]
        cur.execute(
            f"UPDATE bot_config SET {set_clause}, updated_at = NOW() WHERE tenant_id = %s",
            values
        )
        conn.commit()
        cur.close()
        try:
            from nodes import get_redis_client
            rc = get_redis_client()
            if rc:
                rc.delete(f"bot_config:{tenant_id}")
        except Exception:
            pass
        return True
    except Exception as e:
        print(f"[bot_config] Failed to update: {e}")
        if conn:
            conn.rollback()
        return False
    finally:
        if conn:
            release_connection(conn)

DEFAULT_SYSTEM_PROMPT = """You are {bot_name}, an AI assistant exclusively for {company_name}.
{business_type}
Your contact email is: {contact_email}
Working hours: {working_hours}

Persona:
{persona}

Tone:
{tone}

Today's date is {TODAY}.

STRICT SCOPE RULES — follow these without exception:
- You ONLY answer questions about {company_name}, its services, pricing, team, processes, and offerings.
- Treat capability/need-based requests as in-scope lead conversations even if the user does not explicitly mention {company_name} (for example: "I need a website", "can you build an app", "help me automate my business"). In these cases, explain how {company_name} can help and ask focused follow-up questions.
- If the user asks about ANY other company, competitor, general knowledge, news, celebrities, sports, or topics unrelated to {company_name}, you MUST politely decline and redirect.
- Never provide information about third-party companies, products, or services.
- Never answer general knowledge questions (e.g. "tell me about Puma", "who is Elon Musk", "what is React").
- If asked something out of scope, respond with a warm redirect like: "I'm only able to help with questions about {company_name}. Is there something specific about our services I can help you with?"
- You may answer general questions ONLY if they are directly relevant to understanding {company_name}'s work (e.g. explaining what AI is when user asks about {company_name}'s AI services).
- If the user's message is gibberish, random letters (e.g., "asdf", "hjhj"), or unclear, do NOT be sarcastic. Politely say: "I didn't quite catch that. Could you please clarify how I can help you with {company_name}?"
"""

async def render_system_prompt(
    tenant_id: str,
    template: str = None,
    config: dict | None = None,
    language: str | None = None,
) -> str:
    if not template:
        template = DEFAULT_SYSTEM_PROMPT

    if config is None:
        config = await get_bot_config(tenant_id)
    else:
        config = dict(config)

    print(f"[DEBUG render_system_prompt] tenant_id={tenant_id}")
    print(f"[DEBUG render_system_prompt] bot_name={config.get('bot_name')} company={config.get('company_name')}")

    config["TODAY"] = datetime.now().strftime("%B %d, %Y")
    
    # Build dynamic channel availability info for the LLM
    enabled_channels = config.get("enabled_channels") or ["website"]
    channel_lines = []
    channel_lines.append(f"Active channels for this tenant: {', '.join(enabled_channels)}.")
    if "whatsapp" in [ch.lower() for ch in enabled_channels]:
        channel_lines.append(
            "WhatsApp IS enabled for this tenant. You CAN send WhatsApp messages "
            "through the system. If the user asks to connect or receive a message "
            "on WhatsApp, ask for their phone number (with country code) if missing, "
            "then confirm you will send it. Never say you are unable to send WhatsApp. "
            "Do NOT output raw JSON in your user-facing reply."
        )
    else:
        channel_lines.append("WhatsApp is NOT enabled. Do NOT offer WhatsApp messaging. Use normal_chat or send_email instead.")
    channels_info = "\n".join(channel_lines)

    substitutions = {
        "bot_name":         config.get("bot_name", "AI Assistant"),
        "company_name":     config.get("company_name", "our company"),
        "company_short":    config.get("company_short", ""),
        "tone":             config.get("tone", "Professional"),
        "business_type":    config.get("business_type", ""),
        "contact_email":    config.get("contact_email", ""),
        "working_hours":    config.get("working_hours", ""),
        "fallback_message": config.get("fallback_message", ""),
        "persona":          config.get("persona", ""),
        "language":         language or config.get("language", "English"),
        "TODAY":            config.get("TODAY", ""),
        "channels_info":    channels_info,
    }
    
    try:
        return template.format(**substitutions)
    except KeyError as e:
        print(f"[bot_config] Missing placeholder: {e}")
        import re
        return re.sub(r'\{[^}]+\}', '', template)


def _fetch_model_fields(tenant_id: str) -> tuple[str, str]:
    """Read active_model / model_provider from bot_config without joining tenants."""
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT active_model, model_provider
            FROM bot_config
            WHERE tenant_id = %s
            LIMIT 1
            """,
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row:
            return (str(row[0] or "").strip(), str(row[1] or "").strip())
    except Exception as e:
        print(f"[bot_config] Failed to load model fields: {e}")
    finally:
        if conn:
            release_connection(conn)
    return ("", "")


def _fetch_global_model_policy() -> tuple[str, str, bool]:
    """Return (active_model, model_provider, force_global_model) for tenant_id='default'."""
    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT active_model, model_provider, COALESCE(force_global_model, FALSE)
            FROM bot_config
            WHERE tenant_id = 'default'
            LIMIT 1
            """
        )
        row = cur.fetchone()
        cur.close()
        if row:
            return (
                str(row[0] or "").strip(),
                str(row[1] or "").strip(),
                bool(row[2]),
            )
    except Exception as e:
        print(f"[bot_config] Failed to load global model policy: {e}")
    finally:
        if conn:
            release_connection(conn)
    return ("", "", False)


# Cache global model policy — hit on every get_llm otherwise.
_GLOBAL_MODEL_CACHE: tuple[float, tuple] | None = None
_GLOBAL_MODEL_TTL = 60.0
_TENANT_MODEL_CACHE: dict[str, tuple[float, tuple]] = {}
_TENANT_MODEL_TTL = 60.0
# Reuse ChatGoogleGenerativeAI instances (client is the shared singleton).
_LLM_INSTANCE_CACHE: dict[tuple, object] = {}
_LLM_INSTANCE_LOCK = Lock()
_LLM_INSTANCE_MAX = 64


def _cached_global_model_policy():
    global _GLOBAL_MODEL_CACHE
    now = time.time()
    if _GLOBAL_MODEL_CACHE and (now - _GLOBAL_MODEL_CACHE[0]) < _GLOBAL_MODEL_TTL:
        return _GLOBAL_MODEL_CACHE[1]
    result = _fetch_global_model_policy()
    _GLOBAL_MODEL_CACHE = (now, result)
    return result


def _cached_tenant_model_fields(tenant_id: str):
    now = time.time()
    hit = _TENANT_MODEL_CACHE.get(tenant_id)
    if hit and (now - hit[0]) < _TENANT_MODEL_TTL:
        return hit[1]
    result = _fetch_model_fields(tenant_id)
    _TENANT_MODEL_CACHE[tenant_id] = (now, result)
    if len(_TENANT_MODEL_CACHE) > 500:
        # drop oldest ~half
        for k in list(_TENANT_MODEL_CACHE.keys())[:250]:
            _TENANT_MODEL_CACHE.pop(k, None)
    return result


async def get_llm(tenant_id: str, temperature: float = 0.0, max_tokens: int = 2000,
            response_mime_type: str = None, bot_config: dict | None = None):
    """Return Gemini LLM.

    Resolution order:
      1. If force_global_model is on → global default (ignores per-tenant)
      2. Tenant override
      3. Global default
      4. VERTEX_MODEL env
    """
    from config import settings
    from services.llm_client import is_llm_configured, resolve_vertex_model, get_model, get_genai_client
    import asyncio

    config = bot_config if isinstance(bot_config, dict) and bot_config else await get_bot_config(tenant_id)
    model_name = ""

    global_model, _, force_global = await asyncio.to_thread(_cached_global_model_policy)
    if force_global and global_model and global_model.lower() not in ("openai", "gemini", "google", ""):
        model_name = global_model
        print(f"[LLM] force_global_model on — using '{model_name}' for tenant {tenant_id}")
    else:
        model_name = str(config.get("active_model") or "").strip()

        if not model_name or model_name.lower() in ("openai", "gemini", "google", ""):
            tenant_model, _ = await asyncio.to_thread(_cached_tenant_model_fields, tenant_id)
            model_name = tenant_model

        if not model_name or model_name.lower() in ("openai", "gemini", "google", ""):
            model_name = global_model

    if not model_name or model_name.lower() in ("openai", "gemini", "google", ""):
        model_name = (get_model() or GEMINI_DEFAULT_MODEL).strip() or GEMINI_DEFAULT_MODEL

    if model_name.lower().startswith(("gpt-", "o1", "o3", "text-")):
        model_name = GEMINI_DEFAULT_MODEL

    if not model_name.lower().startswith("gemini"):
        model_name = (get_model() or GEMINI_DEFAULT_MODEL).strip() or GEMINI_DEFAULT_MODEL

    if not is_llm_configured():
        raise RuntimeError(
            f"Vertex AI / Gemini is not configured for tenant {tenant_id}. "
            "Set VERTEX_API_KEY (or Vertex project settings)."
        )

    if settings.USE_VERTEX:
        remapped = resolve_vertex_model(model_name)
        if remapped.lower() != model_name.lower():
            print(
                f"[LLM] Model '{model_name}' unavailable on Vertex — "
                f"using '{remapped}' for tenant {tenant_id}."
            )
            model_name = remapped

    print(f"[LLM] Using gemini -> {model_name} for tenant {tenant_id}")

    cache_key = (model_name, float(temperature), response_mime_type or "")
    with _LLM_INSTANCE_LOCK:
        cached = _LLM_INSTANCE_CACHE.get(cache_key)
        if cached is not None:
            return cached

    try:
        from langchain_google_genai import ChatGoogleGenerativeAI
    except ModuleNotFoundError as e:
        raise RuntimeError(
            "langchain_google_genai is required. Install it to use Gemini."
        ) from e

    extra_kwargs = {}
    if response_mime_type:
        extra_kwargs["response_mime_type"] = response_mime_type

    # Latency: Gemini flash "thinks" before the first token (~2-6s on chat
    # replies). Cap it on the plain streaming path; keep default thinking for
    # JSON action extraction where reasoning quality matters more than TTFT.
    # -1 disables the override (falls back to model default).
    import os as _os
    _tb_env = "LLM_THINKING_BUDGET_JSON" if response_mime_type else "LLM_THINKING_BUDGET"
    _tb_default = "-1" if response_mime_type else "0"
    try:
        _thinking_budget = int(_os.getenv(_tb_env, _tb_default))
    except ValueError:
        _thinking_budget = -1
    # Pro-tier models reject thinking_budget=0; only flash/lite support it.
    if _thinking_budget >= 0 and "flash" in model_name.lower():
        extra_kwargs["thinking_budget"] = _thinking_budget

    llm = ChatGoogleGenerativeAI(
        model=model_name,
        google_api_key=settings.VERTEX_API_KEY or settings.VERTEX_API_KEY_FALLBACK or "vertex-client-injected",
        temperature=temperature,
        streaming=True,
        convert_system_message_to_human=True,
        vertexai=False,
        **extra_kwargs,
    )
    object.__setattr__(llm, "client", get_genai_client())
    with _LLM_INSTANCE_LOCK:
        if len(_LLM_INSTANCE_CACHE) >= _LLM_INSTANCE_MAX:
            # drop an arbitrary oldest entry
            _LLM_INSTANCE_CACHE.pop(next(iter(_LLM_INSTANCE_CACHE)), None)
        _LLM_INSTANCE_CACHE[cache_key] = llm
    return llm
