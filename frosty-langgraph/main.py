import json
import asyncio
from typing import Any, Dict

from langgraph.graph import StateGraph, END

from state import State
from logger_config import logger
from nodes import (
    classify_and_respond_node,
    classify_intent_node,      # backward-compat alias
    schedule_meeting_node,
    reschedule_meeting_node,
    email_flow_node,
    normal_chat_node,          # kept for backward-compat imports
    handle_confirmation,
    cancel_meeting_node,
    send_whatsapp_node,
    _clear_meeting_state,        # NEW — imported for cleanup
    _is_transient_failure_reply,
    _as_plain_text,
)


builder = StateGraph(State)

builder.add_node("classify_intent", classify_and_respond_node)
builder.add_node("schedule_meeting", schedule_meeting_node)
builder.add_node("reschedule_meeting", reschedule_meeting_node)
builder.add_node("email_flow_node", email_flow_node)
# normal_chat_node removed from graph — response is finalized in classify_and_respond_node
builder.add_node("cancel_meeting_node", cancel_meeting_node)
builder.add_node("send_whatsapp", send_whatsapp_node)


def route_by_intent(state: State) -> str:
    intent_block = state.get("intent") or {}
    intent = str(
        intent_block.get("intent", "normal_chat")
    )

    if intent == "cancel_meeting":
        return "cancel_meeting_node"
        
    if intent == "out_of_scope":
        # Response already finalized in classify_and_respond_node
        return END

    if intent == "request_human_handoff":
        # Canned reply + enqueue already handled in classify_and_respond_node
        return END

    if intent == "confirmation_reply":
        pending = intent_block.get("pending_action")
        if pending == "schedule_meeting":
            return "schedule_meeting"
        if pending == "send_whatsapp":
            return "send_whatsapp"
        return "send_email" # default fallback routes to email_flow

    known_intents = {
        "schedule_meeting",
        "reschedule_meeting",
        "cancel_meeting",
        "send_email",
        "send_email_only",
        "send_proposal",
        "send_whatsapp",
        "request_human_handoff",
        "missing_information",
        "confirmation_reply",
        "out_of_scope",
        "normal_chat",
    }
    if intent not in known_intents:
        logger.info(
            "route_by_intent: unknown intent "
            "'%s', mapping to normal_chat → END",
            intent
        )
        intent = "normal_chat"
    
    # normal_chat → END (response already in state from classify_and_respond_node)
    if intent == "normal_chat":
        return END
    
    return intent


builder.set_entry_point("classify_intent")

builder.add_conditional_edges(
    "classify_intent",
    route_by_intent,
    {
        "schedule_meeting": "schedule_meeting",
        "reschedule_meeting": "reschedule_meeting",
        "cancel_meeting_node": "cancel_meeting_node",
        "send_email": "email_flow_node",
        "send_email_only": "email_flow_node",
        "send_proposal": "email_flow_node",
        "send_whatsapp": "send_whatsapp",
        # ── FIX ── missing_information now
        # returns classify reply directly to the
        # user by routing to END immediately.
        "missing_information": END,
        "confirmation_reply": "email_flow_node",
        # ── MERGED ── normal_chat response is finalized
        # in classify_and_respond_node, routes to END.
        "normal_chat": END,
        END: END,
    },
)

graph = builder.compile()


from session_store import (
    get_session_state,
    save_session_state,
)


# ─────────────────────────────────────────
# STALE STATE FIELDS TO STRIP EACH TURN
# These keys must never carry over from a
# previous turn into a new intent cycle.
# ─────────────────────────────────────────
_STALE_KEYS = ["model_io", "response"]

# Intent fields that are safe to preserve
# across turns (they hold meeting context)
_PRESERVE_INTENT_FIELDS = {
    "email_stage",
    "pending_action",
    "meeting_date",
    "meeting_time",
    "meeting_title",
    "participant_name",
    "email_address",
    "meeting",
    "whatsapp_phone",
    "whatsapp_message",
}


def _should_clear_meeting_context(
    state: dict,
    user_message: str
) -> bool:
    """
    Detect if the user has moved to a new
    topic and the meeting state should be
    cleared. Prevents stale date/time from
    bleeding into unrelated intents.

    Clears if:
    - No active confirmation pending
    - No active email stage
    - User message looks like a fresh request
      unrelated to continuing meeting flow
    """
    if state.get("awaiting_confirmation"):
        return False

    email_stage = state.get(
        "intent", {}
    ).get("email_stage")
    if email_stage and email_stage != "None":
        return False

    if state.get(
        "letter_collection", {}
    ).get("active"):
        return False

    # Has stale meeting data but no active flow
    has_stale_meeting = bool(
        state.get("intent", {}).get(
            "meeting_date"
        )
    )
    if not has_stale_meeting:
        return False

    msg_lower = user_message.lower().strip()

    # Never clear if message contains an email address
    import re
    if re.search(r'[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', user_message):
        return False

    # Never clear if message looks like a date/time continuation
    continuation_patterns = [
        "on ", "at ", "march", "april", "may", "june",
        "july", "august", "september", "october",
        "november", "december", "january", "february",
        "monday", "tuesday", "wednesday", "thursday",
        "friday", "saturday", "sunday",
        "am", "pm", "tomorrow", "tommorrow", "tomorow", "today", "next",
        "morning", "afternoon", "evening",
        "9 am", "10 am", "11 am", "12 pm", "1 pm", "2 pm", "3 pm", "4 pm", "5 pm",
    ]
    is_continuation = any(
        p in msg_lower
        for p in continuation_patterns
    )
    if is_continuation:
        return False

    # Never clear if active intent is schedule_meeting
    current_intent = state.get("intent", {}).get("intent", "")
    if current_intent == "schedule_meeting":
        return False

    # Never clear if we have email_address stored
    # (means we are mid-booking flow)
    if state.get("intent", {}).get("email_address"):
        return False

    return True


async def chat_router(
    session_id: str,
    state: State,
    user_message: str,
    tenant_id: str = "default",
    channel: str = "website"
) -> str:
    """
    Main entry router enforcing confirmation
    priority before classification.

    Changes vs original:
    1. Strips stale model_io/response each turn
    2. Clears stale meeting state on new topics
    3. missing_information replies are returned
       directly without a second LLM call
    4. handle_confirmation now receives
       pending_action correctly
    """
    # ── 1. Load persisted state ──
    use_external_billing = bool(state.get("external_billing"))

    # Use asyncio.to_thread so the synchronous psycopg2 call doesn't block
    # the entire event loop. On cache-hit this returns in ~1ms from Redis.
    db_state = await asyncio.to_thread(get_session_state, session_id, tenant_id=tenant_id)

    # Strip stale output keys so old replies
    # never leak into new turns
    for k in _STALE_KEYS:
        db_state.pop(k, None)

    # Preserve current per-turn configuration before merge
    cal_conn = state.get("calendar_connected", False)
    voice_hist = state.get("voice_history")  # in-memory voice call buffer
    preloaded_config = state.get("bot_config")

    # Merge DB state on top of initial state
    state.update(db_state)  # type: ignore

    # Re-apply current per-turn context
    state["tenant_id"] = tenant_id
    state["calendar_connected"] = cal_conn
    state["channel"] = channel
    if isinstance(preloaded_config, dict) and preloaded_config:
        state["bot_config"] = preloaded_config
    if voice_hist is not None:
        state["voice_history"] = voice_hist

    # Ensure session context exists for downstream nodes.
    # normal_chat_node persists messages only when
    # state.session.session_id is present.
    if "session" not in state or not isinstance(
        state.get("session"), dict
    ):
        state["session"] = {}
    state["session"]["session_id"] = session_id

    # Force overwrite raw_message — state.update
    # just restored the previous turn's message
    if "input" not in state or not isinstance(
        state["input"], dict
    ):
        state["input"] = {}
    state["input"]["raw_message"] = user_message

    # ── 2. Clear stale meeting state ──
    # when user starts a genuinely new topic
    if _should_clear_meeting_context(
        state, user_message
    ):
        logger.info(
            "clearing_stale_meeting_state "
            "session=%s",
            session_id
        )
        _clear_meeting_state(state)

    logger.debug("STATE AT START: %s", state)

    # ── 2b. Reschedule slot selection ──
    # When bot just offered slot options
    # from reschedule flow and user picks
    # one (e.g. "9 am", "first one",
    # "go for 10"), carry the pending
    # reschedule date from state and book
    # directly without re-classifying.
    last_intent = (
        state.get("intent", {})
        .get("intent", "")
    )
    pending_reschedule_date = (
        state.get("intent", {})
        .get("meeting_date")
    )

    if (
        last_intent == "reschedule_meeting"
        and pending_reschedule_date
        and not state.get("awaiting_confirmation")
    ):
        # Try to extract a time from the
        # user message directly
        import re as _re2
        time_match = _re2.search(
            r'\b(\d{1,2})\s*(?::|\.)?'
            r'(\d{2})?\s*(am|pm)\b',
            user_message,
            _re2.IGNORECASE
        )
        if time_match:
            hour = int(time_match.group(1))
            mins = int(
                time_match.group(2) or 0
            )
            meridiem = (
                time_match.group(3).lower()
            )
            if meridiem == "pm" and hour != 12:
                hour += 12
            elif meridiem == "am" and hour == 12:
                hour = 0
            picked_time = (
                f"{hour:02d}:{mins:02d}"
            )

            # Inject correct date+time
            # into state before routing
            state["intent"][
                "meeting_time"
            ] = picked_time
            # Keep meeting_date as-is
            # (already March 9 in state)

            logger.info(
                "reschedule_slot_picked "
                "date=%s time=%s session=%s",
                pending_reschedule_date,
                picked_time,
                session_id
            )

            from nodes import (
                reschedule_meeting_node
            )
            result = reschedule_meeting_node(
                state
            )
            save_session_state(
                session_id, result, tenant_id=tenant_id
            )
            api_response = (
                result.get("model_io", {})
                .get("api_response", {})
            )
            return json.dumps(
                api_response or {
                    "intent": "normal_chat",
                    "reply": (
                        "I had trouble booking "
                        "that slot. Please try "
                        "again."
                    )
                }
            )

    # ── 3. Confirmation guard FIRST ──
    if state.get("awaiting_confirmation"):
        print("[ROUTER] Handling confirmation directly")
        logger.debug("CONFIRMATION FLOW ACTIVE")

        # ── CONFLICT GUARD ──
        # If email_stage is ask_email but no
        # recipient yet, user still needs to
        # provide email. Don't treat as
        # confirmation — fall through to
        # ask_email handler below.
        current_stage = (
            state.get("intent", {})
            .get("email_stage", "")
        )
        recipient = (
            state.get("recipient") or
            state.get("intent", {}).get(
                "email_address"
            )
        )

        if (
            current_stage == "ask_email" and
            not recipient
        ):
            # Not a confirmation — user needs
            # to provide email. Clear flag
            # and fall through to ask_email.
            state["awaiting_confirmation"] = False
            save_session_state(session_id, state, tenant_id=tenant_id)

        else:
            # Normal confirmation flow
            state["input"]["raw_message"] = (
                user_message
            )
            result = await handle_confirmation(state)
            save_session_state(session_id, state, tenant_id=tenant_id)
            return json.dumps(result)

    # ── 4. Active email / letter collection (shared with stream router) ──
    from nodes.pregraph_email import handle_pregraph_email_turn
    email_turn = await handle_pregraph_email_turn(
        state, user_message, session_id, tenant_id=tenant_id
    )
    if email_turn is not None:
        return json.dumps(email_turn)

    # ── WhatsApp handoff flow ──
    if state.get("intent", {}).get("intent") == "whatsapp_handoff":
        wa_phone = state.get("intent", {}).get("wa_phone", "")

        # If no phone yet, reuse a previously collected number before asking cold.
        if not wa_phone:
            try:
                from nodes.whatsapp_node import _extract_whatsapp_phone
                wa_phone = _extract_whatsapp_phone(user_message)
            except Exception:
                wa_phone = ""
        if not wa_phone:
            stored_phone = ""
            try:
                import asyncio as _asyncio
                from services.lead_service import get_lead_snapshot
                _lead = await _asyncio.to_thread(
                    get_lead_snapshot, tenant_id, session_id
                )
                stored_phone = str(_lead.get("phone") or "").strip()
            except Exception as _lp_err:
                logger.warning("handoff_lead_phone_lookup_failed: %s", _lp_err)
            if stored_phone:
                import re as _re
                digits = _re.sub(r"\D", "", stored_phone)
                # Delegate confirmation to the send_whatsapp flow, which
                # understands confirm_previous_phone on the next turn.
                state["intent"]["whatsapp_phone"] = digits
                state["intent"]["whatsapp_message"] = (
                    state.get("intent", {}).get("reply")
                    or "Hi! You can continue our conversation here on WhatsApp."
                )
                state["intent"]["email_stage"] = "confirm_previous_phone"
                state["intent"]["pending_action"] = "send_whatsapp"
                save_session_state(session_id, state, tenant_id=tenant_id)
                return json.dumps({
                    "intent": "whatsapp_handoff",
                    "reply": (
                        f"I already have your number ending in {digits[-4:]} — "
                        "should I use that, or a different number?"
                    )
                })

        if not wa_phone:
            state["intent"]["pending_action"] = "whatsapp_handoff"
            state["intent"]["email_stage"] = "ask_wa_phone"
            save_session_state(session_id, state, tenant_id=tenant_id)
            return json.dumps({
                "intent": "whatsapp_handoff",
                "reply": (
                    "Sure! Please share your WhatsApp "
                    "number so I can send it over. "
                    "For example: 919876543210"
                )
            })

        # Phone captured — trigger handoff
        from tools.whatsapp_tool import (
            send_whatsapp_message,
            create_session_bridge,
            validate_whatsapp_phone
        )

        is_valid, err = validate_whatsapp_phone(wa_phone)
        if not is_valid:
            return json.dumps({
                "intent": "whatsapp_handoff",
                "reply": (
                    f"That number doesn't look right. "
                    f"Please share it in full format "
                    f"like 919876543210."
                )
            })

        # Get the message to send
        handoff_message = (
            state.get("intent", {}).get("reply") or
            "Hi! You can continue our conversation here on WhatsApp."
        )

        # Create session bridge — copies context
        from services.whatsapp_session import canonical_wa_session_id, normalize_phone

        phone_n = normalize_phone(wa_phone)
        wa_session_id = canonical_wa_session_id(tenant_id, phone_n)
        create_session_bridge(
            website_session_id=session_id,
            wa_session_id=wa_session_id,
            tenant_id=tenant_id,
            user_phone=wa_phone
        )

        # Send message on WhatsApp
        result = await send_whatsapp_message(
            recipient_phone=wa_phone,
            message_body=handoff_message,
            tenant_id=tenant_id
        )

        if result.get("success"):
            reply = (
                f"Done! I've sent the message to "
                f"{wa_phone} on WhatsApp. "
                f"You can continue our conversation there "
                f"and I'll remember everything we discussed here."
            )
        else:
            reply = (
                "I couldn't send the WhatsApp message. "
                "Please check the number and try again."
            )

        save_session_state(session_id, state, tenant_id=tenant_id)
        return json.dumps({
            "intent": "whatsapp_handoff",
            "reply": reply
        })

    # ─────────────────────────────────────
    # ── FIX: missing_information shortcut ──
    # If classify already produced a good
    # clarifying reply, return it directly
    # without invoking normal_chat_node.
    # This eliminates the double LLM call
    # that was adding 3-10 seconds of latency.
    # We check AFTER running classify via graph
    # below, so we intercept the result there.
    # ─────────────────────────────────────

    # ── 5. Run LangGraph ──
    print("[ROUTER] Running classify_intent")
    logger.info(
        "[GRAPH] invoking graph with EXACT "
        "input message=%s",
        repr(user_message)
    )
    print(
        f"[DEBUG][chat_router] Invoking graph "
        f"EXACTLY with: {repr(user_message)}"
    )
    # Subscription billing — credit wallet checks retired.
    if not use_external_billing:
        from services.conversation_meter import check_subscription_allows_chat
        sub_status = await check_subscription_allows_chat(tenant_id)
        if not sub_status.get("allowed"):
            blocked_response = {
                "intent": "normal_chat",
                "reply": "Active subscription required. Please visit billing to activate your plan.",
                "llm_usage": {"tokens_used": 0, "model": "subscription_guard"},
            }
            return json.dumps(blocked_response)

    result_state = state
    async for chunk in graph.astream(state):
        print(f"CHUNK KEYS: {list(chunk.keys())}")
        print(f"CHUNK CONTENT: {str(chunk)[:200]}")
        # The last chunk's value is the updated state for that node
        for node_name, node_state in chunk.items():
            result_state = node_state
    # Persist graph modifications
    save_session_state(session_id, result_state, tenant_id=tenant_id)

    # ── FIX: missing_information shortcut ──
    # classify_intent_node already set
    # model_io.api_response for this intent.
    # Don't let normal_chat_node re-run it.
    # The graph already routes it to
    # normal_chat which makes a second LLM
    # call — we intercept the classify reply
    # here when intent is missing_information
    # and the classify reply is substantial.
    intent_after = (
        result_state.get("intent", {})
        .get("intent", "")
    )
    classify_reply = (
        result_state.get("intent", {})
        .get("reply", "")
    )

    ACTION_INTENTS = {
        "schedule_meeting",
        "reschedule_meeting",
        "cancel_meeting",
        "send_email",
        "send_email_only",
        "send_proposal",
        "send_whatsapp",
        "email_flow",
        "ask_email",
    }

    model_io_response = (
        result_state.get("model_io", {})
        .get("api_response", {})
    )
    model_io_llm_usage = (
        result_state.get("model_io", {})
        .get("llm_usage", {})
    )

    if intent_after == "schedule_meeting":
        # schedule_meeting_node already ran
        # inside graph.invoke above.
        # Use its result from model_io directly.
        # Only fall back to classify reply if
        # model_io is empty (calendar not connected).
        if model_io_response and model_io_response.get("reply"):
            api_response = model_io_response
        else:
            # Calendar not connected or node failed
            # Run it once more to get the proper
            # "calendar not connected" message
            checking_reply = classify_reply or (
                "One moment, let me check that slot..."
            )
            try:
                from nodes import schedule_meeting_node as _smn
                _booking = await _smn(result_state)
                _booking_resp = (
                    _booking.get("model_io", {})
                    .get("api_response", {})
                )
                save_session_state(
                    session_id, _booking,
                    tenant_id=tenant_id
                )
                if _booking_resp.get("reply"):
                    api_response = _booking_resp
                else:
                    api_response = {
                        "intent": "schedule_meeting",
                        "reply": checking_reply,
                    }
            except Exception as _e:
                logger.error(
                    "schedule_meeting fallback failed: %s", _e
                )
                api_response = {
                    "intent": "schedule_meeting",
                    "reply": checking_reply,
                }

    elif intent_after in ACTION_INTENTS and model_io_response:
        api_response = model_io_response

    elif (
        intent_after == "missing_information" and
        classify_reply and
        len(classify_reply) > 20
    ):
        api_response = {
            "intent": "missing_information",
            "reply": classify_reply,
        }

    elif model_io_response:
        api_response = model_io_response

    else:
        api_response = {
            "intent": intent_after or "normal_chat",
            "reply": classify_reply or (
                "How can I help you today?"
            ),
        }

    if (
        isinstance(model_io_llm_usage, dict)
        and model_io_llm_usage
        and isinstance(api_response, dict)
        and not api_response.get("llm_usage")
    ):
        api_response["llm_usage"] = model_io_llm_usage

    print(
        f"[DEBUG][chat_router] Graph result: "
        f"intent={api_response.get('intent')}, "
        f"reply={repr(str(api_response.get('reply',''))[:200])}"
    )
    logger.debug(
        "[GRAPH] result model_io.api_response=%s",
        repr(str(api_response)[:300])
    )

    # Token credit burn retired — conversation metering handles commercial billing.

    return json.dumps(api_response)


async def chat_router_stream(
    session_id: str,
    state: State,
    user_message: str,
    tenant_id: str = "default",
    channel: str = "website",
    want_voice: bool = False,
    user_metadata: Dict[str, Any] | None = None,
    request_t0: float | None = None,
):
    """Async generator that streams LLM tokens directly to the client via SSE.
    If want_voice is True, it buffers sentences and spawns background TTS tasks,
    interleaving the resulting audio chunks into the SSE stream.
    """
    import json
    import asyncio
    import re
    import time as _mtime
    _t_stream_start = _mtime.time()
    # Use the request-level t0 if provided so all timings share one clock
    _t_ref = request_t0 if request_t0 is not None else _t_stream_start
    logger.info("[STREAM_T0] chat_router_stream entered session=%s abs=%.3fs", session_id, _t_stream_start - _t_ref)
    
    from services.conversation_meter import check_subscription_allows_chat
    db_state, sub_status = await asyncio.gather(
        asyncio.to_thread(get_session_state, session_id, tenant_id=tenant_id),
        check_subscription_allows_chat(tenant_id),
    )

    for k in _STALE_KEYS:
        db_state.pop(k, None)

    preloaded_config = state.get("bot_config")
    cal_conn = state.get("calendar_connected", False)
    state.update(db_state)
    if isinstance(preloaded_config, dict) and preloaded_config:
        state["bot_config"] = preloaded_config
    state["tenant_id"] = tenant_id
    state["calendar_connected"] = cal_conn
    state["channel"] = channel

    if "session" not in state or not isinstance(state.get("session"), dict):
        state["session"] = {}
    state["session"]["session_id"] = session_id

    if not sub_status.get("allowed"):
        yield f"data: {json.dumps({'final': {'intent': 'normal_chat', 'reply': 'Active subscription required. Please visit billing to activate your plan.'}})}\n\n"
        return

    if "input" not in state or not isinstance(state["input"], dict):
        state["input"] = {}
    state["input"]["raw_message"] = user_message

    if _should_clear_meeting_context(state, user_message):
        _clear_meeting_state(state)

    from nodes import _is_action_message
    if _is_action_message(user_message, state):
        state["stream_mode"] = "json"
    else:
        state["stream_mode"] = "plain"

    # 1. Handle quick confirmations synchronously
    if state.get("awaiting_confirmation") and not (state.get("intent", {}).get("email_stage") == "ask_email" and not state.get("recipient")):
        result = await handle_confirmation(state)
        await asyncio.to_thread(save_session_state, session_id, state, tenant_id=tenant_id)

        # If voice is requested, generate TTS for the quick reply too
        audio_payload = None
        if want_voice and result.get("reply"):
            try:
                from tools.tts_tool import text_to_speech
                import base64
                audio_bytes = await text_to_speech(result["reply"])
                if audio_bytes:
                    audio_payload = base64.b64encode(audio_bytes).decode("ascii")
            except Exception as e:
                logger.error(f"[VOICE] Error generating TTS for confirmation: {e}")
                
        if audio_payload:
            result["audio_base64"] = audio_payload
            result["audio_mime_type"] = "audio/mpeg"
            result["audio_text"] = result["reply"]

        yield f"data: {json.dumps({'final': result})}\n\n"
        return

    # 1b. Email / letter collection — same as non-stream chat_router
    from nodes.pregraph_email import handle_pregraph_email_turn
    email_turn = await handle_pregraph_email_turn(
        state, user_message, session_id, tenant_id=tenant_id
    )
    if email_turn is not None:
        audio_payload = None
        if want_voice and email_turn.get("reply"):
            try:
                from tools.tts_tool import text_to_speech
                import base64
                audio_bytes = await text_to_speech(email_turn["reply"])
                if audio_bytes:
                    audio_payload = base64.b64encode(audio_bytes).decode("ascii")
            except Exception as e:
                logger.error(f"[VOICE] Error generating TTS for email turn: {e}")
        if audio_payload:
            email_turn["audio_base64"] = audio_payload
            email_turn["audio_mime_type"] = "audio/mpeg"
            email_turn["audio_text"] = email_turn["reply"]
        yield f"data: {json.dumps({'final': email_turn})}\n\n"
        return

    # 2. Main Stream Processing with an asyncio.Queue
    queue = asyncio.Queue()
    active_tts_tasks = set()

    async def _run_tts_and_push(text: str, q: asyncio.Queue):
        try:
            from tools.tts_tool import text_to_speech
            import base64
            audio_bytes = await text_to_speech(text)
            if audio_bytes:
                b64 = base64.b64encode(audio_bytes).decode("ascii")
                await q.put({
                    "audio_base64": b64,
                    "audio_mime_type": "audio/mpeg",
                    "audio_text": text
                })
        except Exception as e:
            logger.error(f"[VOICE] TTS streaming failed: {e}")

    async def _process_llm_stream():
        try:
            sentence_buffer = ""
            has_streamed_tokens = False
            final_state = None

            async for mode, chunk in graph.astream(state, stream_mode=["custom", "values"]):
                if not hasattr(_process_llm_stream, '_graph_logged'):
                    _process_llm_stream._graph_logged = True
                    logger.info("[STREAM_T1] First graph event received abs=%.3fs", _mtime.time() - _t_ref)

                if mode == "custom" and isinstance(chunk, dict):
                    status_msg = chunk.get("status")
                    if status_msg:
                        await queue.put({"status": status_msg})
                    tok = chunk.get("token")
                    if tok:
                        has_streamed_tokens = True
                        await queue.put({"token": tok})
                        if want_voice:
                            sentence_buffer += tok
                            if tok.isspace() and len(sentence_buffer.strip()) > 0 and sentence_buffer.strip()[-1] in '.!?':
                                sentence_text = sentence_buffer.strip()
                                if sentence_text:
                                    task = asyncio.create_task(_run_tts_and_push(sentence_text, queue))
                                    active_tts_tasks.add(task)
                                    task.add_done_callback(active_tts_tasks.discard)
                                sentence_buffer = ""
                elif mode == "values":
                    final_state = chunk

            if final_state:
                api_resp = final_state.get("model_io", {}).get("api_response", {})
                
                from session_store import _save_message_sync

                final_reply = _as_plain_text(api_resp.get("reply", ""))
                if user_message or final_reply:
                    async def save_and_summarize():
                        if user_message:
                            await asyncio.to_thread(
                                _save_message_sync,
                                session_id,
                                "user",
                                user_message,
                                None,
                                tenant_id,
                                user_metadata,
                            )

                        should_save_assistant = bool(final_reply) and not _is_transient_failure_reply(final_reply)
                        if should_save_assistant:
                            await asyncio.to_thread(
                                _save_message_sync,
                                session_id,
                                "assistant",
                                final_reply,
                                None,
                                tenant_id,
                                None,
                            )
                        elif final_reply:
                            logger.warning(
                                "Skipping transient assistant fallback persistence session=%s",
                                session_id,
                            )

                        from memory.summary import trigger_summarization_task
                        from services.lead_service import run_lead_classifier
                        if user_message and should_save_assistant:
                            try:
                                await asyncio.sleep(2)
                                await trigger_summarization_task(session_id, tenant_id)
                                await run_lead_classifier(session_id, tenant_id)
                            except Exception as e:
                                logger.error("Summarization or classification error: %s", e)
                    
                    asyncio.create_task(save_and_summarize())

                if want_voice and final_reply and not has_streamed_tokens:
                    task = asyncio.create_task(_run_tts_and_push(final_reply, queue))
                    active_tts_tasks.add(task)
                    task.add_done_callback(active_tts_tasks.discard)

                if final_reply and not has_streamed_tokens:
                    for char in final_reply:
                        await queue.put({"token": char})
                    has_streamed_tokens = True

                asyncio.create_task(
                    asyncio.to_thread(save_session_state, session_id, final_state, tenant_id=tenant_id)
                )

                await queue.put({"final": api_resp})

                # Token credit burn retired — subscription conversation metering.

            if want_voice and sentence_buffer.strip():
                # Process any remaining text in the buffer
                sentence_text = sentence_buffer.strip()
                if sentence_text:
                    task = asyncio.create_task(_run_tts_and_push(sentence_text, queue))
                    active_tts_tasks.add(task)
                    task.add_done_callback(active_tts_tasks.discard)

        except Exception as e:
            logger.error(f"Stream error: {e}", exc_info=True)
            await queue.put({"error": "Stream interrupted"})
            
        finally:
            # Wait for all TTS tasks to finish before sending the EOF signal
            if active_tts_tasks:
                await asyncio.gather(*active_tts_tasks, return_exceptions=True)
            await queue.put(None)

    # Start the LLM processing in the background
    asyncio.create_task(_process_llm_stream())

    # Main generator loops until the EOF signal (None)
    _first_queue_item = True
    _first_token_item = True
    while True:
        item = await queue.get()
        if _first_queue_item and item is not None:
            logger.info("[STREAM_T2] First item dequeued abs=%.3fs", _mtime.time() - _t_ref)
            _first_queue_item = False
        if (
            _first_token_item
            and isinstance(item, dict)
            and (item.get("token") or item.get("final"))
        ):
            _first_token_item = False
            logger.info("[SLO] total_ttft_ms=%d", int((_mtime.time() - _t_ref) * 1000))
        if item is None:
            logger.info("[STREAM_T3] Stream generator finished abs=%.3fs", _mtime.time() - _t_ref)
            break
        yield f"data: {json.dumps(item)}\n\n"


if __name__ == "__main__":
    initial_state: State = {
        "session": {
            "session_id": "demo-session-1",
        },
        "input": {
            "raw_message": (
                "I want to schedule a meeting "
                "tomorrow at 3pm."
            ),
        },
    }

    import asyncio
    api_response = asyncio.run(chat_router(
        "demo-session-1",
        initial_state,
        "I want to schedule a meeting tomorrow "
        "at 3pm.",
        channel="website"
    ))
    logger.info("API Response: %s", api_response)
