"""FastAPI dependency that gates requests by enabled channel.

Usage (when ready to apply):

    from middleware.channel_guard import require_channel

    @app.post("/chat/stream")
    async def chat_stream(
        ...,
        bot_config: dict = Depends(require_channel("website")),
    ):
        # bot_config is the full tenant config dict, ready for reuse
        ...
"""

from fastapi import HTTPException

from services.bot_config import get_bot_config
from utils.channels import is_channel_enabled


def require_channel(channel: str):
    """Return a FastAPI-compatible dependency function.

    The returned callable accepts ``tenant_id`` as a path/query parameter,
    fetches the tenant's bot config via :func:`get_bot_config` (which already
    uses the Redis cache layer), checks whether *channel* is enabled, and
    either returns the config dict or raises ``403``.

    Args:
        channel: The channel slug to enforce, e.g. ``"website"`` or
                 ``"whatsapp"``.

    Returns:
        A dependency function suitable for ``Depends(...)``.
    """

    def _dependency(tenant_id: str) -> dict:
        config = get_bot_config(tenant_id)

        if not is_channel_enabled(config, channel):
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "channel_not_enabled",
                    "channel": channel,
                },
            )

        return config

    return _dependency
