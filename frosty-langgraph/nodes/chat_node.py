# This file is around 300 lines to keep proactive suggestion generation and profile collection logic cohesive.
from typing import cast

from state import State
from logger_config import logger
from langchain_core.messages import HumanMessage, SystemMessage

from core.helpers import _merge_llm_usage, _extract_llm_usage
from session_store import get_session_history
from memory.user_profile import (
    get_user_profile,
    should_ask_name,
    should_ask_email,
    should_ask_phone,
    get_contact_ask_state,
    record_contact_ask,
)
from services.bot_config import get_llm, get_bot_config


async def normal_chat_node(state: State) -> State:
    """
    MERGED FLOW: This node no longer makes its own LLM call.
    classify_intent_node now produces the full response (with RAG + system prompt).
    This node just formats the reply and handles post-processing.
    """
    profile = None
    
    classify_reply = state.get(
        "intent", {}
    ).get("reply", "")
    
    input_block = state.get("input") or {}
    session_block = state.get("session") or {}
    intent_block = cast(dict, state.get("intent") or {})

    session_id = cast(str, session_block.get("session_id") or "")
    user_message = cast(str, input_block.get("raw_message") or "").strip()
    tenant_id = cast(str, state.get("tenant_id") or "default")

    if "model_io" not in state or state["model_io"] is None:
        state["model_io"] = {}  # type: ignore[assignment]
    model_io = cast(dict, state["model_io"])

    # Use the classify reply directly — it already has RAG context
    reply_text = classify_reply if classify_reply else "How can I help you today?"
    intent_val = "normal_chat"

    prior_usage = model_io.get("llm_usage", {})
    normal_llm_usage = {
        "tokens_used": int(prior_usage.get("tokens_used", 0) or 0),
        "prompt_tokens": int(prior_usage.get("prompt_tokens", 0) or 0),
        "completion_tokens": int(prior_usage.get("completion_tokens", 0) or 0),
        "model": str(prior_usage.get("model", "") or ""),
    }

    logger.info(
        "normal_chat: using merged classify reply len=%d",
        len(reply_text)
    )
    print(f"[DEBUG][normal_chat] Using merged reply: {repr(reply_text[:200])}")

    # Proactive follow-up after 3+ exchanges
    # Naturally mention bot capabilities
    try:
        history_count = len(
            get_session_history(session_id, tenant_id=state.get("tenant_id", "default"))
            if session_id else []
        )
        
        current_stage = state.get(
            "intent", {}
        ).get("email_stage", "")
        
        is_in_flow = (
            state.get("awaiting_confirmation")
            or current_stage
            or state.get(
                "letter_collection", {}
            ).get("active")
        )
        
        reply_lower = reply_text.lower()
        
        is_already_actionable = any(w in reply_lower for w in [
            "schedule", "meeting", "calendar",
            "email", "send", "book", "slot",
            "available", "date", "time",
            "address", "confirm", "yes or no",
            "shall i", "would you like me to",
            "go ahead", "invite"
        ])
        
        if (
            not is_in_flow and
            not is_already_actionable and
            history_count > 0 and
            history_count % 4 == 0 and
            reply_text and
            len(reply_text) > 20
        ):
            try:
                followup_llm = await get_llm(
                    tenant_id=state.get("tenant_id", "default")
                )
                
                _cfg = await get_bot_config(state.get("tenant_id", "default"))

                # Build capabilities from tenant's actual bot config
                _capabilities = []
                
                if _cfg.get("calendar_enabled") or _cfg.get("meeting_enabled"):
                    _capabilities.append("scheduling a meeting")
                
                if _cfg.get("smtp_host") or _cfg.get("email_enabled"):
                    _capabilities.append("sending detailed information via email")
                
                _business_type = _cfg.get("business_type", "").lower()
                _services = _cfg.get("services", "").strip()
                
                if _services:
                    _service_list = [s.strip() for s in _services.split(",") if s.strip()]
                    if _service_list:
                        _capabilities.extend(_service_list[:2])
                elif _business_type:
                    _capabilities.append(f"helping with {_business_type} related queries")
                else:
                    _capabilities.append("answering any questions you have")

                if not _capabilities:
                    _capabilities = ["answering your questions"]

                # Deterministic rotation (not random) so follow-ups feel stable
                _capability = _capabilities[history_count % len(_capabilities)]
                capability = _capability
                
                followup_messages = [
                    SystemMessage(content=(
                        "You are Frosty, AI assistant "
                        "of Frostrek LLP. Add ONE short "
                        "natural follow-up sentence "
                        "(max 15 words) to the end of "
                        "a conversation. Mention that "
                        f"you can help with: {capability}. "
                        "Be warm and professional. "
                        "Do NOT repeat what was just said. "
                        "Output ONLY JSON format exactly like: "
                        '{"json_response": "your sentence here"}'
                    )),
                    HumanMessage(content=(
                        f"Current bot reply: {reply_text}"
                    ))
                ]
                
                followup_response = await followup_llm.ainvoke(
                    followup_messages
                )
                normal_llm_usage = _merge_llm_usage(
                    normal_llm_usage,
                    _extract_llm_usage(followup_response)
                )
                followup_text_raw = getattr(
                    followup_response, "content", ""
                ) or ""
                try:
                    import json
                    cleaned_raw = followup_text_raw.strip()
                    if cleaned_raw.startswith("```json"):
                        cleaned_raw = cleaned_raw[7:]
                    if cleaned_raw.startswith("```"):
                        cleaned_raw = cleaned_raw[3:]
                    if cleaned_raw.endswith("```"):
                        cleaned_raw = cleaned_raw[:-3]
                    parsed_json = json.loads(cleaned_raw.strip())
                    followup_text = parsed_json.get("json_response", "")
                except Exception:
                    followup_text = followup_text_raw
                followup_text = followup_text.strip()
                
                if followup_text and \
                        len(followup_text) > 5:
                    reply_text = (
                        reply_text.rstrip(".!") +
                        ". " + followup_text
                    )
            
            except Exception as e:
                logger.warning(
                    "proactive_followup_failed: %s", e
                )
    
    except Exception as e:
        logger.warning(
            "proactive_followup_failed: %s",
            e
        )

    try:
        _cfg = await get_bot_config(tenant_id)
        _subs = {
            "bot_name":      _cfg.get("bot_name", "Frosty"),
            "company_name":  _cfg.get("company_name", "our company"),
            "company_short": _cfg.get("company_short", ""),
            "tone":          _cfg.get("tone", "Professional"),
            "business_type": _cfg.get("business_type", ""),
            "contact_email": _cfg.get("contact_email", ""),
            "working_hours": _cfg.get("working_hours", ""),
        }
        for key, val in _subs.items():
            reply_text = reply_text.replace("{" + key + "}", val or "")
    except Exception:
        pass

    api_response = {
        "intent": intent_val,
        "reply": reply_text,
        "llm_usage": normal_llm_usage,
    }

    if session_id:
        _tenant_id = state.get("tenant_id", "default")
        updated_history = get_session_history(session_id, tenant_id=_tenant_id)

        msg_count = len(updated_history)
        profile = get_user_profile(session_id, tenant_id=_tenant_id)

        is_in_flow = (
            state.get("awaiting_confirmation")
            or state.get(
                "intent", {}
            ).get("email_stage")
            or state.get(
                "letter_collection", {}
            ).get("active")
        )

        if not is_in_flow:
            # Intent-gated soft asks: at most one contact field per reply,
            # driven by lead temperature instead of fixed turn numbers.
            import asyncio as _asyncio

            lead_category = "cold"
            lead_phone = None
            try:
                from services.lead_service import get_lead_snapshot
                _lead = await _asyncio.to_thread(
                    get_lead_snapshot, _tenant_id, session_id
                )
                lead_category = _lead.get("category", "cold")
                lead_phone = _lead.get("phone")
            except Exception as e:
                logger.warning("lead_snapshot_failed: %s", e)

            current_intent = str(
                intent_block.get("intent") or "normal_chat"
            )
            ask_state = get_contact_ask_state(
                session_id, tenant_id=_tenant_id
            )
            known_phone = (
                lead_phone
                or intent_block.get("whatsapp_phone")
                or ""
            )

            _gate_kwargs = dict(
                tenant_id=_tenant_id,
                lead_category=lead_category,
                intent=current_intent,
                ask_state=ask_state,
            )

            if should_ask_name(session_id, msg_count, **_gate_kwargs):
                reply_text += (
                    " And what should I call you, by the way?"
                )
                record_contact_ask(
                    session_id, "name", msg_count, tenant_id=_tenant_id
                )
                logger.info(
                    "asking_name session=%s turn=%d lead=%s",
                    session_id, msg_count, lead_category
                )
            elif should_ask_email(session_id, msg_count, **_gate_kwargs):
                reply_text += (
                    " If it helps, I can send a quick summary "
                    "over email — what's the best address for you?"
                )
                record_contact_ask(
                    session_id, "email", msg_count, tenant_id=_tenant_id
                )
                logger.info(
                    "asking_email session=%s turn=%d lead=%s",
                    session_id, msg_count, lead_category
                )
            elif should_ask_phone(
                session_id, msg_count,
                known_phone=str(known_phone or ""),
                **_gate_kwargs,
            ):
                reply_text += (
                    " And if you'd like, share a number our team "
                    "can reach you on — whatever works best."
                )
                record_contact_ask(
                    session_id, "phone", msg_count, tenant_id=_tenant_id
                )
                logger.info(
                    "asking_phone session=%s turn=%d lead=%s",
                    session_id, msg_count, lead_category
                )

        if profile.get("email"):
            try:
                from session_store import get_connection, release_connection
                conn = get_connection()
                cur = conn.cursor()
                cur.execute(
                    """
                    UPDATE conversation_memory
                    SET user_email = %s
                    WHERE session_id = %s
                    AND user_email IS NULL
                    """,
                    (
                        profile["email"],
                        session_id
                    )
                )
                conn.commit()
                cur.close()
                release_connection(conn)
            except Exception as e:
                logger.warning(
                    "email_tag_failed: %s",
                    e
                )

    api_response["reply"] = reply_text
    print(f"[DEBUG][normal_chat] Final response: intent={api_response['intent']}, reply={repr(reply_text[:200])}")
    model_io["llm_usage"] = normal_llm_usage
    model_io["api_response"] = api_response
    state["response"] = api_response

    return state
