import logging
import httpx

logger = logging.getLogger(__name__)

async def send_instagram_message(
    recipient_id: str,
    message_text: str,
    long_lived_page_token: str
) -> dict:
    """
    Sends a text message back to an Instagram user using the Meta Graph API.
    
    Args:
        recipient_id: The Instagram-scoped ID of the user you are messaging (extracted from the webhook sender.id).
        message_text: The text payload to send.
        long_lived_page_token: The tenant's securely stored Facebook Page Access Token (which grants messaging access to their IG account).
        
    Returns:
        dict: A dictionary containing success status and Meta's raw response or error details.
    """
    if not recipient_id or not message_text or not long_lived_page_token:
        logger.error("[IG_TOOL] Missing required parameters to send Instagram message.")
        return {"success": False, "error": "Missing parameters"}

    # Meta Graph API Endpoint for Instagram Direct Messaging
    url = f"https://graph.facebook.com/v19.0/me/messages?access_token={long_lived_page_token}"

    payload = {
        "recipient": {
            "id": recipient_id
        },
        "message": {
            "text": message_text
        }
    }

    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(url, json=payload, timeout=10.0)
            data = response.json()

            if response.is_success:
                logger.info(f"[IG_TOOL] Message sent successfully to {recipient_id}. Message ID: {data.get('message_id')}")
                return {"success": True, "message_id": data.get("message_id")}
            else:
                error_msg = data.get("error", {}).get("message", "Unknown error")
                logger.error(f"[IG_TOOL] Failed to send message to {recipient_id}: {error_msg}")
                return {"success": False, "error": error_msg, "details": data}

    except Exception as e:
        logger.error(f"[IG_TOOL] Exception while sending Instagram message: {e}", exc_info=True)
        return {"success": False, "error": str(e)}

# Note: You can call this from your bot_api.py (or chat_router) by passing the 
# recipient_id (the sender of the webhook), the LLM reply text, and the tenant's page_token!
