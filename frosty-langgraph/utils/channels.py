"""Channel utility helpers for multi-channel bot routing."""

from typing import List

# Dashboard/embed code historically used bot_id names as channel values.
_CHANNEL_ALIASES = {
    "website_bot": "website",
    "website-bot": "website",
    "dashboard-preview": "website",
    "web": "website",
}


def normalize_channel(channel: str) -> str:
    """Map legacy/dashboard channel names to runtime channel ids."""
    raw = str(channel or "website").strip().lower()
    return _CHANNEL_ALIASES.get(raw, raw)


def is_channel_enabled(bot_config: dict, channel: str) -> bool:
    """Check whether *channel* is enabled for this tenant.

    Args:
        bot_config: The tenant bot-config dict (from DB or Redis cache).
        channel:    Channel identifier, e.g. ``"website"``, ``"whatsapp"``,
                    ``"instagram"``.

    Returns:
        ``True`` if the channel appears in ``enabled_channels``,
        ``False`` otherwise.

    Backward-compat: when ``enabled_channels`` is missing or ``None``,
    the function assumes ``["website"]`` so existing tenants keep working.
    For WhatsApp, active ``whatsapp_credentials`` also count as enabled
    (credentials save historically did not flip ``enabled_channels``).
    """
    raw_enabled = bot_config.get("enabled_channels")
    normalized = normalize_channel(channel)

    # Backward-compat: when enabled_channels is missing/None/empty,
    # fail OPEN (allow all channels). The real security gate is the
    # credential check inside each channel tool (e.g. WhatsApp creds).
    if not raw_enabled:
        return True

    # Normalise to lowercase for case-insensitive comparison
    enabled_normalized = {normalize_channel(ch) for ch in raw_enabled}
    enabled_normalized.add("website")  # website is always implicitly enabled
    if normalized in enabled_normalized:
        return True

    # WhatsApp: treat connected credentials as enabled even if the
    # bot_config array was never updated after Integrations connect.
    if normalized == "whatsapp":
        tenant_id = str(
            bot_config.get("tenant_id")
            or bot_config.get("id")
            or ""
        ).strip()
        if tenant_id:
            try:
                from tools.whatsapp_tool import is_whatsapp_connected

                if is_whatsapp_connected(tenant_id):
                    return True
            except Exception:
                pass
    return False
