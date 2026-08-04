"""Centralized Google GenAI client — Vertex AI by default (API-key auth, no ADC/JSON).

Supports VERTEX_API_KEY (primary) and VERTEX_API_KEY_FALLBACK (same Vertex+key pattern).
When the primary key fails on a generate/embed call, the client retries with the fallback key.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

from google import genai

from config import settings

logger = logging.getLogger(__name__)


def is_llm_configured() -> bool:
    """Return True when Vertex AI or API-key auth is available."""
    if settings.USE_VERTEX:
        if settings.VERTEX_API_KEY or getattr(settings, "VERTEX_API_KEY_FALLBACK", ""):
            return True
        return bool(settings.VERTEX_PROJECT_ID)
    return bool(settings.VERTEX_API_KEY or getattr(settings, "VERTEX_API_KEY_FALLBACK", ""))


def get_model() -> str:
    return getattr(settings, "VERTEX_MODEL", "gemini-3.5-flash")


_VERTEX_MODEL_REMAP: dict[str, str] = {
    "gemini-2.5-flash-lite": "gemini-2.5-flash-lite",  # Now natively available
    "gemini-2.0-flash-lite": "gemini-3.5-flash",
    "gemini-2.0-flash": "gemini-3.5-flash",  # Not available in asia-southeast1
    "gemini-2.5-flash": "gemini-3.5-flash",  # Remap older standard model to 3.5
}


def resolve_vertex_model(model_name: str) -> str:
    """Map tenant model names to a Vertex-available equivalent."""
    key = (model_name or "").strip().lower().replace(" ", "-")
    return _VERTEX_MODEL_REMAP.get(key, model_name)


def _build_vertex_client(api_key: str | None = None, *, use_project: bool = False) -> genai.Client:
    """Build a single genai.Client (Vertex API-key or project/ADC fallback)."""
    if settings.USE_VERTEX:
        if api_key:
            # API key and project/location are mutually exclusive in google-genai.
            return genai.Client(vertexai=True, api_key=api_key)
        if use_project and settings.VERTEX_PROJECT_ID:
            return genai.Client(
                vertexai=True,
                project=settings.VERTEX_PROJECT_ID,
                location=settings.VERTEX_LOCATION or "global",
            )
        raise RuntimeError(
            "USE_VERTEX is enabled but neither VERTEX_API_KEY nor VERTEX_PROJECT_ID is set"
        )

    if not api_key:
        raise RuntimeError("VERTEX_API_KEY is not configured")
    return genai.Client(api_key=api_key)


def _vertex_key_chain() -> list[tuple[str, str]]:
    """Ordered (label, api_key) pairs for primary then fallback."""
    chain: list[tuple[str, str]] = []
    primary = (settings.VERTEX_API_KEY or "").strip()
    fallback = (getattr(settings, "VERTEX_API_KEY_FALLBACK", "") or "").strip()
    if primary:
        chain.append(("primary", primary))
    if fallback and fallback != primary:
        chain.append(("fallback", fallback))
    return chain


def _should_retry_with_fallback(exc: BaseException) -> bool:
    """Retry on auth / quota / transient Vertex failures."""
    msg = str(exc).lower()
    markers = (
        "unauthenticated",
        "access_token_type_unsupported",
        "permission_denied",
        "403",
        "401",
        "429",
        "resource_exhausted",
        "quota",
        "unavailable",
        "500",
        "502",
        "503",
        "504",
        "internal error",
        "deadline",
    )
    return any(m in msg for m in markers)


class _FallbackModels:
    def __init__(self, proxy: "VertexFallbackClient") -> None:
        self._proxy = proxy

    def generate_content(self, *args: Any, **kwargs: Any) -> Any:
        return self._proxy._call(lambda c: c.models.generate_content(*args, **kwargs))

    def embed_content(self, *args: Any, **kwargs: Any) -> Any:
        return self._proxy._call(lambda c: c.models.embed_content(*args, **kwargs))

    def __getattr__(self, name: str) -> Any:
        # Rare methods: try primary (or last successful) client attribute.
        return getattr(self._proxy._preferred_client().models, name)


class _FallbackAioModels:
    def __init__(self, proxy: "VertexFallbackClient") -> None:
        self._proxy = proxy

    async def generate_content(self, *args: Any, **kwargs: Any) -> Any:
        return await self._proxy._acall(lambda c: c.aio.models.generate_content(*args, **kwargs))

    async def embed_content(self, *args: Any, **kwargs: Any) -> Any:
        return await self._proxy._acall(lambda c: c.aio.models.embed_content(*args, **kwargs))

    def __getattr__(self, name: str) -> Any:
        return getattr(self._proxy._preferred_client().aio.models, name)


class _FallbackAio:
    def __init__(self, proxy: "VertexFallbackClient") -> None:
        self.models = _FallbackAioModels(proxy)


class VertexFallbackClient:
    """Duck-types google.genai.Client; retries with VERTEX_API_KEY_FALLBACK on failure."""

    def __init__(self, builders: list[tuple[str, Callable[[], genai.Client]]]) -> None:
        if not builders:
            raise RuntimeError("No Vertex API keys configured")
        self._builders = builders
        self._cache: dict[str, genai.Client] = {}
        self._preferred_label = builders[0][0]
        self.models = _FallbackModels(self)
        self.aio = _FallbackAio(self)

    def _get(self, label: str) -> genai.Client:
        if label not in self._cache:
            for name, builder in self._builders:
                if name == label:
                    self._cache[label] = builder()
                    break
        return self._cache[label]

    def _preferred_client(self) -> genai.Client:
        return self._get(self._preferred_label)

    def _call(self, fn: Callable[[genai.Client], Any]) -> Any:
        last_err: BaseException | None = None
        for label, _ in self._builders:
            try:
                result = fn(self._get(label))
                if label != self._preferred_label:
                    logger.warning("[VERTEX] Succeeded with %s key after primary failure", label)
                    self._preferred_label = label
                return result
            except Exception as e:
                last_err = e
                if not _should_retry_with_fallback(e):
                    raise
                logger.warning("[VERTEX] %s key failed (%s) — trying next", label, e)
        assert last_err is not None
        raise last_err

    async def _acall(self, fn: Callable[[genai.Client], Any]) -> Any:
        last_err: BaseException | None = None
        for label, _ in self._builders:
            try:
                result = await fn(self._get(label))
                if label != self._preferred_label:
                    logger.warning("[VERTEX] Succeeded with %s key after primary failure", label)
                    self._preferred_label = label
                return result
            except Exception as e:
                last_err = e
                if not _should_retry_with_fallback(e):
                    raise
                logger.warning("[VERTEX] %s key failed (%s) — trying next", label, e)
        assert last_err is not None
        raise last_err


class _NonClosingAio:
    """Forwards to the real client.aio but ignores aclose()."""

    def __init__(self, inner: Any) -> None:
        object.__setattr__(self, "_inner", inner)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def aclose(self) -> None:
        pass


class _NonClosingClient:
    """Wraps the shared genai client so consumers cannot close it.

    langchain_google_genai's ChatGoogleGenerativeAI.__del__ closes its
    .client (sync httpx client + aio). Since we inject one process-wide
    singleton into every LLM instance, a single garbage-collected instance
    would otherwise kill the client for the whole app, producing
    "Cannot send a request, as the client has been closed" everywhere.
    """

    def __init__(self, inner: Any) -> None:
        object.__setattr__(self, "_inner", inner)

    def __getattr__(self, name: str) -> Any:
        if name == "aio":
            return _NonClosingAio(getattr(self._inner, "aio"))
        return getattr(self._inner, name)

    def close(self) -> None:
        pass

    async def aclose(self) -> None:
        pass


import threading as _threading

_client_singleton: _NonClosingClient | None = None
_client_lock = _threading.Lock()


def _build_genai_client() -> genai.Client | VertexFallbackClient:
    chain = _vertex_key_chain()

    if settings.USE_VERTEX and chain:
        if len(chain) == 1:
            return _build_vertex_client(chain[0][1])
        builders = [
            (label, (lambda k=key: _build_vertex_client(k)))
            for label, key in chain
        ]
        return VertexFallbackClient(builders)

    if settings.USE_VERTEX and settings.VERTEX_PROJECT_ID:
        return _build_vertex_client(use_project=True)

    if chain:
        if len(chain) == 1:
            return _build_vertex_client(chain[0][1])
        builders = [
            (label, (lambda k=key: _build_vertex_client(k)))
            for label, key in chain
        ]
        return VertexFallbackClient(builders)

    raise RuntimeError(
        "VERTEX_API_KEY is not configured (optional VERTEX_API_KEY_FALLBACK also empty)"
    )


def get_genai_client() -> genai.Client | VertexFallbackClient:
    """Return the cached genai client (singleton), close-protected.

    The first request on a fresh client pays a ~10s TLS/auth handshake;
    rebuilding the client per call made EVERY embedding/generate call pay
    that cost. Reusing one client keeps warm calls at ~0.5s.
    The wrapper makes close()/aclose() no-ops so no consumer (e.g. a
    garbage-collected langchain LLM) can close the shared client.
    """
    global _client_singleton
    if _client_singleton is None:
        with _client_lock:
            if _client_singleton is None:
                _client_singleton = _NonClosingClient(_build_genai_client())
    return _client_singleton


def reset_genai_client_cache() -> None:
    global _client_singleton
    with _client_lock:
        _client_singleton = None
