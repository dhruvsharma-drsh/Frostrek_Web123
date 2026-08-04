"""Language switching state machine — 3-case flow:

Case 1  New session (no prior bot turn):
        Detect non-default language → auto-switch, no confirmation.

Case 2  Mid-conversation detection:
        Non-default language detected → offer bilingual confirmation.
        User says yes  → switch + persist.
        User says no   → lock (add to rejected_languages[]).
        Future messages in that same language → no re-offer.

Case 3  Explicit switch request:
        "I want to talk in Chinese" → immediate switch, no confirmation.
"""

from __future__ import annotations

import asyncio
from typing import Optional, cast

from logger_config import logger
from nodes.language import (
    detect_language_features_fast,
    extract_lang_confirmation,
    is_non_linguistic_payload,
    _canonical_lang,
)
from state import State

_EMAIL_ASK_MARKERS = (
    "email address",
    "your email",
    "e-mail",
    "email so i",
    "share your email",
    "provide your email",
    "what's your email",
    "what is your email",
    "send the invite",
    "calendar invite",
)

# ─── Bilingual offer templates ────────────────────────────────────────────────
# Key  = confirmed (current) language
# {detected} = the new language we detected
# {current}  = the bot's current confirmed language
_OFFER_TEMPLATES: dict[str, str] = {
    "English":    "I noticed you wrote in {detected}. Would you like me to continue in {detected}, or keep responding in {current}?",
    "Hindi":      "मैंने देखा कि आपने {detected} में लिखा है। क्या आप चाहते हैं कि मैं {detected} में जारी रखूँ, या {current} में ही बात करें?",
    "Spanish":    "Noté que escribiste en {detected}. ¿Quieres que continúe en {detected} o seguimos en {current}?",
    "French":     "J'ai remarqué que vous avez écrit en {detected}. Voulez-vous que je continue en {detected} ou que je reste en {current}?",
    "German":     "Ich habe bemerkt, dass Sie auf {detected} geschrieben haben. Möchten Sie, dass ich auf {detected} weitermache, oder bleiben wir bei {current}?",
    "Portuguese": "Notei que você escreveu em {detected}. Quer que eu continue em {detected} ou que eu permaneça em {current}?",
    "Italian":    "Ho notato che hai scritto in {detected}. Vuoi che continui in {detected} o rimango in {current}?",
    "Arabic":     "لاحظت أنك كتبت بالـ{detected}. هل تريدني أن أكمل بالـ{detected} أم أن نبقى بالـ{current}؟",
    "Russian":    "Я заметил, что вы написали на {detected}. Хотите, чтобы я продолжал на {detected} или остался на {current}?",
    "Chinese":    "我注意到您用{detected}写作。您希望我继续用{detected}，还是继续用{current}？",
    "Japanese":   "{detected}でお書きになっているのに気づきました。{detected}で続けますか、それとも{current}のままにしますか？",
    "Korean":     "{detected}(으)로 작성하셨네요. {detected}(으)로 계속할까요, 아니면 {current}(으)로 유지할까요?",
}


def _last_assistant_text(recent_turns: list) -> str:
    for turn in reversed(recent_turns or []):
        if (turn.get("role") or "").lower() in ("assistant", "ai", "bot"):
            content = turn.get("content") or ""
            try:
                import json
                cleaned = content.strip()
                if cleaned.startswith("```"):
                    cleaned = cleaned.strip("`")
                    if cleaned.startswith("json"):
                        cleaned = cleaned[4:]
                parsed = json.loads(cleaned.strip())
                if isinstance(parsed, dict) and parsed.get("reply"):
                    return str(parsed["reply"])
            except Exception:
                pass
            return str(content)
    return ""


def _bot_asked_for_contact(recent_turns: list) -> bool:
    last = _last_assistant_text(recent_turns).lower()
    return any(m in last for m in _EMAIL_ASK_MARKERS)


def _is_mid_structured_flow(state: State) -> bool:
    if state.get("awaiting_confirmation"):
        return True
    intent = state.get("intent") or {}
    if intent.get("email_stage"):
        return True
    if intent.get("pending_action"):
        return True
    letter = state.get("letter_collection") or {}
    if isinstance(letter, dict) and letter.get("active"):
        return True
    return False


def _is_new_session(recent_turns: list) -> bool:
    """True when no USER turn has happened yet (bot greeting may exist, but user hasn't spoken)."""
    for turn in recent_turns or []:
        if (turn.get("role") or "").lower() in ("user", "human"):
            return False
    return True


def _make_offer_message(detected: str, current: str) -> str:
    """Build a bilingual offer message in the current confirmed language."""
    template = _OFFER_TEMPLATES.get(current, _OFFER_TEMPLATES["English"])
    return template.format(detected=detected, current=current)


async def _persist_language(session_id: str, language: str, tenant_id: str) -> None:
    """Persist preferred language to the user profile DB record."""
    from session_store import update_user_profile as db_update_profile
    await asyncio.to_thread(
        db_update_profile,
        session_id,
        {"preferred_language": language},
        tenant_id=tenant_id,
    )


async def _refine_language_bg(
    message: str,
    recent_turns: list,
    tenant_id: str,
    session_id: str,
    preloaded_cfg: dict | None,
    confirmed_lang: str,
) -> None:
    """Post-reply LLM refinement for uncertain heuristic results (never on critical path)."""
    try:
        from nodes.language import detect_language_features
        features = await detect_language_features(message, recent_turns, tenant_id, preloaded_cfg)
        logger.info("Language BG refinement: %s", features)
        target = features.get("target_switch_language")
        if features.get("explicit_switch_request") and target and target != confirmed_lang:
            await _persist_language(session_id, target, tenant_id)
    except Exception as e:
        logger.debug("Language BG refinement failed: %s", e)


async def apply_language_state_machine(
    state: State,
    message: str,
    recent_turns: list,
    profile: dict | None,
    tenant_id: str,
    session_id: str,
    preloaded_cfg: dict | None,
) -> Optional[State]:
    """Apply the 3-case language detection/switching logic.

    Returns a State early if a language offer reply should be sent now.
    Returns None to let normal intent processing continue.
    Sets state["active_language"] and state["strict_mode_constraint"] as side-effects.
    """
    intent_block = cast(dict, state.get("intent") or {})
    model_io = cast(dict, state.get("model_io") or {})
    scratch = cast(dict, state.get("scratch") or {})
    profile = profile or {}

    default_lang: str = (preloaded_cfg.get("language", "English") if preloaded_cfg else "English") or "English"
    strict_mode: bool = bool(preloaded_cfg.get("strict_language_mode", False) if preloaded_cfg else False)

    # Restore confirmed language from scratch → profile → default
    confirmed_lang: str = scratch.get("confirmed_language") or profile.get("preferred_language") or default_lang
    scratch["confirmed_language"] = confirmed_lang

    active_language = confirmed_lang
    strict_mode_constraint: str | None = None

    # ── Guards: never interrupt structured flows with a language offer ─────────
    skip_language_offer = (
        is_non_linguistic_payload(message)
        or _is_mid_structured_flow(state)
        or _bot_asked_for_contact(recent_turns)
    )

    # ── Fast heuristic detection (<1 ms) ──────────────────────────────────────
    features = detect_language_features_fast(message)

    if skip_language_offer:
        features = {
            **features,
            "is_short_or_filler": True,
            "explicit_switch_request": False,
            "target_switch_language": None,
            "uncertain": False,
        }
        scratch["offered_language"] = None
        scratch["consecutive_lang"] = None
        scratch["consecutive_count"] = 0
        logger.info("language_offer_skipped payload_or_flow session=%s", session_id)

    logger.info("Language features (fast): %s | confirmed=%s | new_session=%s",
                features, confirmed_lang, _is_new_session(recent_turns))

    # Schedule BG LLM refinement for uncertain Latin-script cases
    if features.pop("uncertain", False) and not skip_language_offer:
        try:
            asyncio.get_running_loop().create_task(
                _refine_language_bg(message, recent_turns, tenant_id, session_id, preloaded_cfg, confirmed_lang)
            )
        except Exception:
            pass

    # ═══════════════════════════════════════════════════════════════════════════
    # STRICT MODE — hard-lock to default_lang, inject constraint into prompt
    # ═══════════════════════════════════════════════════════════════════════════
    if strict_mode:
        active_language = default_lang
        scratch["confirmed_language"] = default_lang
        detected = features.get("dominant_language", "")
        if detected and detected != default_lang and not features.get("is_short_or_filler"):
            strict_mode_constraint = (
                f"CRITICAL: The user wrote in {detected}. However, strict mode is enabled. "
                f"You MUST reply strictly in {default_lang} and politely explain in {default_lang} "
                f"that you cannot switch languages and must continue in {default_lang}."
            )
        elif features.get("explicit_switch_request"):
            strict_mode_constraint = (
                f"CRITICAL: The user requested to switch language. However, strict mode is enabled. "
                f"You MUST reply strictly in {default_lang} and politely explain in {default_lang} "
                f"that you cannot switch languages and must continue in {default_lang}."
            )
        state["scratch"] = scratch
        state["active_language"] = active_language
        state["strict_mode_constraint"] = strict_mode_constraint
        return None

    # ═══════════════════════════════════════════════════════════════════════════
    # CASE 3 — Explicit switch request (e.g. "I want to talk with Chinese")
    #           Immediate switch, no confirmation needed.
    # ═══════════════════════════════════════════════════════════════════════════
    if features.get("explicit_switch_request") and features.get("target_switch_language"):
        target_lang = features["target_switch_language"]
        scratch["confirmed_language"] = target_lang
        scratch["offered_language"] = None
        scratch["consecutive_lang"] = None
        scratch["consecutive_count"] = 0
        # Remove from rejected_languages if it was previously rejected
        rejected: list = scratch.get("rejected_languages", [])
        if target_lang in rejected:
            rejected.remove(target_lang)
        scratch["rejected_languages"] = rejected

        await _persist_language(session_id, target_lang, tenant_id)
        active_language = target_lang
        confirmed_lang = target_lang
        logger.info("language_explicit_switch lang=%s session=%s", target_lang, session_id)

        state["scratch"] = scratch
        state["active_language"] = active_language
        state["strict_mode_constraint"] = None
        return None  # Let normal intent processing reply in the new language

    # ═══════════════════════════════════════════════════════════════════════════
    # CASE 1 — New session, non-default language detected
    #           Auto-switch without asking for confirmation.
    # ═══════════════════════════════════════════════════════════════════════════
    detected_lang = features.get("dominant_language", "English")
    is_filler = features.get("is_short_or_filler", False)

    if (
        not skip_language_offer
        and _is_new_session(recent_turns)
        and detected_lang != confirmed_lang
        and not is_filler
    ):
        scratch["confirmed_language"] = detected_lang
        scratch["offered_language"] = None
        scratch["consecutive_lang"] = None
        scratch["consecutive_count"] = 0
        scratch["rejected_languages"] = []

        await _persist_language(session_id, detected_lang, tenant_id)
        active_language = detected_lang
        confirmed_lang = detected_lang
        logger.info("language_new_session_auto_switch lang=%s session=%s", detected_lang, session_id)

        state["scratch"] = scratch
        state["active_language"] = active_language
        state["strict_mode_constraint"] = None
        return None  # Let LLM reply naturally in detected_lang

    # ═══════════════════════════════════════════════════════════════════════════
    # CASE 2 — Mid-conversation detection
    # ═══════════════════════════════════════════════════════════════════════════
    offered_lang: str | None = scratch.get("offered_language")
    rejected_languages: list = scratch.get("rejected_languages", [])

    if offered_lang:
        # ── We previously offered a switch; process the user's response ────────
        confirmation = extract_lang_confirmation(message, offered_lang, confirmed_lang)
        logger.info("language_offer_response offered=%s confirmed=%s confirmation=%s",
                    offered_lang, confirmed_lang, confirmation)

        if confirmation == "yes":
            # User accepted → switch and persist
            scratch["confirmed_language"] = offered_lang
            scratch["offered_language"] = None
            scratch["consecutive_lang"] = None
            scratch["consecutive_count"] = 0
            if offered_lang in rejected_languages:
                rejected_languages.remove(offered_lang)
            scratch["rejected_languages"] = rejected_languages

            await _persist_language(session_id, offered_lang, tenant_id)
            active_language = offered_lang
            confirmed_lang = offered_lang
            logger.info("language_switch_confirmed lang=%s session=%s", offered_lang, session_id)

        elif confirmation == "no":
            # User declined → lock: add offered language to rejected_languages
            if offered_lang not in rejected_languages:
                rejected_languages.append(offered_lang)
            scratch["rejected_languages"] = rejected_languages
            scratch["offered_language"] = None
            scratch["consecutive_lang"] = None
            scratch["consecutive_count"] = 0
            active_language = confirmed_lang
            logger.info("language_switch_declined offered=%s locked session=%s", offered_lang, session_id)

        else:
            # Unclear → re-ask with the same offer
            offer_reply = _make_offer_message(offered_lang, confirmed_lang)
            intent_block["intent"] = "normal_chat"
            intent_block["reply"] = offer_reply
            api_resp = {
                "intent": "normal_chat",
                "reply": offer_reply,
                "llm_usage": {"tokens_used": 0, "model": "language_guard"},
            }
            model_io["api_response"] = api_resp
            state["intent"] = intent_block
            state["model_io"] = model_io
            state["scratch"] = scratch
            state["response"] = api_resp
            from session_store import save_session_state
            await asyncio.to_thread(save_session_state, session_id, state, tenant_id=tenant_id)
            return state

    elif (
        not skip_language_offer
        and detected_lang != confirmed_lang
        and not is_filler
        and detected_lang not in rejected_languages
    ):
        # ── New language detected mid-conversation → offer confirmation ─────────
        scratch["offered_language"] = detected_lang
        scratch["consecutive_lang"] = detected_lang
        scratch["consecutive_count"] = 1

        offer_reply = _make_offer_message(detected_lang, confirmed_lang)
        intent_block["intent"] = "normal_chat"
        intent_block["reply"] = offer_reply
        api_resp = {
            "intent": "normal_chat",
            "reply": offer_reply,
            "llm_usage": {"tokens_used": 0, "model": "language_guard"},
        }
        model_io["api_response"] = api_resp
        state["intent"] = intent_block
        state["model_io"] = model_io
        state["scratch"] = scratch
        state["response"] = api_resp
        logger.info("language_offer_sent detected=%s confirmed=%s session=%s",
                    detected_lang, confirmed_lang, session_id)

        from session_store import save_session_state
        await asyncio.to_thread(save_session_state, session_id, state, tenant_id=tenant_id)
        return state

    # ── No switch needed — continue in confirmed language ─────────────────────
    state["scratch"] = scratch
    state["active_language"] = active_language
    state["strict_mode_constraint"] = strict_mode_constraint
    return None
