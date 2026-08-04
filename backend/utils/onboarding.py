import logging
from typing import Literal

from db_config import get_connection, release_connection

logger = logging.getLogger("backend")

OnboardingStep = Literal["bot_config", "knowledge_base", "billing"]


def mark_onboarding_step(tenant_id: str, step: OnboardingStep) -> bool:
    """Best-effort onboarding progress marker.

    This helper never raises so it can be called in request flows without
    affecting the main success path.
    """
    if not tenant_id:
        return False

    conn = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        if step == "bot_config":
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_bot_config = TRUE,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
        elif step == "knowledge_base":
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_knowledge_base = TRUE,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
        elif step == "billing":
            cur.execute(
                """
                UPDATE service_onboarding
                SET step_billing = TRUE,
                    step_api_key_unlocked = TRUE,
                    onboarding_completed = TRUE,
                    completed_at = NOW(),
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
            cur.execute(
                """
                UPDATE tenants
                SET onboarding_completed = TRUE,
                    updated_at = NOW()
                WHERE tenant_id = %s
                """,
                (tenant_id,),
            )
        else:
            cur.close()
            conn.rollback()
            return False

        cur.close()
        conn.commit()
        return True
    except Exception as exc:
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
        logger.warning("mark_onboarding_step_failed tenant=%s step=%s err=%s", tenant_id, step, exc)
        return False
    finally:
        if conn:
            release_connection(conn)
