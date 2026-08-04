import os
import logging
import httpx
import tempfile
from typing import Optional
import base64

logger = logging.getLogger("audio_handler")

# Deepgram STT — same key already used in frosty-langgraph
DEEPGRAM_API_KEY = os.getenv("DEEPGRAM_API_KEY", "")
DEEPGRAM_STT_URL = "https://api.deepgram.com/v1/listen"


async def transcribe_whatsapp_audio(tenant_id: str, media_url: str, whatsapp_token: str) -> Optional[str]:
    """
    Downloads audio from WhatsApp and transcribes via Deepgram Nova-3 REST.
    No extra SDK needed — just httpx POST with the audio bytes.
    """
    try:
        if not DEEPGRAM_API_KEY:
            logger.error("DEEPGRAM_API_KEY not configured — cannot transcribe audio")
            return None

        # 1. Download the media from WhatsApp
        headers = {"Authorization": f"Bearer {whatsapp_token}"}
        async with httpx.AsyncClient() as client:
            resp = await client.get(media_url, headers=headers)
            if resp.status_code != 200:
                logger.error(f"Failed to download WhatsApp media: {resp.status_code}")
                return None
            audio_bytes = resp.content

        if not audio_bytes or len(audio_bytes) < 100:
            logger.warning("WhatsApp audio too short or empty")
            return None

        # 2. Send to Deepgram Nova-3 for transcription
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                DEEPGRAM_STT_URL,
                params={
                    "model": "nova-3",
                    "language": "multi",       # auto-detect language
                    "smart_format": "true",
                    "punctuate": "true",
                },
                headers={
                    "Authorization": f"Token {DEEPGRAM_API_KEY}",
                    "Content-Type": "audio/ogg",   # WhatsApp sends audio/ogg
                },
                content=audio_bytes,
                timeout=30.0,
            )

            if resp.status_code != 200:
                logger.error(f"Deepgram STT failed: {resp.status_code} {resp.text[:200]}")
                return None

            data = resp.json()
            transcript = (
                data.get("results", {})
                .get("channels", [{}])[0]
                .get("alternatives", [{}])[0]
                .get("transcript", "")
            ).strip()

        if transcript:
            logger.info(f"Transcribed audio for tenant {tenant_id} ({len(transcript)} chars)")
        else:
            logger.info(f"Deepgram returned empty text for tenant {tenant_id} (silence)")

        return transcript or None

    except Exception as e:
        logger.error(f"Audio transcription failed: {e}")
        return None

async def download_and_save_media(media_url: str, whatsapp_token: str, tenant_id: str, filename: str) -> Optional[str]:
    """Downloads media and saves it to the local uploads directory."""
    try:
        headers = {"Authorization": f"Bearer {whatsapp_token}"}
        os.makedirs(f"uploads/whatsapp/{tenant_id}", exist_ok=True)
        file_path = f"uploads/whatsapp/{tenant_id}/{filename}"
        
        async with httpx.AsyncClient() as client:
            resp = await client.get(media_url, headers=headers)
            if resp.status_code == 200:
                with open(file_path, "wb") as f:
                    f.write(resp.content)
                return file_path
        return None
    except Exception as e:
        logger.error(f"Failed to save media: {e}")
        return None
