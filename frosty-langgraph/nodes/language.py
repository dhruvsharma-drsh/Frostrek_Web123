"""Language detection helpers (from Info branch)."""

import json
import logging
import re
import unicodedata

from langchain_core.messages import HumanMessage, SystemMessage

from services.bot_config import get_llm

# ─────────────────────────────────────────────────────────────────────────────
# Fast heuristic detector — used on the chat hot path instead of a Gemini call
# (the LLM detector below cost ~5s per message). The LLM version is kept for
# background refinement of uncertain cases only.
# ─────────────────────────────────────────────────────────────────────────────

_LANG_NAME_MAP = {
    "english": "English", "inglés": "English", "ingles": "English", "anglais": "English",
    "spanish": "Spanish", "español": "Spanish", "espanol": "Spanish", "castellano": "Spanish",
    "french": "French", "français": "French", "francais": "French",
    "german": "German", "deutsch": "German", "alemán": "German", "aleman": "German",
    "portuguese": "Portuguese", "português": "Portuguese", "portugues": "Portuguese",
    "italian": "Italian", "italiano": "Italian",
    "hindi": "Hindi", "हिंदी": "Hindi", "हिन्दी": "Hindi",
    "arabic": "Arabic", "العربية": "Arabic",
    "russian": "Russian", "русский": "Russian",
    "chinese": "Chinese", "中文": "Chinese", "mandarin": "Chinese",
    "japanese": "Japanese", "日本語": "Japanese",
    "korean": "Korean", "한국어": "Korean",
    "dutch": "Dutch", "nederlands": "Dutch",
}

_SWITCH_PATTERNS = [
    # "switch to Spanish" / "switch back to English"
    r"\bswitch(?:\s+back)?\s+to\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "speak in French" / "talk in Hindi" / "reply in German" / "respond in Portuguese"
    r"\b(?:speak|talk|reply|answer|respond|continue|chat|communicate)\s+(?:in|en)\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "want to talk with Chinese" / "want to speak in French" / "want to chat using Spanish"
    r"\bwant\s+to\s+(?:talk|speak|chat|communicate)\s+(?:in|with|using)\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "want to talk to you in Portuguese" / "want to speak to you in Italian"
    r"\bwant\s+to\s+(?:talk|speak|chat)\s+to\s+(?:you\s+)?in\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "can you speak Spanish?"
    r"\bcan\s+you\s+speak\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "in French please"
    r"\bin\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)\s+please\b",
    # "please respond in Spanish" / "please reply in Portuguese from now on"
    r"\bplease\s+(?:respond|reply|answer|speak|talk|continue|communicate)\s+in\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)",
    # "respond in Spanish from now on" / "reply in Hindi from now on"
    r"\b(?:respond|reply|answer|speak|communicate)\s+in\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)\s+from\s+now\s+on",
    # "use Chinese" / "use French from now on"
    r"\buse\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)(?:\s+(?:from\s+now\s+on|language|only))?\b",
    # "I want Portuguese" / "I prefer Spanish" / "I'd like French"
    r"\b(?:i\s+want|i\s+prefer|i\s+would\s+prefer|i'd\s+like|i'd\s+prefer)\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)(?:\s+(?:language|only))?\b",
    # "only Portuguese" / "Portuguese only"
    r"\bonly\s+(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)\b",
    r"\b(?P<lang>[\w\u00C0-\u024F\u0900-\u097F]+)\s+only\b",
    # Spanish: "habla español"
    r"\bhabla(?:me)?\s+(?:en\s+)?(?P<lang>[\w\u00C0-\u024F]+)",
    # French: "parlez en français"
    r"\bparl(?:e|er|ez)\s+(?:en\s+)?(?P<lang>[\w\u00C0-\u024F]+)",
    # Portuguese: "fale em português"
    r"\bfala(?:r)?\s+(?:em\s+)?(?P<lang>[\w\u00C0-\u024F]+)",
]

_FILLERS = frozenset({
    "hi", "hello", "hey", "yo", "sup", "ok", "okay", "k", "thanks", "thank",
    "thankyou", "thx", "yes", "no", "yeah", "yep", "nope", "nah", "bye",
    "goodbye", "cool", "nice", "great", "sure", "hmm", "hm", "hola", "gracias",
    "si", "sí", "oui", "non", "merci", "ja", "nein", "danke", "ciao", "sim",
    "não", "nao", "obrigado", "obrigada",
})

_YES_WORDS = frozenset({
    "yes", "yeah", "yep", "sure", "ok", "okay", "yesplease", "si", "sí", "oui",
    "ja", "sim", "claro", "please", "go", "ahead", "do", "it", "haan", "han",
})
_NO_WORDS = frozenset({"no", "nope", "nah", "non", "nein", "não", "nao", "nahi", "nahin"})

# Distinctive stopwords per Latin-script language (avoid words shared with English).
_LATIN_STOPWORDS = {
    "Spanish": {"el", "la", "los", "las", "es", "esta", "esta", "como", "que", "por", "para",
                "con", "una", "uno", "pero", "tambien", "gracias", "hola", "usted",
                "tiene", "hacer", "puedo", "quiero", "donde", "cuanto", "servicios",
                "necesito", "quiero", "hablar", "ayuda", "favor", "buenos", "dias",
                "tardes", "noches", "sobre", "mas", "muy"},
    "French": {"le", "la", "les", "est", "vous", "je", "nous", "avec", "pour", "quoi",
               "comment", "bonjour", "merci", "etre", "avoir", "c'est", "s'il",
               "pouvez", "voudrais", "combien", "ou", "bonsoir", "salut", "oui",
               "non", "aussi", "mais", "tres", "bien", "voulez", "votre", "mon"},
    "German": {"der", "die", "das", "ist", "und", "nicht", "sie", "ich", "wie",
               "was", "fur", "mit", "konnen", "haben", "danke", "hallo", "bitte",
               "mochte", "wo", "wieviel", "guten", "morgen", "abend", "uber",
               "auch", "sehr", "schon", "noch", "mehr"},
    "Portuguese": {"voce", "como", "para", "com",
                   "uma", "mas", "tambem", "obrigado", "obrigada", "ola", "tem", "fazer",
                   "posso", "quero", "onde", "quanto", "servicos", "preciso", "gostaria",
                   "queria", "tenho", "meu", "minha", "bom", "boa", "tudo", "bem",
                   "ajuda", "favor", "sobre", "mais", "muito", "sim", "nao",
                   "saber", "falar", "poder", "quais", "seus", "suas",
                   "isso", "aqui", "agora", "novo", "anos", "nos"},
    "Italian": {"il", "lo", "gli", "e", "sono", "come", "che", "per", "con", "una",
                "ma", "anche", "grazie", "ciao", "avete", "fare", "posso",
                "voglio", "dove", "quanto", "servizi", "buongiorno", "salve",
                "molto", "bene", "suo", "loro", "siamo", "hai"},
}

_SCRIPT_LANGS = [
    ("DEVANAGARI", "Hindi"),
    ("ARABIC", "Arabic"),
    ("CYRILLIC", "Russian"),
    ("HANGUL", "Korean"),
    ("HIRAGANA", "Japanese"),
    ("KATAKANA", "Japanese"),
    ("CJK", "Chinese"),
]

# Structured payloads must never trigger a language-switch offer.
_EMAIL_ONLY_RE = re.compile(
    r"^\s*[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\s*$"
)
_PHONE_ONLY_RE = re.compile(r"^\s*\+?\d[\d\s\-()]{6,}\d\s*$")
_BOOK_SLOT_RE = re.compile(r"^\s*__BOOK_SLOT__")
_URL_RE = re.compile(r"https?://|www\.", re.I)
_EMAIL_IN_TEXT_RE = re.compile(
    r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}"
)
_EMAIL_WRAPPER_WORDS = {
    "my", "email", "is", "mail", "address", "here", "it", "the",
    "please", "use", "this", "id",
}


def is_non_linguistic_payload(message: str) -> bool:
    """True for emails, phones, slot payloads, URLs — not natural-language turns."""
    text = (message or "").strip()
    if not text:
        return True
    if _BOOK_SLOT_RE.match(text):
        return True
    if _EMAIL_ONLY_RE.match(text):
        return True
    if _PHONE_ONLY_RE.match(text):
        return True
    # Mostly an email even with a short prefix ("my email is x@y.com")
    if "@" in text and len(text) < 80 and _EMAIL_IN_TEXT_RE.search(text):
        without_email = _EMAIL_IN_TEXT_RE.sub("", text)
        leftover = re.findall(r"[a-zA-Z]+", without_email)
        if all(w.lower() in _EMAIL_WRAPPER_WORDS for w in leftover):
            return True
    if _URL_RE.search(text) and len(text) < 120:
        return True
    return False


def _canonical_lang(raw: str | None) -> str | None:
    if not raw:
        return None
    return _LANG_NAME_MAP.get(raw.strip().lower())


def _detect_script_language(text: str) -> str | None:
    counts: dict[str, int] = {}
    alpha = 0
    for ch in text:
        if not ch.isalpha():
            continue
        alpha += 1
        try:
            name = unicodedata.name(ch)
        except ValueError:
            continue
        for marker, lang in _SCRIPT_LANGS:
            if marker in name:
                counts[lang] = counts.get(lang, 0) + 1
                break
    if not alpha or not counts:
        return None
    lang, hits = max(counts.items(), key=lambda kv: kv[1])
    return lang if hits / alpha >= 0.3 else None


def detect_language_features_fast(message: str) -> dict:
    """Heuristic replacement for the Gemini language analyzer (no LLM, <1ms).

    Returns the same shape as detect_language_features plus an `uncertain`
    flag callers may use to schedule background LLM refinement.
    """
    if is_non_linguistic_payload(message):
        return {
            "dominant_language": "English",
            "is_short_or_filler": True,
            "explicit_switch_request": False,
            "target_switch_language": None,
            "confirmation_status": "unclear",
            "uncertain": False,
        }

    text = (message or "").strip()
    raw_words = re.findall(r"[\w\u00C0-\u024F\u0900-\u097F'']+", text)
    words = [w.lower() for w in raw_words]

    # Explicit switch request
    target = None
    for pat in _SWITCH_PATTERNS:
        m = re.search(pat, text.lower())
        if m:
            cand = _canonical_lang(m.group("lang"))
            if cand:
                target = cand
                break

    is_filler = len(raw_words) <= 2 and all(
        w.lower() in _FILLERS or w.istitle() for w in raw_words
    )
    if not raw_words:
        is_filler = True

    # Confirmation (only meaningful when an offer is pending; caller decides)
    confirmation = "unclear"
    if len(words) <= 3:
        if any(w in _YES_WORDS for w in words) and not any(w in _NO_WORDS for w in words):
            confirmation = "yes"
        elif any(w in _NO_WORDS for w in words):
            confirmation = "no"

    # Dominant language
    dominant = _detect_script_language(text)
    uncertain = False
    if dominant is None:
        # Normalize words to ASCII-folded form for accent-insensitive matching
        # e.g. "olá" → "ola", "você" → "voce", "está" → "esta"
        import unicodedata as _ud
        def _fold(w: str) -> str:
            return _ud.normalize("NFD", w).encode("ascii", "ignore").decode("ascii").lower()

        folded_words = [_fold(w) for w in raw_words]
        folded_wordset = set(folded_words)

        scores: dict[str, int] = {}
        for lang, stops in _LATIN_STOPWORDS.items():
            # Stopwords are already ASCII-folded (no accents)
            hits = len(folded_wordset & stops)
            if hits:
                scores[lang] = hits

        if scores:
            lang, hits = max(scores.items(), key=lambda kv: kv[1])
            # For short messages (≤5 words), require at least 2 distinctive stopword
            # hits before declaring a non-English language. A single ambiguous word
            # (e.g. "os", "e", "que") in a short English message with a typo should
            # never trigger a false language-switch offer.
            min_hits = 2 if len(raw_words) <= 5 else 1
            if hits >= min_hits:
                dominant = lang
            else:
                dominant = "English"
                uncertain = True
        else:
            dominant = "English"
            # Non-ASCII text we couldn\'t classify → let BG LLM refine.
            uncertain = any(ord(c) > 0x24F for c in text if c.isalpha())

    return {
        "dominant_language": dominant,
        "is_short_or_filler": bool(is_filler),
        "explicit_switch_request": target is not None,
        "target_switch_language": target,
        "confirmation_status": confirmation,
        "uncertain": uncertain,
    }


def extract_lang_confirmation(
    message: str,
    offered_lang: str,
    confirmed_lang: str,
) -> str:
    """
    Smarter confirmation parser for language-switch offers.

    Unlike the basic yes/no word check (which misses "Continue in English"),
    this also inspects whether the user mentioned the offered or the current
    language by name — giving far better recall on natural phrasing.

    Returns: 'yes' | 'no' | 'unclear'
    """
    text = (message or "").strip().lower()
    raw_words = re.findall(r"[\w\u00C0-\u024F\u0900-\u097F']+", text)
    words = [w.lower() for w in raw_words]

    # --- Language-name signals (highest priority) ---
    mentioned_offered = False
    mentioned_current = False
    for w in raw_words:
        canon = _canonical_lang(w)
        if canon == offered_lang:
            mentioned_offered = True
        if canon == confirmed_lang:
            mentioned_current = True

    # "keep English" / "stay in English" / "continue in English" → no
    _KEEP_VERBS = {
        "keep", "stay", "remain", "continue", "stick",
        "maintain", "prefer", "want", "use",
    }
    if mentioned_current:
        # Mentioned the current language → rejecting the offered one
        return "no"

    if mentioned_offered:
        # Mentioned the offered language but NOT the current one.
        # Check for negation words immediately before/after it.
        _NEG = {"no", "not", "don't", "dont", "nope", "nah", "never", "nein", "non", "não", "nao"}
        if any(w in _NEG for w in words):
            return "no"
        # Accept: "yes, Portuguese" / "Portuguese please" / "yes switch to Portuguese"
        return "yes"

    # --- Generic yes/no for short replies ---
    if len(words) <= 4:
        has_yes = any(w in _YES_WORDS for w in words)
        has_no  = any(w in _NO_WORDS  for w in words)
        if has_yes and not has_no:
            return "yes"
        if has_no:
            return "no"

    # Check for keep-verbs paired with the current language (fuzzy)
    if any(w in _KEEP_VERBS for w in words):
        # e.g. "keep English", "I'd prefer English" — but no lang name matched earlier
        # Try matching any word against _LANG_NAME_MAP
        for w in raw_words:
            canon = _canonical_lang(w)
            if canon and canon == confirmed_lang:
                return "no"
            if canon and canon == offered_lang:
                return "yes"

    return "unclear"


async def detect_language_features(
    message: str,
    recent_turns: list,
    tenant_id: str,
    bot_config: dict,
) -> dict:
    if is_non_linguistic_payload(message):
        return {
            "dominant_language": "English",
            "is_short_or_filler": True,
            "explicit_switch_request": False,
            "target_switch_language": None,
            "confirmation_status": "unclear",
        }

    history_lines = []
    for turn in recent_turns[-3:]:
        role = turn.get("role")
        content = turn.get("content", "")
        if role and content:
            try:
                cleaned = content.strip()
                if cleaned.startswith("```json"):
                    cleaned = cleaned[7:]
                if cleaned.startswith("```"):
                    cleaned = cleaned[3:]
                if cleaned.endswith("```"):
                    cleaned = cleaned[:-3]
                cleaned = cleaned.strip()
                parsed_hist = json.loads(cleaned)
                reply_val = parsed_hist.get("reply", content)
            except Exception:
                reply_val = content
            history_lines.append(f"{role.upper()}: {reply_val}")
    history_context = "\n".join(history_lines)

    prompt = f"""
You are a language analysis tool. Analyze the user's message in the context of the recent conversation history.
Determine:
1. The dominant language of the message (e.g., "English", "Spanish", "French", "German", etc.).
2. Whether the message is just a short greeting (e.g. "Hola", "Hi", "Hello", "Hey"), filler/simple word (e.g. "ok", "thanks", "yes", "no", "bye"), or consists only of proper nouns / place names / person names (e.g. "Madrid", "Ayush", "Google"), OR is structured data (email address, phone number, date/time, URL). For those cases set is_short_or_filler=true.
3. Whether the user is explicitly requesting to switch the language of the conversation (e.g., "switch to English", "speak Spanish please", "parler francais", "can you speak spanish?", "switch back to English").
4. If they are explicitly requesting a switch, which language are they asking for?
5. If the last message from the assistant was a language offer (e.g. asking the user if they'd like to switch to a different language), classify the user's response as "yes" (accepting the switch), "no" (rejecting the switch), or "unclear".

CRITICAL:
- Email addresses (e.g. name@company.com), phone numbers, and URLs are NOT language signals.
  Never set dominant_language to Portuguese/Spanish/etc based on an email or name alone.
  Mark those as is_short_or_filler=true and keep dominant_language as English (or the conversation language).

Conversation history:
{history_context}

User message:
"{message}"

Return a JSON object in this exact format:
{{
  "dominant_language": "string",
  "is_short_or_filler": boolean,
  "explicit_switch_request": boolean,
  "target_switch_language": "string or null",
  "confirmation_status": "yes" | "no" | "unclear"
}}
"""
    try:
        llm = await get_llm(
            tenant_id=tenant_id,
            temperature=0.0,
            response_mime_type="application/json",
            bot_config=bot_config,
        )
        messages = [
            SystemMessage(content="You are a language analyzer."),
            HumanMessage(content=prompt),
        ]
        resp = await llm.ainvoke(messages)
        content = resp.content
        if isinstance(content, list):
            text_parts = []
            for part in content:
                if isinstance(part, str):
                    text_parts.append(part)
                elif isinstance(part, dict) and "text" in part:
                    text_parts.append(part["text"])
            content = "".join(text_parts)
        elif not isinstance(content, str):
            content = json.dumps(content)
        parsed = json.loads(content.strip())
        parsed.setdefault("dominant_language", "English")
        parsed.setdefault("is_short_or_filler", False)
        parsed.setdefault("explicit_switch_request", False)
        parsed.setdefault("target_switch_language", None)
        parsed.setdefault("confirmation_status", "unclear")
        if is_non_linguistic_payload(message):
            parsed["is_short_or_filler"] = True
        return parsed
    except Exception as e:
        logging.getLogger("frosty").warning(
            "Language detection failed: %s. Defaulting to English", e
        )
        return {
            "dominant_language": "English",
            "is_short_or_filler": True,
            "explicit_switch_request": False,
            "target_switch_language": None,
            "confirmation_status": "unclear",
        }
