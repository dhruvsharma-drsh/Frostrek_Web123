import os
from fastapi import APIRouter, HTTPException, Request, BackgroundTasks
from fastapi.responses import JSONResponse, PlainTextResponse
from logger_config import logger
from config import settings

router = APIRouter()


@router.get("/instagram/webhook")
async def verify_instagram_webhook(request: Request):
    """
    Handles Meta's standard GET verification request.
    Meta tests this URL first before sending events.
    """
    params = dict(request.query_params)
    mode = params.get("hub.mode")
    token = params.get("hub.verify_token")
    challenge = params.get("hub.challenge")

    IG_VERIFY_TOKEN = os.getenv(
        "INSTAGRAM_VERIFY_TOKEN", getattr(settings, "WHATSAPP_VERIFY_TOKEN", "")
    )

    if mode == "subscribe" and token == IG_VERIFY_TOKEN:
        logger.info("[IG_WEBHOOK] Successfully verified Meta Instagram integration.")
        return PlainTextResponse(challenge)

    logger.warning("[IG_WEBHOOK] Verification failed. Token mismatch.")
    raise HTTPException(status_code=403, detail="Verification failed")


@router.post("/instagram/webhook")
async def handle_instagram_messages(
    request: Request, background_tasks: BackgroundTasks
):
    """
    Handles POST requests from Meta containing incoming Instagram messages.
    """
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"status": "invalid_payload"})

    background_tasks.add_task(_process_ig_payload, payload, request)
    return JSONResponse({"status": "received"})


async def _process_ig_payload(payload: dict, request: Request):
    """
    Background worker that parses the Instagram payload and
    provides a placeholder for LangGraph injection.
    """
    object_type = payload.get("object")

    if object_type != "instagram":
        return

    entries = payload.get("entry", [])
    for entry in entries:
        ig_business_id = entry.get("id")

        messaging_events = entry.get("messaging", [])
        for event in messaging_events:
            sender_id = event.get("sender", {}).get("id")
            message_obj = event.get("message", {})
            message_text = message_obj.get("text")

            if not message_text or message_obj.get("is_echo"):
                continue

            logger.info(
                f"[IG_WEBHOOK] New Message! "
                f"From: {sender_id} | To IG: {ig_business_id} | Text: {message_text}"
            )
            # Placeholder for LangGraph lookup routing
            pass
