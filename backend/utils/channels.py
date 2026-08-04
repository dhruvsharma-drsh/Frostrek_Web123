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
    """
    enabled: List[str] = bot_config.get("enabled_channels") or ["website"]
    normalized = normalize_channel(channel)

    enabled_normalized = {normalize_channel(ch) for ch in enabled}
    enabled_normalized.add("website")
    return normalized in enabled_normalized
