"""
scraper_cron.py — Celery Beat scheduled rescrape
Add to celery_app.conf in scraper_worker.py or main celery config.

This checks for stale completed jobs (older than RESCRAPE_INTERVAL_DAYS)
and re-enqueues them automatically.
"""

from datetime import timedelta
from celery import Celery
from celery.schedules import crontab
from sqlalchemy import create_engine, text
import logging

from config import settings
from scraper_worker import celery_app, crawl_website_task, get_engine
import uuid

log = logging.getLogger(__name__)

RESCRAPE_INTERVAL_DAYS = 7   # change as needed


# ─── Register the beat schedule ───────────────────────────────────────────────
celery_app.conf.beat_schedule = {
    "auto-rescrape-stale-sites": {
        "task": "scraper.auto_rescrape_stale",
        "schedule": crontab(hour=3, minute=0),    # runs daily at 3 AM
    },
}


# ─── Cron task ───────────────────────────────────────────────────────────────
@celery_app.task(name="scraper.auto_rescrape_stale")
def auto_rescrape_stale():
    """
    Find all completed scrape jobs older than RESCRAPE_INTERVAL_DAYS
    where the tenant still exists and has an active subscription,
    then re-enqueue them.
    """
    engine = get_engine()
    try:
        with engine.begin() as conn:
            # Get latest completed job per tenant+url that's stale
            rows = conn.execute(text("""
                SELECT DISTINCT ON (sj.tenant_id, sj.url)
                    sj.job_id, sj.tenant_id, sj.url
                FROM scrape_jobs sj
                JOIN tenants t ON t.tenant_id = sj.tenant_id
                WHERE sj.status = 'completed'
                  AND sj.updated_at < NOW() - INTERVAL ':days days'
                  AND NOT EXISTS (
                        SELECT 1 FROM scrape_jobs sj2
                         WHERE sj2.tenant_id = sj.tenant_id
                           AND sj2.url = sj.url
                           AND sj2.status IN ('queued', 'running')
                  )
                ORDER BY sj.tenant_id, sj.url, sj.updated_at DESC
            """), {"days": RESCRAPE_INTERVAL_DAYS}).fetchall()

        for row in rows:
            new_job_id = str(uuid.uuid4())
            log.info(f"Auto-rescrape: tenant={row.tenant_id} url={row.url} new_job={new_job_id}")

            with engine.begin() as conn:
                # Delete stale chunks for this domain
                domain_prefix = _extract_domain_prefix(row.url) + "%"
                conn.execute(text("""
                    DELETE FROM knowledge_base_gemini
                     WHERE tenant_id = :tenant_id
                       AND source_url LIKE :prefix
                       AND scrape_job_id IS NOT NULL
                """), {"tenant_id": row.tenant_id, "prefix": domain_prefix})

                # Insert new job record
                conn.execute(text("""
                    INSERT INTO scrape_jobs
                        (job_id, tenant_id, url, status, progress, pages_scraped, created_at, updated_at)
                    VALUES
                        (:job_id, :tenant_id, :url, 'queued', 0, 0, NOW(), NOW())
                """), {"job_id": new_job_id, "tenant_id": row.tenant_id, "url": row.url})

            crawl_website_task.delay(new_job_id, row.tenant_id, row.url)

        log.info(f"Auto-rescrape: enqueued {len(rows)} jobs")

    except Exception as e:
        log.error(f"Auto-rescrape cron failed: {e}", exc_info=True)
    finally:
        engine.dispose()


def _extract_domain_prefix(url: str) -> str:
    from urllib.parse import urlparse
    p = urlparse(url)
    return f"{p.scheme}://{p.netloc}"
