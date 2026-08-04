# This file exceeds 300 lines because splitting the email capture flow, spelling correction, and LLM drafting logic breaks logical cohesion.
import json
import re
from typing import cast

from state import State
from logger_config import logger
from langchain_core.messages import HumanMessage, AIMessage, SystemMessage

from services.bot_config import get_llm
from session_store import get_session_history
from services.slack_notifier import notify_email_sent
from nodes.confirmation_node import detect_confirmation

EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")

LETTER_MAP = {
    "alpha": "a", "ay": "a",
    "bravo": "b", "bee": "b",
    "charlie": "c", "sea": "c", "see": "c",
    "delta": "d", "dee": "d",
    "echo": "e", "ee": "e",
    "foxtrot": "f", "ef": "f",
    "golf": "g", "gee": "g",
    "hotel": "h", "aitch": "h",
    "india": "i", "eye": "i",
    "juliet": "j", "jay": "j",
    "kilo": "k", "kay": "k",
    "lima": "l", "el": "l",
    "mike": "m", "em": "m",
    "november": "n", "en": "n",
    "oscar": "o", "oh": "o",
    "papa": "p", "pee": "p",
    "quebec": "q", "cue": "q",
    "romeo": "r", "ar": "r",
    "sierra": "s", "es": "s",
    "tango": "t", "tee": "t",
    "uniform": "u", "you": "u",
    "victor": "v", "vee": "v",
    "whiskey": "w", "double you": "w",
    "x-ray": "x", "ex": "x",
    "yankee": "y", "why": "y",
    "zulu": "z", "zee": "z", "zed": "z",
    "zero": "0", "one": "1", "two": "2",
    "three": "3", "four": "4", "five": "5",
    "six": "6", "seven": "7", "eight": "8",
    "nine": "9",
    "at": "@", "at sign": "@",
    "at the rate": "@",
    "underscore": "_",
    "dash": "-", "hyphen": "-",
    "dot": ".", "period": ".",
    "plus": "+",
}


def normalize_email(text: str) -> str:
    """Convert spoken email words to symbols."""
    text = text.lower()
    text = text.replace(" at ", "@")
    text = text.replace(" dot ", ".")
    text = text.replace(" underscore ", "_")
    text = text.replace(" dash ", "-")
    text = text.replace(" hyphen ", "-")
    return text.strip()


def spell_email(email: str) -> str:
    """Spell email local part letter-by-letter for voice confirmation."""
    if "@" not in email:
        return " ".join(ch.upper() for ch in email)
    local, domain = email.split("@", 1)
    parts = domain.split(".", 1)
    domain_name = parts[0] if parts else domain
    tld = parts[1] if len(parts) > 1 else ""
    spelled_local = " ".join(ch.upper() if ch.isalpha() else ch for ch in local)
    result = f"{spelled_local} at {domain_name}"
    if tld:
        result += f" dot {tld}"
    return result


def format_email_for_speech(email: str) -> str:
    """
    Format confirmed email for TTS — reads the full address as one clean string.
    Used as confirmation after extraction or letter-by-letter mode.
    """
    if not email:
        return ""

    email = email.lower().strip()

    if "@" not in email:
        return (
            f"I have your email as {email}. "
            "Is that correct? Say yes to confirm or no to try again."
        )

    return (
        f"Got it! Your email is {email}. "
        f"Is that correct? Say yes to confirm or no to try again."
    )


def extract_email_from_text(text: str) -> str | None:
    text = normalize_email(text)
    
    # Step 1 — Try direct regex on original text
    direct = re.findall(
        r'[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}',
        text
    )
    if direct:
        return min(direct, key=len).lower()
    
    # Step 2 — Clean spoken patterns
    spoken = text.lower()
    spoken = re.sub(r'\bat the rate\b', '@', spoken)
    spoken = re.sub(r'\bat rate\b', '@', spoken)
    spoken = spoken.replace("i.e.", "")
    spoken = spoken.replace("i.e", "")
    spoken = spoken.replace("that is", "")
    spoken = spoken.replace("which is", "")
    spoken = spoken.replace("e.g.", "")
    
    spoken = re.sub(r'\s+dot\s+', '.', spoken)
    spoken = spoken.replace("dot com", ".com")
    spoken = spoken.replace("dot in", ".in")
    spoken = spoken.replace("dot net", ".net")
    spoken = spoken.replace("dot org", ".org")
    spoken = spoken.replace("dot co", ".co")
    
    # Step 3 — Split and find token containing @
    tokens = spoken.split()
    for token in tokens:
        token = token.strip(".,;:()")
        if "@" in token:
            email_match = re.match(
                r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$',
                token
            )
            if email_match:
                return token.lower()
    
    # Step 4 — Handle "ayush @ gmail . com" with spaces around @
    for i, token in enumerate(tokens):
        if token == "@" and 0 < i < len(tokens)-1:
            candidate = (
                tokens[i-1].strip(".,;:()") +
                "@" +
                tokens[i+1].strip(".,;:()")
            )
            if re.match(
                r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$',
                candidate
            ):
                return candidate.lower()
    
    return None


async def extract_email_with_llm(
    text: str,
    tenant_id: str = "default",
) -> str | None:
    """
    Use LLM to extract email from spoken text.
    Handles accents, variations, and natural speech patterns.
    """
    if not text or not text.strip():
        return None
    
    try:
        llm = await get_llm(tenant_id=tenant_id)
        
        messages = [
            SystemMessage(content=(
                "You are an expert at extracting email addresses from voice transcriptions.\n\n"
                "The user SPOKE their email address aloud. The text you receive is a speech-to-text "
                "transcript that has been partially pre-processed, but may still contain spoken "
                "patterns or leftover preamble phrases.\n\n"
                "PREAMBLE HANDLING — CRITICAL:\n"
                "  Ignore everything before the actual email. Preambles to skip include:\n"
                "  - Courtesy: 'yes', 'yes ma'am', 'sure', 'of course', 'okay'\n"
                "  - Labels:   'my email is', 'mail ID is', 'email address is', 'it is', 'here it is'\n"
                "  - The email STARTS at the first word that could be a username (letters/numbers),\n"
                "    NOT at words like: yes, no, my, the, it, is, mail, email, here, sure, okay.\n\n"
                "SPOKEN PATTERNS (may still be present after pre-processing):\n"
                "  - 'at the rate', 'at rate', or 'at' between words  →  @\n"
                "  - 'dot com / dot in / dot io / dot net / dot org'   →  .com / .in etc.\n"
                "  - 'dot' between words                               →  .\n"
                "  - 'underscore' or 'under score'                     →  _\n"
                "  - 'dash' or 'hyphen'                                →  -\n"
                "  - Number words: 'thirty five' = 35, 'twenty' = 20, 'nine' = 9, etc.\n"
                "  - 'ex' or 'x-ray'                                   →  x\n"
                "  - 'zee' or 'zed'                                    →  z\n"
                "  - 'double x'                                        →  xx\n"
                "  - 'at sign' or 'period'                             →  @ or .\n\n"
                "RULES:\n"
                "  1. Output the email in LOWERCASE with NO SPACES — e.g. john@gmail.com\n"
                "  2. The format must be: localpart@domain.tld\n"
                "  3. If you can construct a valid email, return your BEST GUESS — the user will confirm.\n"
                "  4. Do NOT add any explanation, prefix, or suffix.\n"
                "  5. Common domains: gmail.com, yahoo.com, outlook.com, hotmail.com, icloud.com\n\n"
                "OUTPUT FORMAT — respond ONLY with this JSON, nothing else:\n"
                '{"email": "extracted@email.com"}\n'
                "or if no email can be found:\n"
                '{"email": null}'
            )),
            HumanMessage(content=(
                f"Voice transcription (preamble already stripped where possible):\n{text}\n\n"
                "Extract ONLY the email address. "
                "Ignore any remaining preamble words (yes, my email is, mail id is, it is, etc.) "
                "and find the first token that starts a valid email local-part. "
                "Apply spoken-pattern rules if needed. "
                "Return the result in lowercase with no spaces."
            ))
        ]

        response = await llm.ainvoke(messages)
        raw = getattr(response, "content", "") or ""
        raw = raw.strip()
        raw = raw.replace("```json", "").replace("```", "").strip()
        
        parsed = json.loads(raw)
        email = parsed.get("email")
        
        if not email:
            return None
        
        email = str(email).lower().strip()
        
        match = re.match(
            r'^[a-zA-Z0-9._%+\-]+@'
            r'[a-zA-Z0-9.\-]+'
            r'\.[a-zA-Z]{2,}$',
            email
        )
        if match:
            logger.info("llm_email_extraction_success email=%s", email)
            return email
        
        logger.warning("llm_email_invalid_format: %s", email)
        return None
    
    except Exception as e:
        logger.warning("llm_email_extraction_failed: %s", e)
        return None


def parse_spoken_letter(text: str) -> str | None:
    if not text:
        return None
    
    cleaned = text.lower().strip()
    cleaned = cleaned.replace(",", "").replace(".", "").replace("!", "").strip()
    
    if len(cleaned) == 1 and (cleaned.isalpha() or cleaned.isdigit()):
        return cleaned
    
    if cleaned in LETTER_MAP:
        return LETTER_MAP[cleaned]
    
    if cleaned.isdigit():
        return cleaned
    
    return None


def is_done_signal(text: str) -> bool:
    done_words = [
        "done", "finish", "finished",
        "complete", "completed", "end",
        "that's it", "thats it",
        "that is it", "submit",
        "okay done", "ok done",
    ]
    cleaned = text.lower().strip()
    return any(w in cleaned for w in done_words)


def is_correction_signal(text: str) -> bool:
    words = [
        "correction", "wrong", "mistake",
        "delete", "backspace", "clear",
        "start over", "restart", "redo",
        "again", "no that's wrong",
        "not right", "incorrect"
    ]
    cleaned = text.lower().strip()
    return any(w in cleaned for w in words)


def build_email_from_letters(letters: list) -> str:
    if not letters:
        return ""
    
    email = "".join(letters)
    
    if "@" not in email:
        return ""
    parts = email.split("@")
    if len(parts) != 2:
        return ""
    if "." not in parts[1]:
        return ""
    if not parts[0]:
        return ""
    
    match = re.match(
        r'^[a-zA-Z0-9._%+\-]+@'
        r'[a-zA-Z0-9.\-]+'
        r'\.[a-zA-Z]{2,}$',
        email
    )
    return email if match else ""


def extract_email_node(state: State) -> State:
    session = state.get("session") or {}
    input_block = state.get("input") or {}

    session_id = cast(str, session.get("session_id") or "")
    message = cast(str, input_block.get("normalized_text") or input_block.get("raw_message") or "")

    match = EMAIL_REGEX.search(message)
    extracted_email = match.group(0) if match else None

    if "intent" not in state or state["intent"] is None:
        state["intent"] = {}

    intent = cast(dict, state["intent"])
    if "email" not in intent or intent["email"] is None:
        intent["email"] = {}

    email_block = cast(dict, intent["email"])

    if "session" not in state or state["session"] is None:
        state["session"] = {}
    state["session"]["session_id"] = session_id

    if "scratch" not in state or state["scratch"] is None:
        state["scratch"] = {}
    state["scratch"]["last_message"] = message

    email_block["email_address"] = extracted_email
    state["scratch"]["extracted_email"] = extracted_email

    return state


async def email_flow_node(state: State) -> State:
    intent_block = state.get("intent") or {}
    input_block = state.get("input") or {}
    
    if "model_io" not in state or state["model_io"] is None:
        state["model_io"] = {}
    model_io = state["model_io"]

    if "scratch" not in state or not isinstance(state["scratch"], dict):
        state["scratch"] = {}

    session_id = state.get("session", {}).get("session_id", "")
    is_proposal = (
        intent_block.get("intent") == "send_proposal"
        or intent_block.get("pending_action") == "send_proposal"
        or "proposal" in str(state.get("original_email_request") or "").lower()
        or "quote" in str(state.get("original_email_request") or "").lower()
    )
    if is_proposal:
        state["intent"]["pending_action"] = "send_proposal"
        state["intent"]["intent"] = "send_proposal"
    
    email_stage = intent_block.get("email_stage")
    recipient = state.get("recipient") or intent_block.get("email_address")
    raw_message = input_block.get("raw_message", "")
    
    if not recipient:
        extracted = extract_email_from_text(raw_message)
        if extracted:
            recipient = extracted
        
    if "intent" not in state or not isinstance(state["intent"], dict):
        state["intent"] = {}
        
    new_email_in_utterance = bool(EMAIL_REGEX.search(raw_message or ""))
    if new_email_in_utterance:
        spoken = EMAIL_REGEX.search(raw_message).group(0)
        recipient = spoken
        intent_block["email_address"] = spoken
        state["recipient"] = spoken

    if recipient and email_stage in ("confirm_previous_email", "confirm_email") and not new_email_in_utterance:
        confirmation = detect_confirmation(raw_message)
        if confirmation == "no":
            recipient = None
            intent_block["email_address"] = None
            state["recipient"] = None
            state["intent"]["email_stage"] = "ask_email"
            intent_block["email_stage"] = "ask_email"
        elif confirmation == "yes":
            intent_block["email_stage"] = None
            state["intent"]["email_stage"] = None
        else:
            # Unclear — re-ask, never assume yes
            state["intent"]["email_stage"] = "confirm_previous_email"
            reply = (
                f"Should I use the email you provided previously: {recipient}? "
                f"Please say yes or no."
            )
            model_io["api_response"] = {
                "intent": "confirm_email",
                "reply": reply,
            }
            return state

    elif recipient and not new_email_in_utterance and email_stage not in ("confirm_previous_email", "confirm_email"):
        state["intent"]["email_stage"] = "confirm_previous_email"
        state["intent"]["pending_action"] = "send_proposal" if is_proposal else "send_email"
        reply = (
            f"Should I use the email you provided previously: {recipient}? "
            f"Say yes to use it or no to enter a new one."
        )
        model_io["api_response"] = {
            "intent": "confirm_email",
            "reply": reply
        }
        return state
        
    if not recipient:
        state["letter_collection"] = {
            "active": False,
            "letters": []
        }
        state["email_attempts"] = 0
        state["intent"]["email_stage"] = "ask_email"
        state["awaiting_confirmation"] = False
        if is_proposal:
            state["intent"]["pending_action"] = "send_proposal"

        classify_reply = state.get("intent", {}).get("reply", "")
        channel = state.get("channel", "website")

        if classify_reply and len(classify_reply) > 20:
            ask_reply = classify_reply
        elif channel == "voice":
            ask_reply = (
                "Please spell out your email address letter by letter. "
                "Say 'at' for the at sign, 'dot' for a period, "
                "and 'done' when you're finished. "
                "For example: a... y... u... s... h... at... gmail... dot... com... done."
            )
        elif is_proposal:
            ask_reply = "I'd be happy to email you a proposal. What email address should I send it to?"
        else:
            ask_reply = "Could you please share your email address?"

        state["intent"]["reply"] = ask_reply
        model_io["api_response"] = {
            "intent": "ask_email",
            "reply": ask_reply,
        }

        from session_store import save_session_state
        if session_id:
            save_session_state(session_id, state, tenant_id=state.get("tenant_id", "default"))
        return state

    state["recipient"] = recipient
    state["intent"]["email_address"] = recipient

    email_sub = intent_block.get("email", {})
    subject = email_sub.get("email_subject") or intent_block.get("email_subject") or state.get("subject")
    body = email_sub.get("email_body") or intent_block.get("email_body") or state.get("body")

    draft_basis = raw_message  # initialize before the if block so it's always in scope
    if not subject or not body:
        try:
            def _is_email_capture_turn(text: str) -> bool:
                t = (text or "").strip()
                if not t:
                    return True
                if detect_confirmation(t) in ("yes", "no"):
                    return True
                lowered = t.lower()
                if extract_email_from_text(t):
                    return True
                email_capture_markers = (
                    "my email is",
                    "email is",
                    "at the rate",
                    "gmail dot",
                    "yahoo dot",
                    "outlook dot",
                )
                if any(marker in lowered for marker in email_capture_markers):
                    return True
                return False

            tenant_id = state.get("tenant_id", "default")
            draft_basis = raw_message
            recent_context_lines: list[str] = []
            if session_id:
                turns = get_session_history(session_id, tenant_id=tenant_id) or []
                for turn in turns[-8:]:
                    role = (turn.get("role") or "").strip().lower()
                    content = (turn.get("content") or "").strip()
                    if role and content:
                        recent_context_lines.append(f"{role}: {content[:400]}")

                for turn in reversed(turns):
                    if (turn.get("role") or "").strip().lower() != "user":
                        continue
                    candidate = (turn.get("content") or "").strip()
                    if candidate and not _is_email_capture_turn(candidate):
                        draft_basis = candidate
                        break

            if _is_email_capture_turn(draft_basis):
                draft_basis = (
                    state.get("intent", {}).get("reply")
                    or "Please draft an email based on the user's latest request."
                )

            rag_context = ""
            try:
                from services.rag_engine import retrieve as rag_retrieve, build_rag_context
                _chunks = await rag_retrieve(draft_basis, top_k=6 if is_proposal else 2)
                rag_context = build_rag_context(_chunks)
            except Exception as e:
                logger.warning("RAG retrieval failed: %s", e)
            
            kb_text = f"\nRelevant Knowledge:\n{rag_context}\n" if rag_context else ""

            recent_context = ""
            if recent_context_lines:
                recent_context = (
                    "\nRecent Conversation Context (most recent last):\n"
                    + "\n".join(recent_context_lines)
                    + "\n"
                )

            draft_llm = await get_llm(tenant_id=tenant_id)

            bot_cfg = state.get("bot_config") or {}
            company_name = bot_cfg.get("company_name") or "our company"
            bot_name = bot_cfg.get("bot_name") or "AI Assistant"
            contact_email = bot_cfg.get("contact_email") or ""
            persona = bot_cfg.get("persona") or ""
            tone = bot_cfg.get("tone") or "Professional"

            if is_proposal:
                sys_message_content = (
                    f"You are a proposal writer for {company_name}.\n"
                    "Your ONLY job is to output a raw JSON object. Nothing else.\n\n"
                    "{\n"
                    '  "subject": "short professional proposal subject",\n'
                    '  "body": "complete plain-text proposal email"\n'
                    "}\n\n"
                    "Rules:\n"
                    f"- Company: {company_name}\n"
                    f"- Bot / signer: {bot_name}\n"
                    f"- Tone: {tone}\n"
                    f"- Persona notes: {persona}\n"
                    f"- Contact email for follow-up: {contact_email}\n"
                    "- Structure body with clear sections: intro, relevant offerings from knowledge,\n"
                    "  how we help based on conversation context, next steps / CTA.\n"
                    "- Plain text only. No markdown asterisks. No invented pricing unless in knowledge.\n"
                    "- Sign off with the bot name and company.\n"
                    f"{kb_text}"
                    f"{recent_context}"
                )
            else:
                sys_message_content = (
                    "You are an email composer for Frostrek LLP.\n"
                    "Your ONLY job is to output a raw JSON object. Nothing else.\n\n"
                    "{\n"
                    '  "subject": "a short professional email subject line",\n'
                    '  "body": "a complete professional email body"\n'
                    "}\n\n"
                    "Rules:\n"
                    "- Stay strictly on the user's requested topic and objective\n"
                    "- Do not invent a new purpose or scenario\n"
                    "- If the user asked for service details, include those details directly\n"
                    "- If context includes specific items, preserve them accurately\n"
                    "- Always address the recipient politely\n"
                    "- Sign off every email as: Frosty | AI Assistant, Frostrek LLP\n"
                    "- Keep wording specific, concrete, and aligned to what the user asked\n"
                    f"{kb_text}"
                    f"{recent_context}"
                )

            email_context = (
                state.get("original_email_request") or
                draft_basis or
                raw_message
            )

            draft_messages = [
                SystemMessage(content=sys_message_content),
                HumanMessage(content=email_context),
            ]
            draft_response = await draft_llm.ainvoke(draft_messages)
            raw_response = getattr(draft_response, "content", "") or ""
            
            try:
                raw = raw_response.strip()
                raw = raw.replace("```json", "").replace("```", "").strip()
                parsed = json.loads(raw)
                default_subject = (
                    f"Proposal from {company_name}" if is_proposal else "Message from Frostrek LLP"
                )
                subject = subject or parsed.get("subject", default_subject)
                body = body or parsed.get("body", "")
            except Exception:
                subject = subject or (
                    f"Proposal from {company_name}" if is_proposal else "Message from Frostrek LLP"
                )
                body = body or draft_basis.strip()

        except Exception:
            subject = subject or ("Business proposal" if is_proposal else "Message from Frostrek LLP")
            body = body or draft_basis.strip()

    state["subject"] = subject
    state["body"] = body

    raw = state.get("input", {}).get("raw_message", "")
    is_typed = "@" in raw
    already_confirmed = email_stage in (
        "confirm_previous_email",
        None,
    )
    
    if not is_typed and not already_confirmed:
        state["intent"]["email_stage"] = "confirm_email"
        state["awaiting_confirmation"] = True
        state["scratch"]["pending_email"] = recipient
        if is_proposal:
            state["intent"]["pending_action"] = "send_proposal"

        reply = format_email_for_speech(recipient)

        from session_store import save_session_state
        if session_id:
            save_session_state(session_id, state, tenant_id=state.get("tenant_id", "default"))

        state["intent"]["reply"] = reply
        model_io["api_response"] = {
            "intent": "awaiting_confirmation",
            "reply": reply,
        }
        return state
    
    state["intent"]["email_stage"] = None
    state["awaiting_confirmation"] = False
    state["intent"]["pending_action"] = None

    tenant_id_val = state.get("tenant_id", "default")
    raw = state.get("input", {}).get("raw_message", "")

    # ── Proposal path: Google Doc + rich HTML email ───────────────────────────
    if is_proposal:
        try:
            from tools.email_tool import send_quotation_email as _send_quotation

            bot_cfg = state.get("bot_config") or {}
            company_name = bot_cfg.get("company_name") or "our company"
            bot_name_cfg = bot_cfg.get("bot_name") or "AI Assistant"
            contact_email_cfg = bot_cfg.get("contact_email") or bot_cfg.get("owner_email") or ""
            tone_cfg = bot_cfg.get("tone") or "Professional"
            persona_cfg = bot_cfg.get("persona") or ""

            # Build recent conversation context for the quotation builder
            recent_context_lines: list[str] = []
            if session_id:
                from session_store import get_session_history
                turns = get_session_history(session_id, tenant_id=tenant_id_val) or []
                for t in turns[-10:]:
                    role = (t.get("role") or "").strip().lower()
                    content = (t.get("content") or "").strip()
                    if role and content:
                        recent_context_lines.append(f"{role}: {content[:400]}")
            recent_context_str = "\n".join(recent_context_lines)

            # RAG context
            rag_ctx = ""
            try:
                from services.rag_engine import retrieve as rag_retrieve, build_rag_context
                _chunks = await rag_retrieve(
                    state.get("original_email_request") or draft_basis, top_k=8
                )
                rag_ctx = build_rag_context(_chunks)
            except Exception:
                pass

            result = await _send_quotation(
                to_email=recipient,
                tenant_id=tenant_id_val,
                company_name=company_name,
                bot_name=bot_name_cfg,
                contact_email=contact_email_cfg,
                draft_basis=state.get("original_email_request") or draft_basis or raw,
                tone=tone_cfg,
                persona=persona_cfg,
                rag_context=rag_ctx,
                recent_context=recent_context_str,
            )

            state["recipient"] = None
            state["subject"] = None
            state["body"] = None
            state["intent"]["email_address"] = None
            state["original_email_request"] = None

            if result.get("success"):
                used_subject = result.get("subject", "your quotation")
                success_reply = (
                    f"Done! I've sent the quotation to {recipient}. "
                    f"The email includes a beautifully formatted Word document (.docx) "
                    f"attached — you can open, download, and print it directly. "
                    f"Please check your inbox (and spam folder if needed). "
                    f"Is there anything else I can help you with?"
                )

                state["intent"]["reply"] = success_reply
                model_io["api_response"] = {
                    "intent": "proposal_sent",
                    "reply": success_reply,
                }

                recipient_name = None
                try:
                    from memory.user_profile import get_user_profile
                    if session_id:
                        profile = get_user_profile(session_id, tenant_id=tenant_id_val) or {}
                        recipient_name = (profile.get("name") or "").strip() or None
                except Exception:
                    pass

                try:
                    from services.proposal_service import save_proposal
                    save_proposal(
                        tenant_id=tenant_id_val,
                        session_id=session_id,
                        recipient_name=recipient_name,
                        recipient_email=recipient,
                        subject=used_subject,
                        filename=result.get("filename"),
                        docx_bytes=result.get("docx_bytes"),
                        plain_preview=result.get("plain_text"),
                        source="proposal_sent",
                    )
                except Exception as _pe:
                    logger.warning("proposal_persist_failed: %s", _pe)

                try:
                    notify_email_sent(
                        tenant_id=tenant_id_val,
                        name=recipient_name or recipient,
                        email=recipient,
                        subject=used_subject,
                        query=raw or "",
                        interest="proposal",
                    )
                except Exception:
                    pass

                try:
                    from services.lead_service import upsert_lead
                    upsert_lead(
                        tenant_id=tenant_id_val,
                        name=recipient_name,
                        email=recipient,
                        interest=f"Proposal: {used_subject}",
                        session_id=session_id,
                        source="proposal_sent",
                    )
                except Exception as _le:
                    logger.warning("lead_capture_after_proposal_failed: %s", _le)

            else:
                error_msg = result.get("error", "unknown error")
                # Prefer the precise send error (connected-but-unusable vs not connected)
                state["intent"]["reply"] = (
                    error_msg
                    if error_msg and "Gmail" in error_msg
                    else (
                        "I'm sorry, I couldn't send the quotation right now. "
                        "Please check Google is connected on Integrations "
                        "(Disconnect + Connect again if it already shows Connected), then try again."
                    )
                )
                model_io["api_response"] = {
                    "intent": "error",
                    "reply": state["intent"]["reply"],
                }
                logger.error("send_quotation_email failed: %s", error_msg)

            from session_store import save_session_state
            if session_id:
                save_session_state(session_id, state, tenant_id=tenant_id_val)
            return state

        except Exception as e:
            logger.error("email_flow_node proposal path failed: %s", e)
            state["intent"]["reply"] = (
                "I'm sorry, there was an error generating the quotation. "
                "Please try again."
            )
            model_io["api_response"] = {
                "intent": "error",
                "reply": state["intent"]["reply"],
            }
            return state

    # ── Regular email path ────────────────────────────────────────────────────
    try:
        from tools.email_tool import send_email_via_gmail_oauth_detailed as _send_email_detailed
        send_result = _send_email_detailed(
            recipient, subject, body,
            tenant_id=tenant_id_val,
        )
        if not send_result.get("success"):
            error_msg = send_result.get("error") or ""
            if error_msg and ("Gmail" in error_msg or "Google" in error_msg):
                state["intent"]["reply"] = error_msg
            else:
                state["intent"]["reply"] = (
                    "I'm sorry, I couldn't send the email right now. "
                    "Please check Google is connected on Integrations, then try again."
                )
            model_io["api_response"] = {
                "intent": "error",
                "reply": state["intent"]["reply"],
            }
            return state

        state["recipient"] = None
        state["subject"] = None
        state["body"] = None
        state["intent"]["email_address"] = None
        state["original_email_request"] = None

        success_reply = (
            f"Done! Your email has been sent to "
            f"{recipient} successfully. "
            f"Is there anything else I can help you with?"
        )
        state["intent"]["reply"] = success_reply
        model_io["api_response"] = {
            "intent": "email_sent",
            "reply": success_reply,
        }

        try:
            notify_email_sent(
                tenant_id=tenant_id_val,
                name=recipient,
                email=recipient,
                subject=subject or "",
                query=raw or "",
                interest="",
            )
        except Exception:
            pass

        try:
            from services.lead_service import upsert_lead
            upsert_lead(
                tenant_id=tenant_id_val,
                email=recipient,
                interest=f"Email: {subject or 'general inquiry'}",
                session_id=session_id,
                source="email_sent",
            )
            logger.info("lead_captured_from_email email=%s", recipient)
        except Exception as _lead_err:
            logger.warning("lead_capture_after_email_failed: %s", _lead_err)

        from session_store import save_session_state
        if session_id:
            save_session_state(session_id, state, tenant_id=tenant_id_val)
        return state

    except Exception as e:
        logger.error("email_flow_node send_email failed: %s", e)
        state["intent"]["reply"] = (
            "I'm sorry, there was an error sending the email. "
            "Please try again."
        )
        model_io["api_response"] = {
            "intent": "error",
            "reply": state["intent"]["reply"],
        }
        return state
