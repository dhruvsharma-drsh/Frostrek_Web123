import time
import hashlib
import redis
from config import settings
from logger_config import logger

# Redis client singleton
_redis_client = None

# Fallback in-memory cache
_memory_cache: dict = {}

_GREETING_MESSAGES = frozenset({
    "hi",
    "hello",
    "hey",
    "hiya",
    "good morning",
    "good afternoon",
    "good evening",
})


def is_greeting_message(message: str) -> bool:
    normalized = (message or "").lower().strip().rstrip("!.?")
    return normalized in _GREETING_MESSAGES


def get_redis_client():
    global _redis_client
    if _redis_client is None:
        try:
            _redis_client = redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
                retry_on_timeout=True,
                health_check_interval=30,
            )
            _redis_client.ping()
            print(f"[REDIS] Connected successfully via {settings.REDIS_URL}")
        except Exception as e:
            print(f"[REDIS] Connection failed: {e}")
            print("[REDIS] Falling back to in-memory cache")
            _redis_client = None
    return _redis_client


def check_meeting_rate_limit(tenant_id: str, attendee_email: str) -> bool:
    """
    Check if the user has exceeded their meeting booking limit.
    Returns True if allowed, False if exceeded.
    """
    client = get_redis_client()
    if not client:
        return True  # Fail open if no redis
    
    # User chose max 5 meetings per 24 hours
    limit = 5
    window = 86400
    
    key = f"rate_limit:meetings:{tenant_id}:{attendee_email}"
    try:
        current_count = client.get(key)
        if current_count and int(current_count) >= limit:
            return False
            
        client.incr(key)
        if not current_count:
            client.expire(key, window)
    except Exception as e:
        logger.warning(f"Failed to check meeting rate limit: {e}")
        
    return True


def get_cache_key(message: str, tenant_id: str = "default", session_id: str = "") -> str:
    normalized = message.lower().strip()
    return f"frosty:reply:{hashlib.md5(f'{tenant_id}:{session_id}:{normalized}'.encode()).hexdigest()}"


def _read_cache_key(key: str) -> str | None:
    client = get_redis_client()
    if client:
        try:
            value = client.get(key)
            if value:
                return value
        except Exception as e:
            print(f"[REDIS] Get failed: {e}")

    if key in _memory_cache:
        entry = _memory_cache[key]
        if time.time() - entry["ts"] < 3600:
            return entry["reply"]
        del _memory_cache[key]
    return None


def _write_cache_key(key: str, reply: str) -> None:
    client = get_redis_client()
    if client:
        try:
            client.setex(key, 3600, reply)
            return
        except Exception as e:
            print(f"[REDIS] Set failed: {e}")
    _memory_cache[key] = {"reply": reply, "ts": time.time()}


def get_cached_response(message: str, tenant_id: str = "default", session_id: str = "") -> str | None:
    keys = [get_cache_key(message, tenant_id, session_id)]
    if session_id and is_greeting_message(message):
        tenant_key = get_cache_key(message, tenant_id, "")
        if tenant_key not in keys:
            keys.append(tenant_key)

    for key in keys:
        value = _read_cache_key(key)
        if value:
            print(f"[CACHE HIT] {message[:40]}")
            return value
    return None


def set_cached_response(message: str, reply: str, tenant_id: str = "default", session_id: str = ""):
    skip_keywords = [
        "book", "meeting", "schedule", "cancel",
        "reschedule", "slot", "available", "lead",
        "contact", "call me", "email me", "name",
        "phone", "appointment", "whatsapp"
    ]
    if any(kw in message.lower() for kw in skip_keywords):
        return
    if len(reply) > 500:
        return

    keys = {get_cache_key(message, tenant_id, session_id)}
    if is_greeting_message(message):
        keys.add(get_cache_key(message, tenant_id, ""))

    for key in keys:
        _write_cache_key(key, reply)
    print(f"[CACHE SET] {message[:40]}")


def prewarm_cache():
    """Clear stale hardcoded greeting cache entries so LLM-generated greetings are used."""
    stale_messages = list(_GREETING_MESSAGES) + ["who are you", "what can you do"]
    client = get_redis_client()
    for msg in stale_messages:
        if client:
            try:
                client.delete(get_cache_key(msg))
                client.delete(get_cache_key(msg, session_id=""))
            except Exception:
                pass
        for key in list(_memory_cache.keys()):
            if msg in key:
                _memory_cache.pop(key, None)
    print("[CACHE] Cleared stale hardcoded greeting cache entries")
