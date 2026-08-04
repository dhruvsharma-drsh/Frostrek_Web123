import asyncio
import httpx
import time
from typing import AsyncGenerator
from config import settings
from logger_config import logger

# ── Deepgram Aura TTS Configuration ───────────────────────────────────────────
# Endpoint: POST https://api.deepgram.com/v1/speak?model=aura-asteria-en
# ─────────────────────────────────────────────────────────────────────────────

DEEPGRAM_API_KEY = settings.DEEPGRAM_API_KEY
DEEPGRAM_TTS_URL = "https://api.deepgram.com/v1/speak?model=aura-asteria-en"

def _get_deepgram_headers() -> dict:
    return {
        "Authorization": f"Token {DEEPGRAM_API_KEY}",
        "Content-Type": "application/json"
    }

def _text_to_speech_sync(text: str, voice: str = "alloy") -> bytes:
    response = httpx.post(
        DEEPGRAM_TTS_URL,
        headers=_get_deepgram_headers(),
        json={"text": text},
        timeout=15.0,
    )
    response.raise_for_status()
    logger.info("tts_success provider=deepgram length=%d", len(text))
    return response.content

async def text_to_speech(text: str, voice: str = "alloy") -> bytes:
    try:
        return await asyncio.to_thread(_text_to_speech_sync, text, voice)
    except Exception as e:
        logger.error("tts_failed provider=deepgram err=%s", e)
        raise

def _stream_tts_sync(text: str, voice: str = "alloy"):
    with httpx.stream(
        "POST",
        DEEPGRAM_TTS_URL,
        headers=_get_deepgram_headers(),
        json={"text": text},
        timeout=15.0,
    ) as response:
        response.raise_for_status()
        for chunk in response.iter_bytes(chunk_size=4096):
            yield chunk

async def stream_tts_chunks(text: str, voice: str = "alloy") -> AsyncGenerator[bytes, None]:
    loop = asyncio.get_event_loop()
    queue: asyncio.Queue = asyncio.Queue()

    def _producer():
        try:
            first_chunk = True
            t0 = time.perf_counter()
            for chunk in _stream_tts_sync(text, voice):
                if first_chunk:
                    elapsed = time.perf_counter() - t0
                    loop.call_soon_threadsafe(
                        logger.info,
                        "tts_first_chunk_ms=%.0f provider=deepgram text_len=%d",
                        elapsed * 1000,
                        len(text),
                    )
                    first_chunk = False
                loop.call_soon_threadsafe(queue.put_nowait, chunk)
        except Exception as e:
            loop.call_soon_threadsafe(logger.error, "tts_stream_error: %s", e)
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    loop.run_in_executor(None, _producer)

    while True:
        chunk = await queue.get()
        if chunk is None:
            break
        yield chunk
