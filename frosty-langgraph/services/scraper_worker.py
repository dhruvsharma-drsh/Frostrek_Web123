"""
scraper_worker.py — Frosty Website Scraper
Celery worker: crawl → parse → embed → store in knowledge_base_gemini

Strategy:
  1. httpx fetch (fast, zero overhead)
  2. If extracted text < MIN_CONTENT_CHARS → Playwright fallback (JS-rendered)
  3. BFS crawl, same-domain only, respects robots.txt
  4. Per-page classification + section extraction
  5. Chunk → embed → upsert into knowledge_base_gemini
"""

import asyncio
import hashlib
import logging
import math
import re
import time
import uuid
from collections import deque
from typing import Optional
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup
from celery import Celery
from sqlalchemy import create_engine, text

from config import settings
from services.llm_client import get_genai_client

# ─── Celery app ───────────────────────────────────────────────────────────────
celery_app = Celery(
    "frosty_scraper",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
)
celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
    worker_max_tasks_per_child=50,       # prevent playwright memory leaks
)

# ─── Constants ────────────────────────────────────────────────────────────────
MIN_CONTENT_CHARS = 300          # below this → try Playwright
MAX_PAGES_PER_JOB = 200          # hard cap
CHUNK_SIZE = 600                 # chars per RAG chunk
CHUNK_OVERLAP = 100
REQUEST_TIMEOUT = 20
CRAWL_DELAY = 0.5                # polite delay between requests (seconds)
EMBED_BATCH_SIZE = 20

USER_AGENT = (
    "Mozilla/5.0 (compatible; FrostyBot/1.0; +https://frostrek.in/bot)"
)

PAGE_TYPE_PATTERNS = {
    "pricing":    [r"pric", r"plan", r"billing", r"subscription"],
    "contact":    [r"contact", r"reach", r"support", r"help", r"touch"],
    "docs":       [r"doc", r"guide", r"tutorial", r"howto", r"learn", r"api"],
    "blog":       [r"blog", r"article", r"post", r"news", r"update"],
    "about":      [r"about", r"team", r"mission", r"story", r"company"],
    "faq":        [r"faq", r"question", r"answer"],
    "login":      [r"login", r"signin", r"sign-in", r"auth"],
    "signup":     [r"signup", r"register", r"sign-up", r"get.started", r"trial"],
    "features":   [r"feature", r"product", r"solution", r"capability"],
    "home":       [r"^/$", r"^/home$", r"^/index"],
}

log = logging.getLogger(__name__)
gemini_client = get_genai_client()


# ─── DB helpers ───────────────────────────────────────────────────────────────
def get_engine():
    return create_engine(settings.DATABASE_URL, pool_pre_ping=True)


def update_job_status(engine, job_id: str, status: str, progress: int = 0,
                      pages_scraped: int = 0, error: Optional[str] = None):
    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE scrape_jobs
               SET status       = :status,
                   progress     = :progress,
                   pages_scraped = :pages_scraped,
                   error_message = :error,
                   updated_at   = NOW()
             WHERE job_id = :job_id
        """), {"job_id": job_id, "status": status, "progress": progress,
               "pages_scraped": pages_scraped, "error": error})


# ─── robots.txt ───────────────────────────────────────────────────────────────
def build_robot_parser(base_url: str) -> RobotFileParser:
    rp = RobotFileParser()
    robots_url = urljoin(base_url, "/robots.txt")
    try:
        rp.set_url(robots_url)
        rp.read()
    except Exception:
        pass   # if robots.txt unreadable → allow everything
    return rp


# ─── URL helpers ──────────────────────────────────────────────────────────────
def normalize_url(url: str) -> str:
    """Strip fragment + trailing slash for dedup."""
    p = urlparse(url)
    path = p.path.rstrip("/") or "/"
    return p._replace(fragment="", query=p.query, path=path).geturl()


def is_same_domain(url: str, base_netloc: str) -> bool:
    netloc = urlparse(url).netloc
    return netloc == base_netloc or netloc.endswith("." + base_netloc)


def is_scrapable_url(url: str) -> bool:
    """Skip binary files, mailto, tel, etc."""
    skip_exts = {
        ".pdf", ".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp",
        ".mp4", ".mp3", ".zip", ".tar", ".gz", ".exe", ".dmg",
        ".css", ".js", ".woff", ".woff2", ".ttf", ".ico",
    }
    path = urlparse(url).path.lower()
    return (
        url.startswith("http")
        and not any(path.endswith(ext) for ext in skip_exts)
        and "mailto:" not in url
        and "tel:" not in url
        and "javascript:" not in url
    )


# ─── Page fetching ────────────────────────────────────────────────────────────
async def fetch_with_httpx(url: str) -> Optional[str]:
    """Returns raw HTML or None on failure."""
    headers = {"User-Agent": USER_AGENT}
    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=REQUEST_TIMEOUT,
            headers=headers,
        ) as client:
            r = await client.get(url)
            if r.status_code == 200 and "text/html" in r.headers.get("content-type", ""):
                return r.text
    except Exception as e:
        log.warning(f"httpx failed for {url}: {e}")
    return None


async def fetch_with_playwright(url: str) -> Optional[str]:
    """Playwright fetch for JS-heavy pages."""
    try:
        from playwright.async_api import async_playwright
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True,
                args=["--no-sandbox", "--disable-setuid-sandbox",
                      "--disable-dev-shm-usage", "--disable-gpu"],
            )
            page = await browser.new_page(user_agent=USER_AGENT)
            await page.goto(url, timeout=30000, wait_until="networkidle")
            # Extra wait for SPA rendering
            await page.wait_for_timeout(2000)
            html = await page.content()
            await browser.close()
            return html
    except Exception as e:
        log.error(f"Playwright failed for {url}: {e}")
    return None


async def smart_fetch(url: str) -> Optional[str]:
    """httpx first; Playwright fallback if content too thin."""
    html = await fetch_with_httpx(url)
    if html:
        soup = BeautifulSoup(html, "lxml")
        text_len = len(soup.get_text(strip=True))
        if text_len >= MIN_CONTENT_CHARS:
            return html
        log.info(f"Content thin ({text_len} chars) for {url} → Playwright")

    return await fetch_with_playwright(url)


# ─── Page parsing ─────────────────────────────────────────────────────────────
def classify_page_type(url: str, title: str) -> str:
    path = urlparse(url).path.lower()
    combined = path + " " + title.lower()
    for page_type, patterns in PAGE_TYPE_PATTERNS.items():
        for pat in patterns:
            if re.search(pat, combined):
                return page_type
    return "general"


def extract_page_data(url: str, html: str) -> dict:
    """
    Returns structured dict:
      title, meta_desc, page_type, headings, body_text,
      internal_links [{text, url}], nav_links [{text, url}], ctas [{text, url}]
    """
    soup = BeautifulSoup(html, "lxml")
    base_netloc = urlparse(url).netloc

    # Remove noise
    for tag in soup(["script", "style", "noscript", "iframe",
                     "header", "footer", "nav"]):
        tag.decompose()

    title = soup.title.get_text(strip=True) if soup.title else ""
    meta_tag = soup.find("meta", attrs={"name": "description"})
    meta_desc = meta_tag["content"].strip() if meta_tag and meta_tag.get("content") else ""

    # Headings
    headings = []
    for tag in soup.find_all(["h1", "h2", "h3"]):
        text = tag.get_text(strip=True)
        if text:
            headings.append({"level": tag.name, "text": text})

    # Body text (clean)
    body_text = " ".join(
        p.get_text(separator=" ", strip=True)
        for p in soup.find_all(["p", "li", "td", "th", "blockquote", "span"])
        if p.get_text(strip=True)
    )
    body_text = re.sub(r"\s+", " ", body_text).strip()

    # All anchors
    all_links = []
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        text = a.get_text(strip=True)
        if not href or href.startswith("#"):
            continue
        abs_url = urljoin(url, href)
        if is_same_domain(abs_url, base_netloc) and is_scrapable_url(abs_url):
            all_links.append({"text": text, "url": normalize_url(abs_url)})

    # Nav links (inside nav/header elements — re-parse original)
    soup_full = BeautifulSoup(html, "lxml")
    nav_links = []
    for nav in soup_full.find_all(["nav", "header"]):
        for a in nav.find_all("a", href=True):
            href = a["href"].strip()
            text = a.get_text(strip=True)
            if not href or href.startswith("#") or not text:
                continue
            abs_url = urljoin(url, href)
            if is_same_domain(abs_url, base_netloc):
                nav_links.append({"text": text, "url": normalize_url(abs_url)})

    # CTAs (buttons / links with action-y text)
    cta_patterns = re.compile(
        r"(get started|sign up|try|free|demo|book|schedule|contact|buy|"
        r"purchase|start|join|subscribe|download|register|learn more)",
        re.I
    )
    ctas = [l for l in all_links if l["text"] and cta_patterns.search(l["text"])]

    page_type = classify_page_type(url, title)

    return {
        "url": url,
        "title": title,
        "meta_desc": meta_desc,
        "page_type": page_type,
        "headings": headings,
        "body_text": body_text[:8000],   # cap per-page
        "nav_links": nav_links[:30],
        "ctas": ctas[:15],
        "internal_links": [l["url"] for l in all_links],
    }


# ─── Chunking ────────────────────────────────────────────────────────────────
def chunk_page_data(page: dict, scrape_job_id: str, tenant_id: str) -> list[dict]:
    """
    Produce RAG-ready chunks from a parsed page.
    Each chunk includes the source URL so the bot can cite it.
    """
    chunks = []

    def make_chunk(text: str, section: str) -> dict:
        return {
            "tenant_id": tenant_id,
            "scrape_job_id": scrape_job_id,
            "source_url": page["url"],
            "page_type": page["page_type"],
            "section": section,
            "chunk_text": text.strip(),
        }

    # 1. Title + meta as one chunk
    if page["title"] or page["meta_desc"]:
        t = f"Page: {page['title']}\nURL: {page['url']}\n"
        if page["meta_desc"]:
            t += f"Description: {page['meta_desc']}\n"
        t += f"Type: {page['page_type']}"
        chunks.append(make_chunk(t, "meta"))

    # 2. Nav links chunk (critical for navigation queries)
    if page["nav_links"]:
        lines = [f"Navigation links on this site:"]
        for link in page["nav_links"]:
            lines.append(f"- {link['text']}: {link['url']}")
        chunks.append(make_chunk("\n".join(lines), "navigation"))

    # 3. CTAs chunk
    if page["ctas"]:
        lines = [f"Call-to-action links on {page['title'] or page['url']}:"]
        for cta in page["ctas"]:
            lines.append(f"- {cta['text']}: {cta['url']}")
        chunks.append(make_chunk("\n".join(lines), "cta"))

    # 4. Headings chunk
    if page["headings"]:
        lines = [f"Sections/headings on {page['title'] or page['url']} ({page['url']}):"]
        for h in page["headings"]:
            lines.append(f"{'#' * int(h['level'][1])} {h['text']}")
        chunks.append(make_chunk("\n".join(lines), "headings"))

    # 5. Body text — sliding window chunks
    body = page["body_text"]
    if body:
        start = 0
        while start < len(body):
            end = start + CHUNK_SIZE
            chunk_text = body[start:end]
            prefix = f"From page: {page['title']} ({page['url']})\n\n"
            chunks.append(make_chunk(prefix + chunk_text, "body"))
            start += CHUNK_SIZE - CHUNK_OVERLAP

    return chunks


# ─── Credit billing (retired) ────────────────────────────────────────────────
def check_and_deduct_scraper_credits(engine, tenant_id: str, job_id: str,
                                     token_count: float, credits: float) -> dict:
    """PAYG retired — scraper is gated by subscription at job start only."""
    return {"can_continue": True, "reason": "payg_retired", "remaining": 0.0}


# ─── Embedding + DB upsert ───────────────────────────────────────────────────
def embed_and_store(chunks: list[dict], engine, job_id: str, tenant_id: str) -> dict:
    """
    Batch embed and upsert into knowledge_base_gemini.
    Returns credit info: {"token_count": float, "credits": float}.
    """
    if not chunks:
        return {"token_count": 0.0, "credits": 0.0}

    texts = [c["chunk_text"] for c in chunks]

    # Approximate token count: words * 1.3 overhead
    total_tokens = sum(len(t.split()) * 1.3 for t in texts)
    credits_to_deduct = math.ceil((total_tokens / 1000) * 0.3 * 100) / 100  # round up 2dp

    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        batch_texts = texts[i:i + EMBED_BATCH_SIZE]
        batch_chunks = chunks[i:i + EMBED_BATCH_SIZE]

        from google.genai import types
        response = gemini_client.models.embed_content(
            model="gemini-embedding-001",
            contents=batch_texts,
            config=types.EmbedContentConfig(output_dimensionality=768)
        )
        embeddings = [item.values for item in response.embeddings]

        with engine.begin() as conn:
            for chunk, embedding in zip(batch_chunks, embeddings):
                chunk_id = str(uuid.uuid4())
                conn.execute(text("""
                    INSERT INTO knowledge_base_gemini
                        (id, tenant_id, chunk_text, embedding,
                         source_url, page_type, section, scrape_job_id, created_at)
                    VALUES
                        (:id, :tenant_id, :chunk_text, :embedding,
                         :source_url, :page_type, :section, :scrape_job_id, NOW())
                    ON CONFLICT DO NOTHING
                """), {
                    "id": chunk_id,
                    "tenant_id": chunk["tenant_id"],
                    "chunk_text": chunk["chunk_text"],
                    "embedding": str(embedding),
                    "source_url": chunk["source_url"],
                    "page_type": chunk["page_type"],
                    "section": chunk["section"],
                    "scrape_job_id": chunk["scrape_job_id"],
                })

    # New chunks written — clear the "KB empty" flag so retrieval sees them.
    try:
        from services.rag_engine import _clear_tenant_kb_empty
        _clear_tenant_kb_empty(tenant_id)
    except Exception:
        pass

    return {"token_count": total_tokens, "credits": credits_to_deduct}


# ─── Core crawl loop ─────────────────────────────────────────────────────────
async def crawl_site(start_url: str, tenant_id: str, job_id: str, engine) -> tuple[int, str]:
    """
    Full BFS crawl. Returns (pages_scraped, stop_reason).
    stop_reason is None on normal completion, or a string if stopped early.
    Updates job progress in DB as it goes.
    """
    base_netloc = urlparse(start_url).netloc
    robot_parser = build_robot_parser(start_url)

    visited: set[str] = set()
    queue: deque[str] = deque([normalize_url(start_url)])
    all_chunks: list[dict] = []
    pages_scraped = 0
    stop_reason: Optional[str] = None

    update_job_status(engine, job_id, "running", progress=0)

    while queue and pages_scraped < MAX_PAGES_PER_JOB:
        url = queue.popleft()
        norm = normalize_url(url)

        if norm in visited:
            continue
        visited.add(norm)

        # robots.txt check
        if not robot_parser.can_fetch(USER_AGENT, url):
            log.info(f"Blocked by robots.txt: {url}")
            continue

        log.info(f"Crawling [{pages_scraped+1}]: {url}")

        html = await smart_fetch(url)
        if not html:
            continue

        page_data = extract_page_data(url, html)
        chunks = chunk_page_data(page_data, job_id, tenant_id)
        all_chunks.extend(chunks)

        # Enqueue new internal links
        for link_url in page_data["internal_links"]:
            norm_link = normalize_url(link_url)
            if (norm_link not in visited
                    and is_same_domain(link_url, base_netloc)
                    and is_scrapable_url(link_url)):
                queue.append(link_url)

        pages_scraped += 1

        # Embed + store in batches of 50 chunks to keep memory low, then bill
        if len(all_chunks) >= 50:
            billing = embed_and_store(all_chunks, engine, job_id, tenant_id)
            all_chunks = []

            # Credit check after embedding batch
            credit_result = check_and_deduct_scraper_credits(
                engine, tenant_id, job_id,
                billing["token_count"], billing["credits"]
            )
            if not credit_result["can_continue"]:
                stop_reason = credit_result["reason"]
                log.warning(
                    f"Job {job_id}: stopping at page {pages_scraped} — {stop_reason} "
                    f"(remaining: {credit_result['remaining']})"
                )
                break

        # Progress update every 5 pages
        if pages_scraped % 5 == 0:
            progress = min(95, int((pages_scraped / MAX_PAGES_PER_JOB) * 100))
            update_job_status(engine, job_id, "running", progress, pages_scraped)

        await asyncio.sleep(CRAWL_DELAY)

    # Store + bill remaining chunks
    if all_chunks:
        billing = embed_and_store(all_chunks, engine, job_id, tenant_id)
        if stop_reason is None:  # only deduct if we didn't already stop
            credit_result = check_and_deduct_scraper_credits(
                engine, tenant_id, job_id,
                billing["token_count"], billing["credits"]
            )
            if not credit_result["can_continue"]:
                stop_reason = credit_result["reason"]

    return pages_scraped, stop_reason


# ─── Celery task ─────────────────────────────────────────────────────────────
@celery_app.task(bind=True, name="scraper.crawl_website",
                 max_retries=2, default_retry_delay=60)
def crawl_website_task(self, job_id: str, tenant_id: str, url: str):
    """
    Entry point called by FastAPI.
    Usage:
        crawl_website_task.delay(job_id, tenant_id, url)
    """
    engine = get_engine()
    try:
        log.info(f"Job {job_id}: starting crawl of {url} for tenant {tenant_id}")
        update_job_status(engine, job_id, "running", progress=0)

        pages, stop_reason = asyncio.run(crawl_site(url, tenant_id, job_id, engine))

        if stop_reason:
            # Stopped early due to credit exhaustion
            log.warning(f"Job {job_id}: stopped early after {pages} pages — {stop_reason}")
            with engine.begin() as conn:
                conn.execute(text("""
                    UPDATE scrape_jobs
                    SET status           = 'stopped',
                        stopped_reason   = :reason,
                        pages_stopped_at = :pages,
                        completed_at     = NOW(),
                        progress         = :prog,
                        pages_scraped    = :pages,
                        updated_at       = NOW()
                    WHERE job_id = :jid
                """), {
                    "reason": stop_reason,
                    "pages": pages,
                    "prog": min(95, int((pages / MAX_PAGES_PER_JOB) * 100)),
                    "jid": job_id,
                })
        else:
            update_job_status(engine, job_id, "completed",
                              progress=100, pages_scraped=pages)
            log.info(f"Job {job_id}: completed. {pages} pages scraped.")

    except Exception as exc:
        log.error(f"Job {job_id} failed: {exc}", exc_info=True)
        update_job_status(engine, job_id, "failed", error=str(exc))
        raise self.retry(exc=exc)
    finally:
        engine.dispose()
