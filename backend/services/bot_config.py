from db_config import get_connection, release_connection
from datetime import datetime

DEFAULTS = {
    "bot_name": "",
    "persona": "",
    "tone": "Professional",
    "language": "English",
    "fallback_message": "",
    "active_model": "gemini-3.5-flash",
    "model_provider": "gemini",
    "working_hours": "",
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
    "enabled_channels": ["website"],
    "whatsapp_number": None,
    "whatsapp_phone_number_id": None,
    "whatsapp_waba_id": None,
}

GEMINI_DEFAULT_MODEL = "gemini-3.5-flash"


def get_bot_config(tenant_id: str) -> dict:
    """Return bot config for the given tenant_id.
    If no row is found, return hardcoded DEFAULTS.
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
            "bc.enabled_channels, "
            "wc.display_phone_number as whatsapp_number, "
            "wc.whatsapp_phone_number_id, wc.whatsapp_business_account_id as whatsapp_waba_id, "
            "t.company_name, t.owner_email "
            "FROM bot_config bc "
            "JOIN tenants t ON t.tenant_id = bc.tenant_id "
            "LEFT JOIN whatsapp_credentials wc ON t.tenant_id = wc.tenant_id "
            "WHERE bc.tenant_id = %s",
            (tenant_id,),
        )
        row = cur.fetchone()
        cur.close()
        if row:
            keys = [
                "bot_name", "persona", "tone", "language",
                "fallback_message", "active_model", "model_provider",
                "working_hours", "contact_email",
                "enabled_channels", "whatsapp_number",
                "whatsapp_phone_number_id", "whatsapp_waba_id",
                "company_name", "owner_email",
            ]
            result = {**DEFAULTS, **dict(zip(keys, row))}
            if result.get("bot_name") is None:
                result["bot_name"] = ""
            if result.get("company_name") is None:
                result["company_name"] = ""
            return result
    except Exception as e:
        print(f"[bot_config] Failed to load: {e}")
    finally:
        if conn:
            release_connection(conn)
    return DEFAULTS.copy()


def update_bot_config(tenant_id: str, updates: dict) -> bool:
    allowed = [
        "bot_name", "company_name", "company_short", "tone",
        "business_type", "contact_email", "working_hours",
    ]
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
            values,
        )
        conn.commit()
        cur.close()
        return True
    except Exception as e:
        print(f"[bot_config] Failed to update: {e}")
        if conn:
            conn.rollback()
        return False
    finally:
        if conn:
            release_connection(conn)


def render_system_prompt(tenant_id: str, template: str) -> str:
    config = get_bot_config(tenant_id)

    print(f"[DEBUG render_system_prompt] tenant_id={tenant_id}")
    print(
        f"[DEBUG render_system_prompt] bot_name={config.get('bot_name')} "
        f"company={config.get('company_name')}"
    )

    config["TODAY"] = datetime.now().strftime("%B %d, %Y")

    substitutions = {
        "bot_name": config.get("bot_name", "Frosty"),
        "company_name": config.get("company_name", "our company"),
        "company_short": config.get("company_short", ""),
        "tone": config.get("tone", "Professional"),
        "business_type": config.get("business_type", ""),
        "contact_email": config.get("contact_email", ""),
        "working_hours": config.get("working_hours", ""),
        "fallback_message": config.get("fallback_message", ""),
        "persona": config.get("persona", ""),
        "TODAY": config.get("TODAY", ""),
    }

    try:
        return template.format(**substitutions)
    except KeyError as e:
        print(f"[bot_config] Missing placeholder: {e}")
        import re
        return re.sub(r"\{[^}]+\}", "", template)


def get_llm(tenant_id: str, temperature: float = 0.7):
    """Return Gemini LLM — model comes from VERTEX_MODEL env only."""
    from config import settings
    from services.llm_client import is_llm_configured, get_model

    model_name = (get_model() or GEMINI_DEFAULT_MODEL).strip() or GEMINI_DEFAULT_MODEL
    print(f"[LLM] Using gemini → {model_name} for tenant {tenant_id}")

    if not is_llm_configured():
        raise RuntimeError(
            f"Vertex AI / Gemini is not configured for tenant {tenant_id}."
        )

    from langchain_google_genai import ChatGoogleGenerativeAI

    extra_kwargs = {
        "vertexai": getattr(settings, "USE_VERTEX", True),
        "project": settings.VERTEX_PROJECT_ID,
        "location": getattr(settings, "VERTEX_LOCATION", "global"),
        "api_key": settings.VERTEX_API_KEY,
    }

    return ChatGoogleGenerativeAI(
        model=model_name,
        temperature=temperature,
        convert_system_message_to_human=True,
        **extra_kwargs,
    )
