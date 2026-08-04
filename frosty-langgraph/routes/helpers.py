# This file is around 360 lines to keep the API data structures, IP parsers, and voice helper utilities cohesive.
import os
import json
import base64
import ipaddress
import time
import urllib.parse
import httpx
import asyncio
from fastapi import Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from logger_config import logger

BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8000").replace("localhost", "127.0.0.1")
_GEO_CACHE_TTL_SECONDS = 60 * 60 * 6
_GEO_CACHE_MAX_ITEMS = 2048
_geo_cache: dict[str, dict] = {}


class ChatRequest(BaseModel):
    message: str | None = None
    messages: list | None = None
    session_id: str = "default"
    channel: str = "website"

    def normalized_channel(self) -> str:
        from utils.channels import normalize_channel
        return normalize_channel(self.channel)


def _resolve_bot_id(channel: str) -> str:
    normalized = str(channel or "").strip().lower()
    if normalized == "whatsapp":
        return "whatsapp_bot"
    if normalized == "unified":
        return "unified_bot"
    return "website_bot"


def _extract_tokens_used(api_response: dict) -> int:
    """Best-effort usage extraction for Gemini/OpenAI style payloads."""
    try:
        llm_usage = api_response.get("llm_usage", {}) if isinstance(api_response, dict) else {}
        if not isinstance(llm_usage, dict):
            llm_usage = {}

        tokens = llm_usage.get("tokens_used")
        if tokens is not None:
            return max(0, int(tokens))

        usage_metadata = llm_usage.get("usage_metadata")
        if isinstance(usage_metadata, dict):
            total = usage_metadata.get("total_token_count")
            if total is not None:
                return max(0, int(total))
            prompt = int(usage_metadata.get("prompt_token_count") or 0)
            output = int(usage_metadata.get("candidates_token_count") or 0)
            if prompt or output:
                return max(0, prompt + output)

        usage = llm_usage.get("usage")
        if isinstance(usage, dict):
            total = usage.get("total_tokens")
            if total is not None:
                return max(0, int(total))

        if llm_usage.get("total_token_count") is not None:
            return max(0, int(llm_usage.get("total_token_count") or 0))
        if llm_usage.get("total_tokens") is not None:
            return max(0, int(llm_usage.get("total_tokens") or 0))
    except Exception:
        return 0
    return 0


def _json_safe(value):
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    return value


async def check_rate_limit(tenant_id: str, limit: int, window_seconds: int, redis_client) -> bool:
    try:
        import time
        import asyncio
        if not redis_client:
            return True
            
        current_minute = int(time.time() // window_seconds)
        cache_key = f"rate_limit:{tenant_id}:{current_minute}"
        
        def _run_redis_sync():
            with redis_client.pipeline() as pipe:
                pipe.incr(cache_key)
                pipe.expire(cache_key, window_seconds * 2)
                return pipe.execute()
                
        async def _run_redis_async():
            async with redis_client.pipeline() as pipe:
                pipe.incr(cache_key)
                pipe.expire(cache_key, window_seconds * 2)
                return await pipe.execute()
                    
        if hasattr(redis_client, "pipeline") and not asyncio.iscoroutinefunction(redis_client.pipeline):
            results = await asyncio.to_thread(_run_redis_sync)
        else:
            results = await _run_redis_async()
            
        request_count = results[0]
        
        if request_count > limit:
            return False
        return True
    except Exception as e:
        print(f"Rate limit Redis error: {e} — failing open")
        return True


def _normalize_ip_candidate(candidate: str) -> str:
    value = str(candidate or "").strip()
    if not value:
        return ""

    if value.startswith("[") and "]" in value:
        value = value[1:value.index("]")]

    if "." in value and value.count(":") == 1:
        host, port = value.rsplit(":", 1)
        if port.isdigit():
            value = host

    return value.strip()


def _extract_client_ip(request: Request) -> str:
    headers = request.headers
    for key in ("x-forwarded-for", "x-real-ip", "cf-connecting-ip", "x-client-ip"):
        raw = str(headers.get(key, "") or "").strip()
        if not raw:
            continue
        for part in raw.split(","):
            ip_value = _normalize_ip_candidate(part)
            if ip_value:
                return ip_value

    if request.client and request.client.host:
        return _normalize_ip_candidate(str(request.client.host))

    return ""


def _is_public_ip(ip_value: str) -> bool:
    try:
        parsed = ipaddress.ip_address(ip_value)
    except Exception:
        return False

    return not (
        parsed.is_private
        or parsed.is_loopback
        or parsed.is_link_local
        or parsed.is_reserved
        or parsed.is_multicast
        or parsed.is_unspecified
    )


async def _lookup_location(client: httpx.AsyncClient, ip_value: str) -> dict:
    now = time.time()
    cached = _geo_cache.get(ip_value)
    if cached and now - float(cached.get("ts") or 0) < _GEO_CACHE_TTL_SECONDS:
        data = cached.get("data")
        if isinstance(data, dict):
            return data

    if not ip_value:
        return {
            "label": "",
            "city": "",
            "region": "",
            "country": "",
            "country_code": "",
            "ip": "",
            "source": "none",
        }

    if not _is_public_ip(ip_value):
        data = {
            "label": "Local",
            "city": "Local",
            "region": "",
            "country": "Unknown",
            "country_code": "--",
            "ip": ip_value,
            "source": "local",
        }
        _geo_cache[ip_value] = {"ts": now, "data": data}
        return data

    data = {
        "label": "Unknown",
        "city": "",
        "region": "",
        "country": "",
        "country_code": "",
        "ip": ip_value,
        "source": "none",
    }

    providers = [
        (
            f"http://ip-api.com/json/{urllib.parse.quote(ip_value)}",
            {"fields": "status,country,countryCode,regionName,city,query"},
            "ip-api",
        ),
        (
            f"https://ipapi.co/{urllib.parse.quote(ip_value)}/json/",
            None,
            "ipapi",
        ),
    ]

    for url, params, source in providers:
        try:
            resp = await client.get(url, params=params, timeout=4.0)
            if resp.status_code != 200:
                continue
            parsed = resp.json()
            payload = parsed if isinstance(parsed, dict) else {}

            if source == "ip-api":
                if str(payload.get("status") or "").lower() != "success":
                    continue
                city = str(payload.get("city") or "").strip()
                region = str(payload.get("regionName") or "").strip()
                country = str(payload.get("country") or "").strip()
                pieces = [x for x in (city, region, country) if x]
                data = {
                    "label": ", ".join(pieces) if pieces else "Unknown",
                    "city": city,
                    "region": region,
                    "country": country,
                    "country_code": str(payload.get("countryCode") or "").strip(),
                    "ip": str(payload.get("query") or ip_value).strip(),
                    "source": source,
                }
                break

            city = str(payload.get("city") or "").strip()
            region = str(payload.get("region") or "").strip()
            country = str(payload.get("country_name") or "").strip()
            pieces = [x for x in (city, region, country) if x]
            data = {
                "label": ", ".join(pieces) if pieces else "Unknown",
                "city": city,
                "region": region,
                "country": country,
                "country_code": str(payload.get("country_code") or "").strip(),
                "ip": str(payload.get("ip") or ip_value).strip(),
                "source": source,
            }
            break
        except Exception:
            continue

    if len(_geo_cache) >= _GEO_CACHE_MAX_ITEMS:
        _geo_cache.clear()
    _geo_cache[ip_value] = {"ts": now, "data": data}

    return data


async def _parse_chat_request(request: Request) -> ChatRequest:
    content_type = (request.headers.get("content-type") or "").lower()
    request.state.is_voice = False
    request.state.want_voice_reply = False

    def _looks_like_placeholder(text: str | None) -> bool:
        normalized = str(text or "").strip().lower()
        return normalized in ("", "[voice message]", "voice message", "(voice)")

    def _extract_transcript_from_obj(obj: dict) -> str | None:
        for key in (
            "transcript",
            "text",
            "voice_text",
            "spoken_text",
            "speech_text",
            "query",
        ):
            value = obj.get(key)
            if (
                isinstance(value, str)
                and value.strip()
                and not _looks_like_placeholder(value)
            ):
                return value.strip()
        return None

    def _extract_last_user_message(messages: list | None) -> str | None:
        if not isinstance(messages, list):
            return None
        for item in reversed(messages):
            if not isinstance(item, dict):
                continue
            role = str(item.get("role") or "").lower()
            if role and role not in ("user", "human"):
                continue
            content = item.get("content")
            if (
                isinstance(content, str)
                and content.strip()
                and not _looks_like_placeholder(content)
            ):
                return content.strip()
        return None

    def _decode_base64_audio(data: str | None) -> bytes | None:
        if not data or not isinstance(data, str):
            return None
        candidate = data.strip()
        if not candidate:
            return None
        if "," in candidate and "base64" in candidate.lower():
            candidate = candidate.split(",", 1)[1]
        try:
            return base64.b64decode(candidate, validate=False)
        except Exception:
            return None

    async def _try_transcribe(raw_payload: dict, audio_bytes: bytes | None) -> None:
        if not audio_bytes:
            return
        try:
            from tools.voice_tool import transcribe_audio
            transcribed = await run_in_threadpool(transcribe_audio, audio_bytes)
            if transcribed and transcribed.strip():
                raw_payload["message"] = transcribed.strip()
                request.state.is_voice = True
                print(f"[VOICE] Transcribed audio to text len={len(transcribed.strip())}")
        except Exception as e:
            print(f"[VOICE] Transcription failed: {e}")

    if "application/json" in content_type:
        raw_payload = await request.json()
        if not isinstance(raw_payload, dict):
            raw_payload = {}

        voice_hint = str(
            raw_payload.get("type") or raw_payload.get("input_type") or ""
        ).lower()
        request.state.want_voice_reply = voice_hint == "voice" or bool(
            raw_payload.get("voice_reply")
        )

        message_text = str(raw_payload.get("message") or "").strip()
        is_placeholder = _looks_like_placeholder(message_text)

        transcript_text = _extract_transcript_from_obj(raw_payload)
        if is_placeholder and transcript_text:
            raw_payload["message"] = transcript_text
            request.state.is_voice = True
            print(f"[VOICE] Using transcript text fallback len={len(transcript_text)}")
            return ChatRequest.model_validate(raw_payload)

        if is_placeholder and isinstance(raw_payload.get("messages"), list):
            fallback_text = _extract_last_user_message(raw_payload.get("messages"))
            if fallback_text:
                raw_payload["message"] = fallback_text
                print(f"[VOICE] Using messages fallback text len={len(fallback_text)}")
                return ChatRequest.model_validate(raw_payload)

        if is_placeholder:
            audio_bytes = None
            for key in ("audio", "audio_data", "audio_base64", "voice", "file"):
                value = raw_payload.get(key)
                if isinstance(value, str):
                    audio_bytes = _decode_base64_audio(value)
                elif isinstance(value, (bytes, bytearray)):
                    audio_bytes = bytes(value)
                if audio_bytes:
                    break
            await _try_transcribe(raw_payload, audio_bytes)
    elif (
        "multipart/form-data" in content_type
        or "application/x-www-form-urlencoded" in content_type
    ):
        form = await request.form()
        print(f"[VOICE] multipart keys={list(form.keys())}")

        payload_raw = form.get("payload")
        payload_json = None
        if isinstance(payload_raw, str) and payload_raw.strip().startswith(("{", "[")):
            try:
                payload_json = json.loads(payload_raw)
            except Exception:
                payload_json = None

        raw_payload = {
            "message": form.get("message")
            or (
                payload_json.get("message") if isinstance(payload_json, dict) else None
            ),
            "session_id": form.get("session_id")
            or (
                payload_json.get("session_id")
                if isinstance(payload_json, dict)
                else None
            )
            or "default",
        }

        voice_hint = str(form.get("type") or form.get("input_type") or "").lower()
        request.state.want_voice_reply = voice_hint == "voice" or str(
            form.get("voice_reply") or ""
        ).lower() in ("1", "true", "yes")

        messages_raw = form.get("messages")
        if not messages_raw and isinstance(payload_json, dict):
            embedded_messages = payload_json.get("messages")
            if isinstance(embedded_messages, list):
                raw_payload["messages"] = embedded_messages

        if isinstance(messages_raw, str) and messages_raw:
            try:
                raw_payload["messages"] = json.loads(messages_raw)
            except json.JSONDecodeError:
                raw_payload["messages"] = None

        transcript_text = None
        for key in (
            "transcript",
            "text",
            "voice_text",
            "spoken_text",
            "speech_text",
            "query",
        ):
            value = form.get(key)
            if (
                isinstance(value, str)
                and value.strip()
                and not _looks_like_placeholder(value)
            ):
                transcript_text = value.strip()
                break
        if not transcript_text and isinstance(payload_json, dict):
            transcript_text = _extract_transcript_from_obj(payload_json)

        message_text = str(raw_payload.get("message") or "").strip()
        is_placeholder = _looks_like_placeholder(message_text)

        if is_placeholder and transcript_text:
            raw_payload["message"] = transcript_text
            request.state.is_voice = True
            print(f"[VOICE] Using multipart transcript fallback len={len(transcript_text)}")
            return ChatRequest.model_validate(raw_payload)

        if is_placeholder and isinstance(raw_payload.get("messages"), list):
            fallback_text = _extract_last_user_message(raw_payload.get("messages"))
            if fallback_text:
                raw_payload["message"] = fallback_text
                print(f"[VOICE] Using multipart messages fallback len={len(fallback_text)}")
                return ChatRequest.model_validate(raw_payload)

        if is_placeholder:
            audio_bytes = None
            for _, value in form.multi_items():
                if hasattr(value, "read") and callable(value.read):
                    try:
                        candidate = await value.read()
                    except Exception:
                        continue
                    if isinstance(candidate, (bytes, bytearray)) and len(candidate) > 0:
                        audio_bytes = bytes(candidate)
                        break

            await _try_transcribe(raw_payload, audio_bytes)
            if _looks_like_placeholder(raw_payload.get("message")):
                print("[VOICE] placeholder remained after multipart parse; no transcript/audio extracted")
    else:
        raw_payload = {}

    payload = ChatRequest.model_validate(raw_payload)
    payload.channel = payload.normalized_channel()
    return payload


async def _log_conversation_bg(client, session_id, api_key):
    try:
        await client.post(
            "/tenant/analytics/log-conversation",
            headers={"x-api-key": api_key},
            json={"session_id": session_id},
        )
    except Exception as log_err:
        print(f"Warning: Failed to log conversation to backend in bg: {log_err}")


import re


def split_into_sentences(text: str) -> list[str]:
    raw = re.split(r"(?<=[.!?])\s+", text.strip())
    return [s.strip() for s in raw if s.strip()]


async def process_voice_reply_streaming(text: str) -> dict:
    from tools.tts_tool import text_to_speech

    sentences = split_into_sentences(text)
    if not sentences:
        return {"first_audio": None, "remaining_audios": [], "spoken_text": ""}

    sentences = sentences[:3]
    tts_tasks = [asyncio.create_task(text_to_speech(s)) for s in sentences]

    first_audio = await tts_tasks[0]
    print(f"[VOICE] First sentence TTS complete ({len(sentences[0])} chars) — TTFA achieved")

    remaining_audios = []
    if len(tts_tasks) > 1:
        remaining_results = await asyncio.gather(*tts_tasks[1:], return_exceptions=True)
        for i, result in enumerate(remaining_results):
            if isinstance(result, Exception):
                print(f"[VOICE] Sentence {i + 2} TTS failed: {result}")
            elif result:
                remaining_audios.append(result)

    return {
        "first_audio": first_audio,
        "remaining_audios": remaining_audios,
        "spoken_text": " ".join(sentences),
    }
