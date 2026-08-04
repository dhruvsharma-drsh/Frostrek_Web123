"""Centralized Redis client singletons (sync + async).

All modules that need Redis should import from here instead of creating
their own connections.  Both clients are lazily initialised on first use.
"""

import logging

import redis
import redis.asyncio as aioredis

from config import settings

logger = logging.getLogger("backend")

_redis_client = None
_async_redis_client = None


def get_redis_client():
    """Return a synchronous Redis client (lazy singleton).

    Returns:
        A ``redis.Redis`` instance connected to ``settings.REDIS_URL``,
        or ``None`` if the connection fails.
    """
    global _redis_client
    if _redis_client is None:
        try:
            _redis_client = redis.from_url(settings.REDIS_URL, decode_responses=True)
            _redis_client.ping()
        except Exception as exc:
            logger.warning("Failed to connect to Redis: %s", exc)
            _redis_client = None
    return _redis_client


def get_async_redis_client():
    """Return an async Redis client (lazy singleton).

    Returns:
        A ``redis.asyncio`` client connected to ``settings.REDIS_URL``,
        or ``None`` if initialisation fails.
    """
    global _async_redis_client
    if _async_redis_client is None:
        try:
            _async_redis_client = aioredis.from_url(
                settings.REDIS_URL, decode_responses=True
            )
        except Exception as exc:
            logger.warning("Failed to connect to async Redis: %s", exc)
            _async_redis_client = None
    return _async_redis_client
