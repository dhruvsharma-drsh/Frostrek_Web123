"""Sessions that must never be billed."""

from __future__ import annotations

_RESERVED_PREFIXES = ("__frosty_", "__warmup", "warmup_", "__internal_")
_RESERVED_EXACT = frozenset({"__frosty_prewarm__", "dashboard_preview"})


def is_billable_session(session_id: str, channel: str = "") -> bool:
    sid = (session_id or "").strip().lower()
    if not sid:
        return False
    if sid in _RESERVED_EXACT:
        return False
    if any(sid.startswith(p) for p in _RESERVED_PREFIXES):
        return False
    if "prewarm" in sid:
        return False
    ch = (channel or "").strip().lower()
    if ch in {"dashboard_preview", "internal", "ops"}:
        return False
    return True
