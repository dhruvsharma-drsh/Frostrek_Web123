"""
RAG engine — embedding + pgvector retrieval.
"""
import asyncio
import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor

logger = logging.getLogger(__name__)

class _SkipVectorSearch(Exception):
    """Sentinel: skip vector search, fall through to text search."""
    pass

_embedding_cache: dict = {}
_empty_kb_memory: dict[str, float] = {}
_EMPTY_KB_TTL = 300
# Positive cache: tenants confirmed to HAVE embedded chunks. Avoids running
# the EXISTS query on every single message.
_kb_has_chunks_memory: dict[str, float] = {}
_HAS_KB_TTL = 300

# Dedicated pool so embedding API calls are never starved by DB to_thread
# workers blocked on getconn under pool contention.
_EMBED_WORKERS = int(os.getenv("RAG_EMBED_WORKERS", "16"))
_embed_executor = ThreadPoolExecutor(max_workers=_EMBED_WORKERS, thread_name_prefix="rag-embed")
_EMBED_CACHE_TTL = int(os.getenv("RAG_EMBED_CACHE_TTL", "3600"))
_EMBED_MEM_MAX = int(os.getenv("RAG_EMBED_MEM_MAX", "4096"))
_RAG_RESULT_TTL = int(os.getenv("RAG_RESULT_TTL", "1800"))

_KEYWORD_STOP = frozenset({
    "what", "which", "where", "when", "your", "you", "the", "and", "are",
    "is", "of", "for", "with", "have", "has", "this", "that", "from", "about",
    "tell", "please", "can", "could", "would", "does", "do", "how", "who",
    "a", "an", "to", "in", "on", "my", "me", "we", "our", "their",
})


def _mark_tenant_kb_empty(tenant_id: str) -> None:
    if not tenant_id:
        return
    _empty_kb_memory[tenant_id] = time.time() + _EMPTY_KB_TTL
    try:
        from session_store import _get_redis
        rc = _get_redis()
        if rc:
            rc.setex(f"rag_empty:{tenant_id}", _EMPTY_KB_TTL, "1")
    except Exception:
        pass


def _clear_tenant_kb_empty(tenant_id: str) -> None:
    """Call after new chunks are written so retrieval resumes immediately."""
    if not tenant_id:
        return
    _empty_kb_memory.pop(tenant_id, None)
    try:
        from session_store import _get_redis
        rc = _get_redis()
        if rc:
            rc.delete(f"rag_empty:{tenant_id}")
    except Exception:
        pass


async def _tenant_kb_is_empty(tenant_id: str) -> bool:
    if not tenant_id:
        return False
    now = time.time()
    # Redis is authoritative: document upload (backend process) deletes the
    # key so a fresh KB becomes visible here immediately. The in-memory flag
    # is only a fallback when Redis is down.
    try:
        from session_store import _get_redis
        rc = _get_redis()
        if rc:
            if rc.get(f"rag_empty:{tenant_id}"):
                _empty_kb_memory[tenant_id] = now + _EMPTY_KB_TTL
                return True
            _empty_kb_memory.pop(tenant_id, None)
            return False
    except Exception:
        pass
    expiry = _empty_kb_memory.get(tenant_id)
    return bool(expiry and expiry > now)


async def _tenant_has_embedded_chunks(tenant_id: str) -> bool:
    """One cheap EXISTS query — avoids embedding when KB is empty."""
    import asyncio as _asyncio
    from db_config import get_connection, release_connection

    conn = await _asyncio.to_thread(get_connection)
    try:
        cur = conn.cursor()
        sql = (
            "SELECT EXISTS("
            "SELECT 1 FROM knowledge_base_gemini "
            "WHERE embedding IS NOT NULL"
        )
        params: list = []
        if tenant_id:
            sql += " AND tenant_id = %s"
            params.append(tenant_id)
        sql += " LIMIT 1)"
        await _asyncio.to_thread(cur.execute, sql, tuple(params))
        row = await _asyncio.to_thread(cur.fetchone)
        cur.close()
        return bool(row and row[0])
    finally:
        await _asyncio.to_thread(release_connection, conn)

def _trim_embed_mem_cache() -> None:
    """Bound process-local embed cache so long-running workers don't OOM."""
    if len(_embedding_cache) <= _EMBED_MEM_MAX:
        return
    # Drop oldest half (dict preserves insertion order on 3.7+)
    drop = len(_embedding_cache) - (_EMBED_MEM_MAX // 2)
    for k in list(_embedding_cache.keys())[:drop]:
        _embedding_cache.pop(k, None)


async def get_embedding(text: str) -> list:
    import hashlib
    import json
    from google.genai import types
    from services.llm_client import get_genai_client
    from services.concurrency import acquire_embed_slot, release_embed_slot

    key = hashlib.md5(text.lower().strip().encode()).hexdigest()
    if key in _embedding_cache:
        return _embedding_cache[key]

    # Shared Redis cache — critical for multi-worker / 100×100 load.
    redis_key = f"rag_embed:{key}"
    try:
        from session_store import _get_redis
        rc = _get_redis()
        if rc:
            cached = await asyncio.to_thread(rc.get, redis_key)
            if cached:
                emb = json.loads(cached)
                _embedding_cache[key] = emb
                _trim_embed_mem_cache()
                return emb
    except Exception:
        rc = None

    got_slot = await acquire_embed_slot(timeout=1.5)
    if not got_slot:
        raise TimeoutError("embed semaphore saturated")

    def _embed_once():
        client = get_genai_client()
        # MUST match the model used to embed the stored chunks
        # (backend upload + scraper both use gemini-embedding-001 @ 768 dims).
        return client.models.embed_content(
            model="gemini-embedding-001",
            contents=text,
            config=types.EmbedContentConfig(output_dimensionality=768),
        )

    try:
        loop = asyncio.get_running_loop()
        try:
            response = await loop.run_in_executor(_embed_executor, _embed_once)
        except RuntimeError as e:
            if "closed" not in str(e).lower():
                raise
            from services.llm_client import reset_genai_client_cache
            reset_genai_client_cache()
            response = await loop.run_in_executor(_embed_executor, _embed_once)
        embedding = list(response.embeddings[0].values)
    finally:
        await release_embed_slot()

    _embedding_cache[key] = embedding
    _trim_embed_mem_cache()
    try:
        if rc:
            await asyncio.to_thread(
                rc.setex, redis_key, _EMBED_CACHE_TTL, json.dumps(embedding)
            )
    except Exception:
        pass
    return embedding


def _query_keywords(query: str) -> list[str]:
    """Extract meaningful tokens for ILIKE fallback (full-phrase ILIKE rarely hits)."""
    tokens = re.findall(r"[a-z0-9]{3,}", (query or "").lower())
    out: list[str] = []
    seen: set[str] = set()
    for t in tokens:
        if t in _KEYWORD_STOP or t in seen:
            continue
        seen.add(t)
        out.append(t)
        if len(out) >= 5:
            break
    return out


def _format_chunk_text(category: str | None, chunk_text: str) -> str:
    text = (chunk_text or "").strip()
    if category:
        return f"[{category}] {text}"
    return text


async def keyword_retrieve(query: str, top_k: int = 2, tenant_id: str | None = None) -> list:
    """Fast non-embedding search — used when vector path is slow or times out."""
    # Use the background pool so keyword rescue doesn't fight the main
    # request pool (profile/history/vector) under contention.
    try:
        from db_config import get_bg_connection as _get_conn, release_bg_connection as _release
    except Exception:
        from db_config import get_connection as _get_conn, release_connection as _release

    keywords = _capability_search_keywords() if is_capability_query(query) else _query_keywords(query)
    if not keywords:
        return []

    t0 = time.time()
    conn = await asyncio.to_thread(_get_conn)
    try:
        cur = conn.cursor()
        # Prefer chunks matching the most distinctive tokens.
        conditions = " OR ".join(["chunk_text ILIKE %s"] * len(keywords))
        sql = f"""
            SELECT chunk_text, category, source_url
            FROM knowledge_base_gemini
            WHERE ({conditions})
        """
        params: list = [f"%{kw}%" for kw in keywords]
        if tenant_id:
            sql += " AND tenant_id = %s"
            params.append(tenant_id)
        sql += " LIMIT %s"
        params.append(max(top_k * 3, 6))

        await asyncio.to_thread(cur.execute, sql, tuple(params))
        rows = await asyncio.to_thread(cur.fetchall)
        cur.close()
    finally:
        await asyncio.to_thread(_release, conn)

    # Rank by how many keywords appear in the chunk.
    scored = []
    for chunk_text, cat, source_url in rows:
        lower = (chunk_text or "").lower()
        hits = sum(1 for kw in keywords if kw in lower)
        if hits <= 0:
            continue
        scored.append({
            "text": _format_chunk_text(cat, chunk_text),
            "score": 0.35 + 0.1 * hits,
            "category": cat,
            "source_url": source_url,
        })
    scored.sort(key=lambda x: x["score"], reverse=True)
    results = scored[:top_k]
    logger.info(
        "[RAG] keyword fallback: %d chunks in %.2fs (keys=%s)",
        len(results), time.time() - t0, keywords,
    )
    return results

_CAPABILITY_PHRASES = (
    "what can you do", "what you can do", "what do you do", "what can you",
    "what are your services", "your services", "tell me about yourself",
    "how can you help", "what help", "what do you offer", "what youu can do",
    "what can u do", "what do u do", "how do you help", "what services",
)


def is_capability_query(query: str) -> bool:
    q = (query or "").lower().strip()
    return any(p in q for p in _CAPABILITY_PHRASES)


def _capability_search_keywords() -> list[str]:
    return ["service", "offer", "consult", "help", "about", "study"]


CATEGORY_KEYWORDS = {
    "services":  [
        "service", "offer", "provide", "do you do", "what do you", "capability",
        "solution", "help with", "what can you", "what you can", "what can u",
        "how can you help", "what help", "what do you offer",
    ],
    "pricing":   ["price", "cost", "how much", "fee", "charge", "rate", "package", "plan", "afford", "budget", "payment"],
    "company":   ["about", "who are you", "company", "team", "founded", "history", "background", "mission", "vision"],
    "faq":       ["how does", "how do", "how can", "question", "explain", "understand", "work", "process"],
    "policies":  ["policy", "refund", "cancel", "term", "condition", "guarantee", "return", "rule", "hour", "timing"],
    "products":  ["product", "item", "buy", "purchase", "order", "stock", "available", "feature", "spec"],
    "contact":   ["contact", "reach", "address", "location", "phone", "email", "visit", "find you", "where"],
}

def detect_category(query: str) -> str | None:
    """Detect the most likely category from the user query."""
    if is_capability_query(query):
        return "services"
    query_lower = query.lower()
    scores = {}
    for category, keywords in CATEGORY_KEYWORDS.items():
        score = sum(1 for kw in keywords if kw in query_lower)
        if score > 0:
            scores[category] = score
    if not scores:
        return None
    return max(scores, key=scores.get)


async def fallback_retrieve(tenant_id: str, top_k: int = 3) -> list:
    """Return representative KB chunks when query-specific retrieval finds nothing."""
    if not tenant_id:
        return []
    try:
        from db_config import get_bg_connection as _get_conn, release_bg_connection as _release
    except Exception:
        from db_config import get_connection as _get_conn, release_connection as _release

    t0 = time.time()
    conn = await asyncio.to_thread(_get_conn)
    try:
        cur = conn.cursor()
        sql = """
            SELECT chunk_text, category, source_url
            FROM knowledge_base_gemini
            WHERE tenant_id = %s
              AND chunk_text IS NOT NULL
              AND length(chunk_text) > 50
            ORDER BY
                CASE
                    WHEN source_url ~* '^https?://[^/]+/?$' THEN 0
                    WHEN chunk_text ILIKE '%%service%%'
                      OR chunk_text ILIKE '%%offer%%'
                      OR chunk_text ILIKE '%%about%%'
                      OR chunk_text ILIKE '%%consult%%' THEN 1
                    ELSE 2
                END,
                created_at ASC
            LIMIT %s
        """
        await asyncio.to_thread(cur.execute, sql, (tenant_id, top_k))
        rows = await asyncio.to_thread(cur.fetchall)
        cur.close()
    finally:
        await asyncio.to_thread(_release, conn)

    results = [
        {
            "text": _format_chunk_text(cat, chunk_text),
            "score": 0.4,
            "category": cat,
            "source_url": source_url,
        }
        for chunk_text, cat, source_url in rows
    ]
    logger.info(
        "[RAG] tenant fallback: %d chunks in %.2fs for tenant %s",
        len(results), time.time() - t0, tenant_id,
    )
    return results


async def retrieve(query: str, top_k: int = 2, tenant_id: str = None, top_k_override: int = None, category: str = None) -> list:
    """
    High-concurrency retrieval:
    - Redis + singleflight coalesce identical queries (stampede protection)
    - Under embed pressure → keyword-only (graceful degrade)
    - Otherwise race vector + keyword within a short budget
    """
    import hashlib
    import json
    from services.concurrency import (
        embed_under_pressure,
        rag_semaphore,
        singleflight,
        with_semaphore,
    )

    # Skip for very simple queries (greetings/confirmations only)
    if len(query.strip()) <= 3 or query.lower().strip() in [
        "hi", "hello", "hey", "ok", "yes", "no", "bye",
    ]:
        return []

    if category is None and is_capability_query(query):
        category = "services"

    if top_k_override is not None:
        top_k = top_k_override

    if tenant_id and await _tenant_kb_is_empty(tenant_id):
        logger.info("[RAG] Skipping — tenant %s KB cached as empty", tenant_id)
        return []

    q_hash = hashlib.md5(query.lower().strip().encode()).hexdigest()
    cache_key = f"rag_chunks:{tenant_id or 'global'}:{q_hash}:k{top_k}"
    flight_key = f"rag_sf:{cache_key}"

    # Fast Redis hit (shared across all workers)
    try:
        from session_store import _get_redis
        rc = _get_redis()
        if rc:
            cached = await asyncio.to_thread(rc.get, cache_key)
            if cached:
                return json.loads(cached)
    except Exception:
        rc = None

    async def _do_retrieve() -> list:
        # Load shed: when embeds are saturated, skip vector entirely.
        if embed_under_pressure():
            logger.info("[RAG] embed pressure — keyword-only path")
            results = await keyword_retrieve(query, top_k=top_k, tenant_id=tenant_id)
            if not results and tenant_id and await _tenant_has_embedded_chunks(tenant_id):
                results = await fallback_retrieve(tenant_id, top_k=top_k)
            return results

        keyword_task = asyncio.create_task(
            keyword_retrieve(query, top_k=top_k, tenant_id=tenant_id)
        )
        vector_task = asyncio.create_task(
            _vector_retrieve(query, top_k=top_k, tenant_id=tenant_id, category=category)
        )

        results: list = []

        # Keyword-first fast win: ≥1 chunk within 400ms beats waiting seconds
        # for a marginally better vector hit on the critical path.
        try:
            kw_fast = await asyncio.wait_for(asyncio.shield(keyword_task), timeout=0.4)
        except asyncio.TimeoutError:
            kw_fast = None
        except Exception as e:
            logger.warning("[RAG] keyword path failed: %s", e)
            kw_fast = None

        if kw_fast:
            logger.info("[RAG] keyword fast-win (%d chunks) — cancelling vector", len(kw_fast))
            results = kw_fast
        else:
            # No quick keyword hit — give vector the rest of the budget.
            try:
                results = await asyncio.wait_for(asyncio.shield(vector_task), timeout=5.0) or []
            except asyncio.TimeoutError:
                logger.warning("[RAG] vector path exceeded budget")
            except Exception as e:
                logger.warning("[RAG] vector path failed: %s", e)

            if not results:
                # Fall back to whatever keyword eventually found.
                try:
                    results = await asyncio.wait_for(asyncio.shield(keyword_task), timeout=1.0) or []
                except Exception:
                    results = []

        for t in (vector_task, keyword_task):
            if not t.done():
                t.cancel()

        if not results and tenant_id and await _tenant_has_embedded_chunks(tenant_id):
            results = await fallback_retrieve(tenant_id, top_k=top_k)

        if results and tenant_id:
            _kb_has_chunks_memory[tenant_id] = time.time() + _HAS_KB_TTL

        if results and rc:
            try:
                await asyncio.to_thread(
                    rc.setex, cache_key, _RAG_RESULT_TTL, json.dumps(results)
                )
            except Exception:
                pass
        return results

    async def _on_busy() -> list:
        kw = await keyword_retrieve(query, top_k=top_k, tenant_id=tenant_id)
        if kw:
            return kw
        if tenant_id and await _tenant_has_embedded_chunks(tenant_id):
            return await fallback_retrieve(tenant_id, top_k=top_k)
        return []

    async def _bounded() -> list:
        return await with_semaphore(
            rag_semaphore(),
            _do_retrieve,
            timeout=2.0,
            on_busy=_on_busy,
        )

    return await singleflight(flight_key, _bounded)


async def _vector_retrieve(
    query: str,
    top_k: int = 2,
    tenant_id: str | None = None,
    category: str | None = None,
) -> list:
    t_retrieve = time.time()
    try:
        from services.llm_client import is_llm_configured
        if not is_llm_configured():
            raise _SkipVectorSearch()

        from db_config import get_connection, release_connection

        # Embed first on the dedicated executor — do NOT overlap with
        # get_connection. Overlapping held a default-executor thread in the
        # getconn retry loop and starved embedding under live chat load.
        t_emb = time.time()
        query_embedding = await get_embedding(query)
        logger.info("[RAG] embed: %.2fs", time.time() - t_emb)

        detected_category = category or detect_category(query)
        logger.info("[RAG] detected_category=%s for query='%s'", detected_category, query[:50])

        t_conn = time.time()
        conn = await asyncio.to_thread(get_connection)
        logger.info("[RAG] get_connection: %.2fs", time.time() - t_conn)
        try:
            cur = conn.cursor()

            sql = """
                SELECT chunk_text, category, source_url,
                       1 - (embedding <=> %s::vector) as score
                FROM knowledge_base_gemini
                WHERE embedding IS NOT NULL
            """
            params: list = [query_embedding]
            if tenant_id:
                sql += " AND tenant_id = %s"
                params.append(tenant_id)

            if detected_category:
                sql += """
                    ORDER BY
                        CASE WHEN category = %s THEN 0 ELSE 1 END,
                        embedding <=> %s::vector
                    LIMIT %s
                """
                params.extend([detected_category, query_embedding, top_k])
            else:
                sql += """
                    ORDER BY embedding <=> %s::vector
                    LIMIT %s
                """
                params.extend([query_embedding, top_k])

            t_q = time.time()
            await asyncio.to_thread(cur.execute, sql, tuple(params))
            rows = await asyncio.to_thread(cur.fetchall)
            logger.info("[RAG] vector query: %.2fs -> %d rows", time.time() - t_q, len(rows))

            results = []
            for chunk_text, cat, source_url, score in rows:
                if score > 0.3:
                    results.append({
                        "text": _format_chunk_text(cat, chunk_text),
                        "score": score,
                        "category": cat,
                        "source_url": source_url,
                    })

            cur.close()
            results.sort(key=lambda x: x["score"], reverse=True)
            logger.info(
                "[RAG] pgvector retrieved %d chunks in %.2fs",
                len(results), time.time() - t_retrieve,
            )
            return results
        finally:
            await asyncio.to_thread(release_connection, conn)

    except _SkipVectorSearch:
        return []
    except asyncio.CancelledError:
        raise
    except Exception as e:
        err_str = str(e)
        if "Incorrect API key" not in err_str and "invalid_api_key" not in err_str:
            logger.warning("[RAG] pgvector search failed: %s", e)
        return []


def index_knowledge_base():
    from db_config import get_connection, release_connection
    from services.llm_client import get_genai_client
    client = get_genai_client()
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT id, chunk_text FROM knowledge_base_gemini
            WHERE embedding IS NULL
        """)
        rows = cur.fetchall()
        print(f"[RAG] Indexing {len(rows)} unembedded chunks")
        
        for doc_id, chunk_text in rows:
            from google.genai import types
            try:
                response = client.models.embed_content(
                    model="gemini-embedding-001",
                    contents=chunk_text,
                    config=types.EmbedContentConfig(output_dimensionality=768)
                )
                embedding = response.embeddings[0].values
                cur.execute("""
                    UPDATE knowledge_base_gemini
                    SET embedding = %s::vector
                    WHERE id = %s
                """, (embedding, doc_id))
                conn.commit()
            except Exception as e:
                print(f"[RAG] Failed to embed doc {doc_id}: {e}")
        
        print("[RAG] Knowledge base indexing complete")
        cur.close()
    finally:
        release_connection(conn)

def build_rag_context(chunks: list) -> str:
    """Build LLM context string from retrieved chunks, with source URLs."""
    if not chunks:
        return ""
    lines = [
        "--- KNOWLEDGE BASE (official company information — use this to answer) ---",
    ]
    for i, chunk in enumerate(chunks, 1):
        url_line = f"Source: {chunk['source_url']}" if chunk.get("source_url") else ""
        page_type = chunk.get("page_type", "")
        header = f"\n[{i}]"
        if page_type:
            header += f" ({page_type})"
        if url_line:
            header += f" {url_line}"
        lines.append(header)
        raw = chunk.get("text") or ""
        # Strip legacy "[None] " prefix from stored chunk formatting.
        if raw.startswith("[None] "):
            raw = raw[7:]
        lines.append(raw)
    lines.append("--- END KNOWLEDGE BASE ---")
    return "\n".join(lines)