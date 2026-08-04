"""
Process-level admission control for high concurrency (100 tenants × 100 users).

10k concurrent *sessions* does not mean 10k simultaneous LLM/DB calls.
Most users are idle on websockets; only in-flight messages need capacity.
This module bounds expensive work per worker process and coalesces stampedes.
"""
from __future__ import annotations

import asyncio
import os
import time
from typing import Any, Awaitable, Callable, TypeVar

T = TypeVar("T")

# Tunables — sized for one worker behind a load balancer.
# Horizontal scale: N workers × these caps ≈ cluster capacity.
MAX_INFLIGHT_CHAT = int(os.getenv("MAX_INFLIGHT_CHAT", "120"))
MAX_INFLIGHT_LLM = int(os.getenv("MAX_INFLIGHT_LLM", "64"))
MAX_INFLIGHT_EMBED = int(os.getenv("MAX_INFLIGHT_EMBED", "32"))
MAX_INFLIGHT_RAG = int(os.getenv("MAX_INFLIGHT_RAG", "80"))

# When embed slots are > this fraction busy, prefer keyword RAG (degrade gracefully).
EMBED_PRESSURE_RATIO = float(os.getenv("EMBED_PRESSURE_RATIO", "0.75"))

_chat_sem: asyncio.Semaphore | None = None
_llm_sem: asyncio.Semaphore | None = None
_embed_sem: asyncio.Semaphore | None = None
_rag_sem: asyncio.Semaphore | None = None

# singleflight: identical key → one shared Future
_inflight: dict[str, asyncio.Future] = {}
_inflight_lock: asyncio.Lock | None = None

# cheap gauges (approximate; not cross-process)
_embed_in_use = 0
_embed_in_use_lock: asyncio.Lock | None = None


def _loop_sem(existing: asyncio.Semaphore | None, value: int) -> asyncio.Semaphore:
    if existing is None:
        return asyncio.Semaphore(value)
    return existing


def chat_semaphore() -> asyncio.Semaphore:
    global _chat_sem
    _chat_sem = _loop_sem(_chat_sem, MAX_INFLIGHT_CHAT)
    return _chat_sem


def llm_semaphore() -> asyncio.Semaphore:
    global _llm_sem
    _llm_sem = _loop_sem(_llm_sem, MAX_INFLIGHT_LLM)
    return _llm_sem


def embed_semaphore() -> asyncio.Semaphore:
    global _embed_sem
    _embed_sem = _loop_sem(_embed_sem, MAX_INFLIGHT_EMBED)
    return _embed_sem


def rag_semaphore() -> asyncio.Semaphore:
    global _rag_sem
    _rag_sem = _loop_sem(_rag_sem, MAX_INFLIGHT_RAG)
    return _rag_sem


def embed_under_pressure() -> bool:
    """True when this worker's embed slots are mostly taken."""
    if MAX_INFLIGHT_EMBED <= 0:
        return False
    return (_embed_in_use / MAX_INFLIGHT_EMBED) >= EMBED_PRESSURE_RATIO


async def acquire_embed_slot(timeout: float = 2.0) -> bool:
    """Try to reserve an embed slot. False → caller should use keyword RAG."""
    global _embed_in_use, _embed_in_use_lock
    if _embed_in_use_lock is None:
        _embed_in_use_lock = asyncio.Lock()
    sem = embed_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=timeout)
    except asyncio.TimeoutError:
        return False
    async with _embed_in_use_lock:
        _embed_in_use += 1
    return True


async def release_embed_slot() -> None:
    global _embed_in_use, _embed_in_use_lock
    if _embed_in_use_lock is None:
        _embed_in_use_lock = asyncio.Lock()
    async with _embed_in_use_lock:
        _embed_in_use = max(0, _embed_in_use - 1)
    embed_semaphore().release()


async def singleflight(key: str, factory: Callable[[], Awaitable[T]]) -> T:
    """
    Coalesce concurrent identical work (RAG stampede protection).
    100 users asking the same question → one retrieve, N waiters share the result.
    """
    global _inflight_lock
    if _inflight_lock is None:
        _inflight_lock = asyncio.Lock()

    async with _inflight_lock:
        existing = _inflight.get(key)
        if existing is not None and not existing.done():
            waiter: asyncio.Future = existing
        else:
            loop = asyncio.get_running_loop()
            waiter = loop.create_future()
            _inflight[key] = waiter

            async def _run() -> None:
                try:
                    result = await factory()
                    if not waiter.done():
                        waiter.set_result(result)
                except Exception as exc:
                    if not waiter.done():
                        waiter.set_exception(exc)
                finally:
                    async with _inflight_lock:
                        if _inflight.get(key) is waiter:
                            _inflight.pop(key, None)

            asyncio.create_task(_run())

    return await asyncio.shield(waiter)


async def with_semaphore(
    sem: asyncio.Semaphore,
    awaitable_factory: Callable[[], Awaitable[T]],
    *,
    timeout: float | None = None,
    on_busy: Callable[[], Awaitable[T]] | None = None,
) -> T:
    """Run work under a semaphore; optionally degrade when saturated."""
    try:
        if timeout is None:
            await sem.acquire()
        else:
            await asyncio.wait_for(sem.acquire(), timeout=timeout)
    except asyncio.TimeoutError:
        if on_busy is not None:
            return await on_busy()
        raise
    try:
        return await awaitable_factory()
    finally:
        sem.release()


def capacity_snapshot() -> dict[str, Any]:
    return {
        "max_inflight_chat": MAX_INFLIGHT_CHAT,
        "max_inflight_llm": MAX_INFLIGHT_LLM,
        "max_inflight_embed": MAX_INFLIGHT_EMBED,
        "max_inflight_rag": MAX_INFLIGHT_RAG,
        "embed_in_use": _embed_in_use,
        "embed_under_pressure": embed_under_pressure(),
        "singleflight_keys": len(_inflight),
        "ts": time.time(),
    }
