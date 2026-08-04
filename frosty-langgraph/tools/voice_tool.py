import os
import io
import logging
from openai import OpenAI  # Groq-compatible client only — not OpenAI chat models
from dotenv import load_dotenv

# 1. Force load the .env file from the project root
# Ensure your .env file has: GROQ_API_KEY=gsk_your_key_here
load_dotenv()

logger = logging.getLogger(__name__)

# 2. Initialize the client using Groq's OpenAI-compatible endpoint
# This is much faster than the standard OpenAI Whisper endpoint
GROQ_KEY = os.getenv("GROQ_API_KEY")

if not GROQ_KEY:
    logger.error("[VOICE] GROQ_API_KEY not found in environment variables!")
else:
    logger.info(f"[VOICE] Groq Client Initialized with key starting: {GROQ_KEY[:7]}...")

client = OpenAI(
    api_key=GROQ_KEY,
    base_url="https://api.groq.com/openai/v1",
)

def transcribe_audio(audio_bytes: bytes) -> str:
    """
    Transcribes audio bytes using Groq's ultra-fast Whisper LPU.
    Expected Latency: ~400ms - 700ms
    """
    if not audio_bytes or len(audio_bytes) < 100:
        logger.warning("[VOICE] Audio too short or empty.")
        return ""

    try:
        # 3. Wrap bytes in a file-like object and give it a name
        # The .webm extension tells Groq how to decode the browser audio
        audio_file = io.BytesIO(audio_bytes)
        audio_file.name = "voice_input.webm"

        # 4. Perform the transcription
        transcription = client.audio.transcriptions.create(
            model="whisper-large-v3",
            file=audio_file,
            response_format="text"
        )
        
        # Clean the result
        result_text = transcription.strip() if transcription else ""
        
        if not result_text:
            logger.info("[VOICE] Whisper returned empty text (silence).")
        else:
            logger.info(f"[VOICE] Transcription Success: '{result_text}'")
            
        return result_text

    except Exception as e:
        logger.error(f"[GROQ ERROR] Transcription failed: {e}")
        # Log the specific error to help debug 401s or 422s
        return ""