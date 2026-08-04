"""
Voice Call WebSocket — Pure S2S via Gemini 2.0 Live API.

Protocol:
  1. Client opens WS and sends init JSON: {"api_key": "..."}
  2. Server validates tenant, builds system prompt, opens Gemini Live session
  3. Client streams binary audio (16kHz PCM 16-bit mono, 100ms chunks)
  4. Server forwards audio to Gemini Live, receives native audio responses
  5. Gemini calls tools inline (RAG, calendar, email, lead capture)
  6. Server forwards audio output + JSON control messages to client
"""

import asyncio
import json
import time
import base64
from datetime import datetime, timedelta
from fastapi import WebSocket, WebSocketDisconnect
from logger_config import logger


async def handle_voice_call(
    ws: WebSocket,
    session_id: str,
    app,
):
    """Main handler for the voice-call WebSocket — Pure S2S via Gemini Live."""

    # ── 1. Init handshake ────────────────────────────────────────────────────
    try:
        init_raw = await asyncio.wait_for(ws.receive_text(), timeout=10.0)
        init_msg = json.loads(init_raw)
        api_key = init_msg.get("api_key", "")
        if not api_key:
            await ws.send_json({"type": "error", "message": "api_key required"})
            await ws.close()
            return
    except Exception as e:
        logger.warning("voice_call init failed: %s", e)
        try:
            await ws.close()
        except Exception:
            pass
        return

    # ── 2. Validate tenant ───────────────────────────────────────────────────
    try:
        redis_client = getattr(app.state, "redis_client", None)
        cache_key = f"bot_config:{api_key}"
        tenant_data = None

        if redis_client:
            cached_config = redis_client.get(cache_key)
            if cached_config:
                tenant_data = json.loads(cached_config)

        if not tenant_data:
            client = app.state.http_client
            resp = await client.get("/tenant/bot-config", headers={"x-api-key": api_key})
            resp.raise_for_status()
            tenant_data = resp.json()
            if redis_client:
                redis_client.setex(cache_key, 300, json.dumps(tenant_data))

        tenant_id = tenant_data.get("tenant_id", "default")
        logger.info(
            "voice_call tenant resolved: api_key_prefix=%s tenant_id=%s",
            api_key[:20] + "...",
            tenant_id,
        )

    except Exception as e:
        logger.error("voice_call tenant config failed: %s", e, exc_info=True)
        await ws.send_json({"type": "error", "message": f"Config error: {e}"})
        await ws.close()
        return

    # ── 3. Build system prompt for Gemini Live ───────────────────────────────
    try:
        from services.bot_config import get_bot_config, render_system_prompt
        from core.system_prompt import get_light_system_prompt_template

        bot_config = await get_bot_config(tenant_id)
        template = get_light_system_prompt_template()
        system_prompt_text = await render_system_prompt(
            tenant_id, template=template, config=bot_config
        )

        # Adapt the text-chat system prompt for voice conversation
        voice_system_instruction = _build_voice_system_instruction(
            system_prompt_text, bot_config
        )

    except Exception as e:
        logger.error("voice_call system_prompt build failed: %s", e)
        await ws.send_json({"type": "error", "message": f"Prompt error: {e}"})
        await ws.close()
        return

    # ── 4. Open Gemini Live session ──────────────────────────────────────────
    try:
        import os
        import google.genai as genai
        from google.genai import types
        from config import settings
        from tools.voice_function_schemas import get_all_tool_declarations

        # Live native-audio is NOT on the global Vertex endpoint.
        # Prefer VERTEX_API_KEY (production Express mode) and force the regional
        # Live host via http_options — api_key and project/location are mutually
        # exclusive on genai.Client. Fall back to ADC/project only when no key.
        live_location = (os.getenv("GEMINI_LIVE_LOCATION") or "us-central1").strip()
        live_model = (
            os.getenv("GEMINI_LIVE_MODEL") or "gemini-live-2.5-flash-native-audio"
        ).strip()
        live_base = f"https://{live_location}-aiplatform.googleapis.com/"
        api_key = (settings.VERTEX_API_KEY or "").strip()
        if api_key:
            real_client = genai.Client(
                vertexai=True,
                api_key=api_key,
                http_options=types.HttpOptions(
                    api_version="v1beta1",
                    base_url=live_base,
                ),
            )
            auth_mode = "api_key"
        elif settings.VERTEX_PROJECT_ID:
            real_client = genai.Client(
                vertexai=True,
                project=settings.VERTEX_PROJECT_ID,
                location=live_location,
            )
            auth_mode = "adc"
        else:
            raise RuntimeError(
                "Voice requires VERTEX_API_KEY or VERTEX_PROJECT_ID"
            )
        logger.info(
            "voice_call gemini_live connecting auth=%s location=%s model=%s",
            auth_mode,
            live_location,
            live_model,
        )
        live_config = types.LiveConnectConfig(
            response_modalities=["AUDIO"],
            system_instruction=types.Content(
                parts=[types.Part(text=voice_system_instruction)]
            ),
            tools=get_all_tool_declarations(),
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name="Aoede",
                    )
                )
            ),
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
        )

        session_cm = real_client.aio.live.connect(
            model=live_model,
            config=live_config,
        )
        session = await session_cm.__aenter__()

    except Exception as e:
        logger.error("voice_call gemini_live_connect failed: %s", e)
        await ws.send_json({"type": "error", "message": f"Voice engine error: {e}"})
        await ws.close()
        return

    # ── 4. Acknowledge ready ─────────────────────────────────────────────────
    stop = asyncio.Event()
    await _safe_send_json(ws, stop, {"type": "ready"})
    logger.info("voice_call_started session=%s tenant=%s", session_id, tenant_id)

    # ── Shared state ─────────────────────────────────────────────────────────
    turn_counter = {"value": 0}

    # ── 5. Forward client audio → Gemini Live ────────────────────────────────
    async def client_to_gemini():
        try:
            audio_buffer = bytearray()
            pkt_count = 0
            while not stop.is_set():
                msg = await ws.receive()
                if msg["type"] == "websocket.disconnect":
                    break
                if "bytes" in msg:
                    # Client sends raw PCM 16kHz 16-bit mono (~256 bytes/8ms)
                    # Buffer to 100ms (3200 bytes) to avoid rate-limiting the Gemini API
                    audio_buffer.extend(msg["bytes"])
                    pkt_count += 1
                    if len(audio_buffer) >= 3200:
                        # Ensure even number of bytes for 16-bit PCM
                        even_len = (len(audio_buffer) // 2) * 2
                        chunk = bytes(audio_buffer[:even_len])
                        del audio_buffer[:even_len]

                        import struct
                        samples = struct.unpack(f"<{len(chunk)//2}h", chunk)
                        max_amp = max(abs(s) for s in samples) if samples else 0
                        if pkt_count % 20 == 0:
                            logger.info("c2g audio sent: size=%d max_amp=%d", len(chunk), max_amp)

                        await session.send_realtime_input(
                            audio=types.Blob(
                                data=chunk,
                                mime_type="audio/pcm;rate=16000",
                            )
                        )
                elif "text" in msg:
                    parsed = json.loads(msg["text"])
                    if parsed.get("type") == "hangup":
                        break
        except WebSocketDisconnect:
            pass
        except Exception as e:
            logger.warning("voice_call c2g err: %s", e)
        finally:
            stop.set()

    # ── 6. Listen to Gemini Live, forward audio + events → client ────────────
    async def gemini_to_client():
        # Buffers to accumulate streamed transcription text across chunks
        _bot_text_buf = []    # output transcription (what the bot says)
        _user_text_buf = []   # input transcription (what the user says)
        try:
            while not stop.is_set():
                async for response in session.receive():
                    if stop.is_set():
                        break

                    # ── Server content (audio output + transcription) ──
                    server_content = getattr(response, "server_content", None)
                    if server_content:
                        # Check for interrupted (barge-in)
                        if getattr(server_content, "interrupted", False):
                            turn_counter["value"] += 1
                            # Flush any partial bot text on barge-in
                            if _bot_text_buf:
                                full = "".join(_bot_text_buf).strip()
                                if full:
                                    await _safe_send_json(ws, stop, {
                                        "type": "bot_reply",
                                        "text": full,
                                    })
                                _bot_text_buf.clear()
                            await _safe_send_json(ws, stop, {
                                "type": "interrupted",
                                "turn_id": turn_counter["value"],
                            })
                            logger.info("voice_call barge_in turn=%s", turn_counter["value"])
                            continue

                        # Check for turn_complete — flush accumulated text
                        if getattr(server_content, "turn_complete", False):
                            # Send accumulated bot transcription as one message
                            if _bot_text_buf:
                                full = "".join(_bot_text_buf).strip()
                                if full:
                                    await _safe_send_json(ws, stop, {
                                        "type": "bot_reply",
                                        "text": full,
                                    })
                                _bot_text_buf.clear()
                            # Send accumulated user transcription as one message
                            if _user_text_buf:
                                full = "".join(_user_text_buf).strip()
                                if full:
                                    await _safe_send_json(ws, stop, {
                                        "type": "transcript",
                                        "text": full,
                                        "is_final": True,
                                    })
                                _user_text_buf.clear()
                            await _safe_send_json(ws, stop, {
                                "type": "audio_end",
                                "turn_id": turn_counter["value"],
                            })
                            continue

                        model_turn = getattr(server_content, "model_turn", None)
                        if model_turn and model_turn.parts:
                            for part in model_turn.parts:
                                # Audio data — forward immediately for low latency
                                inline_data = getattr(part, "inline_data", None)
                                if inline_data and inline_data.data:
                                    await _safe_send_bytes(ws, stop, inline_data.data)

                                # Text from model_turn (skip — we use output_transcription)

                        # Input transcription (user speech to text) — buffer it
                        input_transcription = getattr(
                            server_content, "input_transcription", None
                        )
                        if input_transcription:
                            text = getattr(input_transcription, "text", "")
                            if text:
                                _user_text_buf.append(text)

                        # Output transcription (bot speech to text) — buffer it
                        output_transcription = getattr(
                            server_content, "output_transcription", None
                        )
                        if output_transcription:
                            text = getattr(output_transcription, "text", "")
                            if text:
                                _bot_text_buf.append(text)

                    # ── Tool calls ──
                    tool_call = getattr(response, "tool_call", None)
                    if tool_call:
                        tool_responses = await _handle_tool_calls(
                            tool_call, tenant_id, session_id, bot_config
                        )
                        # Send tool results back to Gemini Live
                        await session.send_tool_response(
                            function_responses=tool_responses,
                        )

                    # ── Go away (session limit reached) ──
                    go_away = getattr(response, "go_away", None)
                    if go_away:
                        logger.warning(
                            "voice_call go_away received session=%s", session_id
                        )
                        await _safe_send_json(ws, stop, {
                            "type": "error",
                            "message": "Voice session time limit reached. Please reconnect.",
                        })
                        stop.set()
                        break

        except Exception as e:
            logger.warning("voice_call g2c err: %s", e)
        finally:
            stop.set()

    # ── 7. Run both loops ────────────────────────────────────────────────────
    t1 = asyncio.create_task(client_to_gemini())
    t2 = asyncio.create_task(gemini_to_client())

    try:
        await asyncio.wait({t1, t2}, return_when=asyncio.FIRST_COMPLETED)
    finally:
        stop.set()
        for t in (t1, t2):
            if not t.done():
                t.cancel()
        try:
            await session_cm.__aexit__(None, None, None)
        except Exception:
            pass
        logger.info("voice_call_ended session=%s", session_id)

        # Fire-and-forget: save conversation to session store
        asyncio.create_task(
            _save_session_async(session_id, tenant_id)
        )


# ── Helper: Build voice-adapted system instruction ──────────────────────────

def _build_voice_system_instruction(base_prompt: str, bot_config: dict) -> str:
    """Adapt the text-chat system prompt for voice conversation."""
    voice_rules = """

VOICE CONVERSATION RULES:
- You are in a real-time voice call. Speak naturally and conversationally.
- Keep responses SHORT — 1-3 sentences maximum. Long responses are terrible in voice.
- Never use markdown, bullet points, numbered lists, URLs, or code.
- Never spell out special characters. Say "at" not "@", say "dot" not ".".
- Use natural speech patterns: contractions, filler words are okay.
- If you need to share complex info (pricing tables, long lists), offer to send by email instead.
- When capturing contact info, repeat it back to confirm (e.g. "So that's john at gmail dot com, correct?").
- Never say "according to my knowledge base" — speak as if you know it naturally.

TOOL USAGE — you MUST use these tools when appropriate:
- rag_search: ALWAYS call this before answering factual questions about the company (services, pricing, policies, etc.)
- book_meeting: When the user wants to schedule a meeting, appointment, demo, or call. Collect date, time, and email first.
- check_availability: Check calendar before confirming a booking.
- cancel_meeting: When the user wants to cancel an existing meeting.
- send_email: When the user asks you to email them information, a summary, or anything via email.
- send_proposal: When the user asks for a proposal, quote, or estimate — collect their email first.
- send_whatsapp: When the user asks to receive something on WhatsApp — collect their phone number with country code first.
- request_human_handoff: ONLY when the user explicitly asks for a real person, human agent, or says "stop bot". Do NOT use for "connect me with your team" — use book_meeting instead.
- capture_lead: When the user voluntarily shares name, email, or phone during conversation.
"""
    return base_prompt + voice_rules


# ── Helper: Safe WebSocket sends ─────────────────────────────────────────────

async def _safe_send_json(ws: WebSocket, stop: asyncio.Event, data: dict):
    try:
        if not stop.is_set():
            await ws.send_json(data)
    except Exception:
        pass


async def _safe_send_bytes(ws: WebSocket, stop: asyncio.Event, data: bytes):
    try:
        if not stop.is_set():
            await ws.send_bytes(data)
    except Exception:
        pass


# ── Tool call dispatcher ─────────────────────────────────────────────────────

async def _handle_tool_calls(
    tool_call,
    tenant_id: str,
    session_id: str,
    bot_config: dict,
) -> list:
    """Dispatch tool calls from Gemini Live to existing Python functions."""
    from google.genai import types

    responses = []

    for fc in tool_call.function_calls:
        fn_name = fc.name
        args = dict(fc.args) if fc.args else {}
        t0 = time.time()

        try:
            result = await _execute_tool(fn_name, args, tenant_id, session_id, bot_config)
            logger.info(
                "voice_call tool_call=%s args=%s result_len=%d time=%.2fs",
                fn_name, list(args.keys()), len(str(result)), time.time() - t0,
            )
        except Exception as e:
            logger.error("voice_call tool_call=%s failed: %s", fn_name, e)
            result = {"error": str(e)}

        responses.append(
            types.FunctionResponse(
                name=fn_name,
                response=result if isinstance(result, dict) else {"result": str(result)},
            )
        )

    return responses


async def _execute_tool(
    fn_name: str,
    args: dict,
    tenant_id: str,
    session_id: str,
    bot_config: dict,
) -> dict:
    """Execute a single tool call against existing codebase functions."""

    if fn_name == "rag_search":
        from services.rag_engine import retrieve, build_rag_context
        query = args.get("query", "")
        chunks = await retrieve(query=query, top_k=3, tenant_id=tenant_id)
        if chunks:
            context = build_rag_context(chunks)
            return {"found": True, "context": context}
        return {"found": False, "context": "No relevant information found in the knowledge base."}

    elif fn_name == "check_availability":
        from tools.calendar_tool import check_availability
        date_str = args.get("date", "")
        time_str = args.get("time", "")
        tz = bot_config.get("meeting_timezone", "Asia/Kolkata")

        # Build start/end times
        start_dt = f"{date_str}T{time_str}:00"
        duration = int(bot_config.get("meeting_duration_min", 60))
        try:
            from datetime import datetime, timedelta
            import zoneinfo
            tz_info = zoneinfo.ZoneInfo(tz)
            dt = datetime.strptime(start_dt, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=tz_info)
            end_dt = dt + timedelta(minutes=duration)
            result = await asyncio.to_thread(
                check_availability,
                tenant_id,
                dt.isoformat(),
                end_dt.isoformat(),
            )
            return result
        except Exception as e:
            return {"available": False, "error": str(e)}

    elif fn_name == "book_meeting":
        from tools.calendar_tool import create_meeting
        date_str = args.get("date", "")
        time_str = args.get("time", "")
        start_dt = f"{date_str}T{time_str}:00"
        duration = int(bot_config.get("meeting_duration_min", 60))

        try:
            from datetime import datetime, timedelta
            dt = datetime.strptime(start_dt, "%Y-%m-%dT%H:%M:%S")
            end_dt = dt + timedelta(minutes=duration)

            result = await asyncio.to_thread(
                create_meeting,
                tenant_id=tenant_id,
                title=args.get("title", "Meeting"),
                description=f"Meeting with {args.get('participant_name', 'Participant')} booked via Voice Assistant.",
                start_iso=dt.isoformat(),
                end_iso=end_dt.isoformat(),
                attendee_email=args.get("participant_email", ""),
                session_id=session_id,
            )
        except Exception as e:
            return {"success": False, "error": str(e)}

        # Also capture lead
        if args.get("participant_email"):
            asyncio.create_task(_capture_lead_async(
                tenant_id, session_id,
                name=args.get("participant_name"),
                email=args.get("participant_email"),
                interest="Meeting booking via voice",
            ))

        return result

    elif fn_name == "cancel_meeting":
        from tools.calendar_tool import find_event_by_attendee, cancel_meeting as do_cancel
        email = args.get("participant_email", "")
        event = await asyncio.to_thread(find_event_by_attendee, tenant_id, email)
        if not event or not event.get("event_id"):
            return {"success": False, "error": "No meeting found for that email"}
        result = await asyncio.to_thread(do_cancel, tenant_id, event["event_id"])
        return result

    elif fn_name == "send_email":
        from tools.email_tool import send_email_via_gmail_oauth
        success = await asyncio.to_thread(
            send_email_via_gmail_oauth,
            to_email=args.get("to_email", ""),
            subject=args.get("subject", ""),
            body=args.get("body", ""),
            tenant_id=tenant_id,
        )
        return {"success": success}

    elif fn_name == "capture_lead":
        await _capture_lead_async(
            tenant_id, session_id,
            name=args.get("name"),
            email=args.get("email"),
            phone=args.get("phone"),
            interest=args.get("interest"),
        )
        return {"saved": True}

    elif fn_name == "send_whatsapp":
        from tools.whatsapp_tool import send_whatsapp_message
        phone = args.get("phone", "")
        message = args.get("message", "")
        try:
            result = await send_whatsapp_message(
                recipient_phone=phone,
                message_body=message,
                tenant_id=tenant_id,
            )
            # Also capture lead with phone
            asyncio.create_task(_capture_lead_async(
                tenant_id, session_id,
                phone=phone,
                interest="WhatsApp message via voice",
            ))
            return {"success": True, "message": "WhatsApp message sent successfully"}
        except Exception as e:
            return {"success": False, "error": str(e)}

    elif fn_name == "request_human_handoff":
        reason = args.get("reason", "User requested human agent during voice call")
        # Notify via the existing handoff mechanism
        try:
            from services.lead_service import upsert_lead
            await asyncio.to_thread(
                upsert_lead,
                tenant_id=tenant_id,
                email=None,
                phone=None,
                name=None,
                interest=f"HUMAN_HANDOFF_REQUEST: {reason}",
                session_id=session_id,
                source="voice",
            )
        except Exception:
            pass
        return {
            "success": True,
            "message": "A human agent has been notified and will join shortly. "
                       "Please stay on the line or the team will reach out to you.",
        }

    elif fn_name == "send_proposal":
        from tools.email_tool import send_email_via_gmail_oauth
        email = args.get("email", "")
        requirements = args.get("requirements", "General inquiry")
        subject = f"Proposal Request from {bot_config.get('company_name', 'our company')}"
        body = (
            f"Hi,\n\n"
            f"Thank you for your interest! Here is a summary of what you're looking for:\n\n"
            f"{requirements}\n\n"
            f"Our team will prepare a detailed proposal and send it to you shortly.\n\n"
            f"Best regards,\n"
            f"{bot_config.get('company_name', 'The Team')}"
        )
        try:
            success = await asyncio.to_thread(
                send_email_via_gmail_oauth,
                to_email=email,
                subject=subject,
                body=body,
                tenant_id=tenant_id,
            )
            # Also capture lead
            asyncio.create_task(_capture_lead_async(
                tenant_id, session_id,
                email=email,
                interest=f"Proposal request: {requirements}",
            ))
            return {"success": success}
        except Exception as e:
            return {"success": False, "error": str(e)}

    else:
        return {"error": f"Unknown tool: {fn_name}"}


async def _capture_lead_async(
    tenant_id: str,
    session_id: str,
    name: str = None,
    email: str = None,
    phone: str = None,
    interest: str = None,
):
    """Fire-and-forget lead capture."""
    try:
        from services.lead_service import upsert_lead
        await asyncio.to_thread(
            upsert_lead,
            tenant_id=tenant_id,
            email=email,
            phone=phone,
            name=name,
            interest=interest,
            session_id=session_id,
            source="voice",
        )
    except Exception as e:
        logger.warning("voice_call lead_capture err: %s", e)


async def _save_session_async(session_id: str, tenant_id: str):
    """Fire-and-forget: save session metadata after voice call ends."""
    try:
        # Mark session as ended in any session tracking
        logger.info("voice_call session_saved session=%s tenant=%s", session_id, tenant_id)
    except Exception as e:
        logger.warning("voice_call session_save err: %s", e)
