"""
scraper_router.py — FastAPI router for website scraper
Mounted in app.py: app.include_router(scraper_router, prefix="/api/scraper")
"""

import uuid
from typing import Optional

import jwt
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from config import settings
from db_config import get_connection, release_connection

router = APIRouter(tags=["scraper"])


# ─── Auth helper (same pattern as rest of app.py) ────────────────────────────
def _get_tenant_id(request: Request) -> str:
    cookie_token = request.cookies.get("frosty_token")
    auth_header = request.headers.get("Authorization", "")
    token = cookie_token or auth_header.replace("Bearer ", "")
    if not token or token in ("undefined", "null"):
        raise HTTPException(status_code=401, detail={"error": "Not authenticated"})
    try:
        payload = jwt.decode(token, settings.JWT_SECRET, algorithms=["HS256"])
        tid = payload.get("tenant_id")
        if not tid:
            raise HTTPException(status_code=401, detail={"error": "Invalid token payload"})
        return tid
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail={"error": "Session expired"})
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail={"error": "Invalid token"})


def _extract_domain_prefix(url: str) -> str:
    from urllib.parse import urlparse
    p = urlparse(url)
    return f"{p.scheme}://{p.netloc}"


# ─── Schemas ─────────────────────────────────────────────────────────────────
class StartScrapeRequest(BaseModel):
    url: str
    force_rescrape: bool = False


# ─── Endpoints ───────────────────────────────────────────────────────────────
@router.post("/start")
async def start_scrape(body: StartScrapeRequest, request: Request):
    tenant_id = _get_tenant_id(request)
    url_str = body.url.strip()
    if not url_str.startswith("http"):
        url_str = "https://" + url_str

    conn = get_connection()
    try:
        cur = conn.cursor()
        
        # Auto-fail jobs that have been stuck for over 1 hour
        cur.execute("""
            UPDATE scrape_jobs 
            SET status = 'failed', error_message = 'Job timed out (stuck for > 1 hour).' 
            WHERE tenant_id = %s AND status IN ('queued', 'running') AND updated_at < NOW() - INTERVAL '1 hour'
        """, (tenant_id,))

        cur.execute("""
            SELECT job_id FROM scrape_jobs
             WHERE tenant_id = %s AND url = %s AND status IN ('queued', 'running')
             LIMIT 1
        """, (tenant_id, url_str))
        existing = cur.fetchone()
        if existing:
            cur.close()
            raise HTTPException(status_code=409, detail=f"Already running (job_id={existing[0]})")

        # Subscription gate (replaces PAYG wallet for scraper)
        cur.execute(
            """
            SELECT ts.status FROM tenant_subscriptions ts
            WHERE ts.tenant_id = %s AND ts.status IN ('active', 'trialing')
            LIMIT 1
            """,
            (tenant_id,),
        )
        sub_row = cur.fetchone()
        if not sub_row:
            cur.close()
            return JSONResponse(
                {
                    "error": "subscription_required",
                    "message": "Active subscription required to run scraper.",
                    "redirect": "/dashboard/billing",
                },
                status_code=402,
            )

        job_id = str(uuid.uuid4())

        if body.force_rescrape:
            cur.execute("""
                DELETE FROM knowledge_base_gemini
                 WHERE tenant_id = %s AND source_url LIKE %s AND scrape_job_id IS NOT NULL
            """, (tenant_id, _extract_domain_prefix(url_str) + "%"))

        cur.execute("""
            INSERT INTO scrape_jobs (job_id, tenant_id, url, status, progress, pages_scraped, created_at, updated_at)
            VALUES (%s, %s, %s, 'queued', 0, 0, NOW(), NOW())
        """, (job_id, tenant_id, url_str))
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)

    try:
        from celery import Celery
        celery_app = Celery("frosty_scraper", broker=settings.REDIS_URL)
        celery_app.send_task("scraper.crawl_website", args=[job_id, tenant_id, url_str])
    except Exception as e:
        conn2 = get_connection()
        try:
            cur2 = conn2.cursor()
            cur2.execute("UPDATE scrape_jobs SET status='failed', error_message=%s WHERE job_id=%s", (str(e), job_id))
            conn2.commit()
            cur2.close()
        finally:
            release_connection(conn2)
        raise HTTPException(status_code=500, detail=f"Failed to enqueue: {e}")

    return JSONResponse({
        "job_id": job_id, 
        "status": "queued", 
        "message": f"Crawl started for {url_str}",
        "billing": "subscription",
    })


@router.get("/status/{job_id}")
async def get_job_status(job_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT sj.job_id, sj.tenant_id, sj.url, sj.status, sj.progress,
                   sj.pages_scraped, sj.error_message,
                   sj.created_at::text, sj.updated_at::text,
                   sj.stopped_reason,
                   sj.pages_stopped_at
              FROM scrape_jobs sj
             WHERE sj.job_id = %s AND sj.tenant_id = %s
        """, (job_id, tenant_id))
        row = cur.fetchone()
        cur.close()
    finally:
        release_connection(conn)

    if not row:
        raise HTTPException(status_code=404, detail="Job not found")

    return JSONResponse({
        "job_id":          row[0],
        "tenant_id":       row[1],
        "url":             row[2],
        "status":          row[3],
        "progress":        row[4],
        "pages_scraped":   row[5],
        "error_message":   row[6],
        "created_at":      row[7],
        "updated_at":      row[8],
        "credits": {
            "allocated": 0,
            "consumed": 0,
            "remaining": 0,
            "wallet_remaining": 0,
        },
        "billing": "subscription",
        "stopped_reason":   row[9],
        "pages_stopped_at": row[10],
        "wallet_paused":    False,
    })


@router.get("/history")
async def get_scrape_history(request: Request, limit: int = Query(default=20, le=100)):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("""
            SELECT job_id, url, status, progress, pages_scraped, created_at::text,
                   stopped_reason
              FROM scrape_jobs WHERE tenant_id = %s ORDER BY created_at DESC LIMIT %s
        """, (tenant_id, limit))
        rows = cur.fetchall()
        cur.close()
    finally:
        release_connection(conn)

    return JSONResponse({"jobs": [
        {
            "job_id":          r[0],
            "url":             r[1],
            "status":          r[2],
            "progress":        r[3],
            "pages_scraped":   r[4],
            "created_at":      r[5],
            "credits_consumed": 0,
            "stopped_reason":  r[6],
        }
        for r in rows
    ]})


@router.delete("/knowledge-base")
async def clear_scraped_knowledge(request: Request, url: Optional[str] = Query(default=None)):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        if url:
            cur.execute("""
                DELETE FROM knowledge_base_gemini
                 WHERE tenant_id = %s AND source_url LIKE %s AND scrape_job_id IS NOT NULL
            """, (tenant_id, _extract_domain_prefix(url) + "%"))
        else:
            cur.execute("""
                DELETE FROM knowledge_base_gemini WHERE tenant_id = %s AND scrape_job_id IS NOT NULL
            """, (tenant_id,))
        deleted = cur.rowcount
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)
    return JSONResponse({"deleted_chunks": deleted})


@router.delete("/job/{job_id}")
def delete_scrape_job(job_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        # Delete related chunks
        cur.execute("""
            DELETE FROM knowledge_base_gemini
             WHERE tenant_id = %s AND scrape_job_id = %s
        """, (tenant_id, job_id))
        
        # Delete the job itself
        cur.execute("""
            DELETE FROM scrape_jobs 
             WHERE tenant_id = %s AND job_id = %s
        """, (tenant_id, job_id))
        
        if cur.rowcount == 0:
            cur.close()
            raise HTTPException(status_code=404, detail="Job not found")
            
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)
    
    return JSONResponse({"status": "success", "message": "Job deleted"})

@router.post("/rescrape/{job_id}")
async def rescrape_from_job(job_id: str, request: Request):
    tenant_id = _get_tenant_id(request)
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT url FROM scrape_jobs WHERE job_id = %s AND tenant_id = %s", (job_id, tenant_id))
        row = cur.fetchone()
        if not row:
            cur.close()
            raise HTTPException(status_code=404, detail="Job not found")

        url_str = row[0]
        new_job_id = str(uuid.uuid4())

        cur.execute("""
            DELETE FROM knowledge_base_gemini
             WHERE tenant_id = %s AND source_url LIKE %s AND scrape_job_id IS NOT NULL
        """, (tenant_id, _extract_domain_prefix(url_str) + "%"))

        cur.execute("""
            INSERT INTO scrape_jobs (job_id, tenant_id, url, status, progress, pages_scraped, created_at, updated_at)
            VALUES (%s, %s, %s, 'queued', 0, 0, NOW(), NOW())
        """, (new_job_id, tenant_id, url_str))
        conn.commit()
        cur.close()
    finally:
        release_connection(conn)

    from celery import Celery
    celery_app = Celery("frosty_scraper", broker=settings.REDIS_URL)
    celery_app.send_task("scraper.crawl_website", args=[new_job_id, tenant_id, url_str])
    return JSONResponse({"new_job_id": new_job_id, "url": url_str, "status": "queued"})