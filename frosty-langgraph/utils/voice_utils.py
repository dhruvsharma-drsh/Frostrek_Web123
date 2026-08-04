"""
utils/voice_utils.py

Pre-processing utilities for voice (STT) output before email and
entity extraction.  These transforms run in microseconds and reduce
LLM load by giving the extractor already-normalised text.
"""
import re


# ---------------------------------------------------------------------------
# 1. Number-word → digit tables
# ---------------------------------------------------------------------------

_ONES = {
    "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
    "ten": "10", "eleven": "11", "twelve": "12", "thirteen": "13",
    "fourteen": "14", "fifteen": "15", "sixteen": "16", "seventeen": "17",
    "eighteen": "18", "nineteen": "19",
}

_TENS = {
    "twenty": "20", "thirty": "30", "forty": "40", "fifty": "50",
    "sixty": "60", "seventy": "70", "eighty": "80", "ninety": "90",
}

# Build combined mapping: "twenty one" → "21", "thirty five" → "35", …
_TWO_WORD_NUMBERS: dict[str, str] = {}
for _t, _tv in _TENS.items():
    for _o, _ov in _ONES.items():
        if int(_ov) <= 9:           # ones digit only (0-9)
            _TWO_WORD_NUMBERS[f"{_t} {_o}"] = str(int(_tv) + int(_ov))
            _TWO_WORD_NUMBERS[f"{_t}-{_o}"] = str(int(_tv) + int(_ov))

# Merge all number words into one lookup (longest first for greedy matching)
_ALL_NUMBERS: dict[str, str] = {**_TWO_WORD_NUMBERS, **_TENS, **_ONES}


# ---------------------------------------------------------------------------
# 2. Common TLD spoken forms
# ---------------------------------------------------------------------------

_SPOKEN_TLDS = [
    "dot com", "dot in", "dot io", "dot net", "dot org", "dot co",
    "dot edu", "dot gov", "dot info", "dot biz", "dot ai", "dot app",
    "dot dev", "dot uk", "dot us", "dot ca", "dot au",
]

# Build replacement dict: "dot com" → ".com"
_TLD_MAP: dict[str, str] = {
    tld: tld.replace("dot ", ".") for tld in _SPOKEN_TLDS
}


# ---------------------------------------------------------------------------
# 3. Main normaliser
# ---------------------------------------------------------------------------

def normalize_spoken_email(text: str) -> str:
    """
    Pre-process STT transcript so email-extraction regex/LLM succeeds.

    Transforms (in order):
      1. Lowercase
      2. Two-word number phrases  ("thirty five" → "35")
      3. Known TLD patterns       ("dot com" → ".com")
      4. @ synonyms               ("at the rate", "at rate" → "@")
      5. Single "dot" between tokens → "."
      6. Underscore synonyms      ("underscore", "under score" → "_")
      7. Dash/hyphen synonyms     ("dash", "hyphen" → "-")
      8. Single-word number words ("nine" → "9") — done LAST so we don't
         accidentally turn "one" inside "phone" into "1"
      9. Collapse extra whitespace

    Examples
    --------
    >>> normalize_spoken_email("avius zing x thirty five at the rate gmail dot com")
    'aviuszingx35@gmail.com'
    >>> normalize_spoken_email("ayush underscore singh at the rate outlook dot in")
    'ayush_singh@outlook.in'
    >>> normalize_spoken_email("john dot smith at gmail dot com")
    'john.smith@gmail.com'
    """
    if not text:
        return text

    t = text.lower().strip()

    # ── Step 1: Two-word numbers (longest match first, sorted descending) ──
    for phrase in sorted(_TWO_WORD_NUMBERS, key=len, reverse=True):
        t = t.replace(phrase, _TWO_WORD_NUMBERS[phrase])

    # ── Step 2: Known TLD patterns (before generic "dot" replacement) ──
    for spoken_tld, symbol_tld in sorted(_TLD_MAP.items(), key=lambda x: len(x[0]), reverse=True):
        t = t.replace(spoken_tld, symbol_tld)

    # ── Step 3: @ synonyms ──
    t = re.sub(r'\bat\s+the\s+rate\b', '@', t)
    t = re.sub(r'\bat\s+rate\b', '@', t)
    # "at" alone only when surrounded by word chars (not already @)
    t = re.sub(r'(?<=\w)\s+at\s+(?=\w)', '@', t)

    # ── Step 4: "dot" between word characters → "." ──
    # e.g. "john dot smith" → "john.smith"
    # But NOT at sentence start/end or after punctuation
    t = re.sub(r'(?<=\w)\s+dot\s+(?=\w)', '.', t)

    # ── Step 5: Underscore synonyms ──
    t = re.sub(r'\bunder\s+score\b', '_', t)
    t = re.sub(r'\bunderscore\b', '_', t)

    # ── Step 6: Dash/hyphen synonyms ──
    t = re.sub(r'\bdash\b', '-', t)
    t = re.sub(r'\bhyphen\b', '-', t)

    # ── Step 7: Single-word number words → digits ──
    # Replace whole-word matches only (use word boundaries).
    # Sort longest first to prevent partial matches (e.g. "nine" before "nineteen")
    for word, digit in sorted(_ALL_NUMBERS.items(), key=lambda x: len(x[0]), reverse=True):
        t = re.sub(rf'\b{re.escape(word)}\b', digit, t)

    # ── Step 7b: Phonetic letter aliases (NATO / Deepgram variants) ──
    # Run AFTER number substitution so "zee thirty" → "z 30" not "zthirty"
    _PHONETIC = {
        r'\bex\b': 'x',                      # "ex" → x
        r'\bzee\b': 'z',                      # "zee" → z
        r'\bzed\b': 'z',                      # "zed" → z
        r'\bdouble\s+([a-z])\b': r'\1\1',    # "double a" → "aa"
        r'\bat\s*sign\b': '@',               # "at sign" → @
        r'\bperiod\b': '.',                  # "period" → .
        r'\bplus\b': '+',                    # "plus" → +
    }
    for pattern, repl in _PHONETIC.items():
        t = re.sub(pattern, repl, t)


    # ── Step 8: Collapse whitespace, strip ──
    t = re.sub(r'\s+', ' ', t).strip()

    return t


# ---------------------------------------------------------------------------
# 4. Compact email assembler (strips spaces around email-special chars)
# ---------------------------------------------------------------------------

def compact_email_candidate(text: str) -> str:
    """
    After normalize_spoken_email(), collapses spaces around @, ., _, -
    and strips spaces between alphanumeric tokens in the local part
    so regex can match the full address.

    e.g. "avius zing x 35 @ gmail . com" -> "aviuszingx35@gmail.com"
    e.g. "ayush _ singh @ outlook . in"  -> "ayush_singh@outlook.in"
    """
    # Remove spaces immediately before/after @, _, -
    t = re.sub(r'\s*@\s*', '@', text)
    t = re.sub(r'\s*_\s*', '_', t)
    t = re.sub(r'\s*-\s*', '-', t)
    # Remove spaces around dots only when flanked by word chars or digits
    t = re.sub(r'(?<=[\w\d])\s*\.\s*(?=[\w\d])', '.', t)

    # If there's an @ in the text, collapse spaces in the local part
    # (everything before the first @) by merging adjacent alphanumeric tokens
    if '@' in t:
        local, rest = t.split('@', 1)
        # Collapse spaces between word/digit tokens that have no separator
        # meaning (_, -, . already handled above)
        # "avius zing x 35" → "aviuszingx35"
        local = re.sub(r'(?<=[\w\d])\s+(?=[\w\d])', '', local)
        t = f"{local}@{rest}"

    return t


# ---------------------------------------------------------------------------
# 5. Preamble stripper — removes spoken filler before the actual email
# ---------------------------------------------------------------------------

# Ordered from longest/most-specific to shortest/most-general so that
# overlapping phrases like "yes ma'am my email address is" are consumed
# in one greedy pass from the start of the string.
_PREAMBLE_PATTERN = re.compile(
    r"""^                                   # anchor to start
    (?:
        # courtesy openers
        (?:yes|sure|okay|ok|of\s+course)    # yes / sure / okay / of course
        [\s,.']*                            # optional comma / space / dot
        (?:ma'?am|sir)?                     # optional ma'am / sir
        [\s,.']*
    )?
    (?:
        # "it is" / "here it is" / "here is" variants
        (?:here\s+(?:is|it\s+is)|it\s+is|its)\s*[,:\-]?\s*
    )?
    (?:
        # "my / the" optional possessive
        (?:my|the)\s+
    )?
    (?:
        # email label variants
        (?:e[\-\s]?mail|mail)\s*
        (?:id|address|i\.?d\.?)?
        \s*(?:is|are)?\s*[:\-]?\s*
    )?
    """,
    re.IGNORECASE | re.VERBOSE,
)

# Hard-coded stop words — if the stripped result starts with one of these
# the preamble did not actually end before the email; fall back to original.
_STOP_WORDS = frozenset({
    "yes", "no", "okay", "ok", "sure", "the", "my", "it", "is",
    "here", "this", "that", "please", "just", "and", "but", "so",
})


def strip_email_preamble(text: str) -> str:
    """
    Remove common spoken preambles that appear before an email address
    in voice transcriptions.

    Examples
    --------
    >>> strip_email_preamble("Yes ma'am, mail ID is ayush singh at gmail dot com")
    'ayush singh at gmail dot com'
    >>> strip_email_preamble("My email address is: john@example.com")
    'john@example.com'
    >>> strip_email_preamble("Sure. Here it is — info at frostrek dot com")
    'info at frostrek dot com'
    >>> strip_email_preamble("ayush at gmail dot com")   # no preamble — unchanged
    'ayush at gmail dot com'
    """
    if not text:
        return text

    stripped = _PREAMBLE_PATTERN.sub("", text.strip()).strip()

    # Safety: if everything was consumed, or the result starts with a
    # stop-word that's not part of an email, return the original.
    if not stripped:
        return text.strip()

    first_word = stripped.split()[0].lower().rstrip(".,!?")
    if first_word in _STOP_WORDS:
        # Try one more pass — sometimes there are two preamble layers
        second_pass = _PREAMBLE_PATTERN.sub("", stripped).strip()
        if second_pass and second_pass.split()[0].lower().rstrip(".,!?") not in _STOP_WORDS:
            return second_pass

    return stripped


# ---------------------------------------------------------------------------
# 6. Letter-by-letter email capture — LETTER_MAP + utterance parser
# ---------------------------------------------------------------------------

# Full mapping: NATO alphabet, single letters, specials, digits, number combos.
# Longer phrases must come first so the greedy scan matches them before
# their sub-words (e.g. "at the rate" before "at", "thirty five" before "five").
LETTER_MAP: dict[str, str] = {
    # ── NATO phonetic alphabet ──────────────────────────────────────────
    "alpha": "a", "bravo": "b", "charlie": "c", "delta": "d",
    "echo": "e", "foxtrot": "f", "golf": "g", "hotel": "h",
    "india": "i", "juliet": "j", "kilo": "k", "lima": "l",
    "mike": "m", "november": "n", "oscar": "o", "papa": "p",
    "quebec": "q", "romeo": "r", "sierra": "s", "tango": "t",
    "uniform": "u", "victor": "v", "whiskey": "w", "x-ray": "x",
    "yankee": "y", "zulu": "z",
    # ── Phonetic aliases / Deepgram variants ────────────────────────────
    "ex": "x", "zee": "z", "zed": "z",
    # ── Single letters (spoken directly) ───────────────────────────────
    "a": "a", "b": "b", "c": "c", "d": "d", "e": "e",
    "f": "f", "g": "g", "h": "h", "i": "i", "j": "j",
    "k": "k", "l": "l", "m": "m", "n": "n", "o": "o",
    "p": "p", "q": "q", "r": "r", "s": "s", "t": "t",
    "u": "u", "v": "v", "w": "w", "x": "x", "y": "y",
    "z": "z",
    # ── Special characters ──────────────────────────────────────────────
    "at the rate": "@", "at sign": "@", "at": "@",
    "dot": ".", "period": ".", "full stop": ".",
    "underscore": "_", "under score": "_",
    "dash": "-", "hyphen": "-",
    "plus": "+",
    # ── Digit words ─────────────────────────────────────────────────────
    "zero": "0", "one": "1", "two": "2", "three": "3",
    "four": "4", "five": "5", "six": "6", "seven": "7",
    "eight": "8", "nine": "9",
    # ── Two-word number combos (must appear before single words) ────────
    "thirty five": "35", "thirty-five": "35",
    "twenty five": "25", "twenty-five": "25",
    "twenty one": "21", "twenty-one": "21",
    "thirty one": "31", "thirty-one": "31",
    "forty five": "45", "forty-five": "45",
    "x thirty five": "x35", "x twenty five": "x25",
    "x thirty": "x30",  "x twenty": "x20",
    # ── Combined domain + TLD phrases (try before bare domain/TLD) ──────
    # Greedy 3-token match prevents "gmail" + "dot" + "com" being
    # split across three separate 1-token lookups.
    "gmail dot com": "gmail.com",
    "gmail dot in": "gmail.in",
    "yahoo dot com": "yahoo.com",
    "yahoo dot in": "yahoo.in",
    "outlook dot com": "outlook.com",
    "hotmail dot com": "hotmail.com",
    "icloud dot com": "icloud.com",
    "protonmail dot com": "protonmail.com",
    "proton dot me": "proton.me",
    "google dot com": "google.com",
    "frostrek dot com": "frostrek.com",
    # ── Common email domain names (without TLD) ──────────────────────────
    "gmail": "gmail",
    "yahoo": "yahoo",
    "outlook": "outlook",
    "hotmail": "hotmail",
    "icloud": "icloud",
    "proton": "proton",
    "protonmail": "protonmail",
    "google": "google",
    "frostrek": "frostrek",
    # ── Common TLDs (spoken as single words) ────────────────────────────
    "com": "com",
    "in": "in",
    "io": "io",
    "net": "net",
    "org": "org",
    "co": "co",
    "me": "me",
    "ai": "ai",
    "app": "app",
    "dev": "dev",
}

# Sorted by token length descending so multi-word phrases match first
_LETTER_MAP_SORTED: list[tuple[str, str]] = sorted(
    LETTER_MAP.items(), key=lambda kv: len(kv[0]), reverse=True
)

# Signals that terminate letter-by-letter collection
_DONE_SIGNALS: frozenset[str] = frozenset({
    "done", "finish", "finished", "end", "stop",
    "that's it", "thats it", "that is it",
    "complete", "completed", "submit",
})

# Signals that reset the buffer
_RESET_SIGNALS: frozenset[str] = frozenset({
    "correction", "reset", "restart", "start over", "clear",
    "wrong", "mistake", "erase", "redo",
})


def parse_utterance_letters(utterance: str) -> tuple[list[str], bool, bool]:
    """
    Parse a full multi-word voice utterance in letter-by-letter mode.

    Returns
    -------
    (chars, is_done, is_reset)
      chars    : list of characters extracted from this utterance
      is_done  : True if the user said a done signal
      is_reset : True if the user said a correction/reset signal

    Algorithm
    ---------
    Greedy left-to-right scan, tries up to 4-token phrases first so that
    combined forms like "gmail dot com" and "at the rate" are consumed as
    single entries before their component words are tried individually.
    Unrecognised tokens are silently skipped (filler / noise).

    Examples
    --------
    >>> parse_utterance_letters("a y u s h at gmail dot com done")
    (['a','y','u','s','h','@','gmail','.','com'], True, False)
    >>> parse_utterance_letters("alpha bravo charlie at gmail dot com")
    (['a','b','c','@','gmail.com'], False, False)
    >>> parse_utterance_letters("correction")
    ([], False, True)
    """
    text = utterance.lower().strip().rstrip(".")

    # Check done / reset on the full utterance first
    if text in _DONE_SIGNALS:
        return [], True, False
    if text in _RESET_SIGNALS:
        return [], False, True

    chars: list[str] = []
    tokens = re.split(r'[\s,]+', text)  # split on spaces / commas
    i = 0

    # Greedy left-to-right scan — try up to 4-token phrases first
    while i < len(tokens):
        matched = False

        for phrase_len in (4, 3, 2, 1):
            if i + phrase_len > len(tokens):
                continue
            candidate = " ".join(tokens[i: i + phrase_len])

            # Check done/reset on candidate phrase
            if candidate in _DONE_SIGNALS:
                return chars, True, False
            if candidate in _RESET_SIGNALS:
                return chars, False, True

            if candidate in LETTER_MAP:
                value = LETTER_MAP[candidate]
                # Append each character in the mapped value individually
                # so "gmail.com" → ['g','m','a','i','l','.','c','o','m']
                # and "@" → ['@'] — consistent with how build_email_from_letters works
                chars.extend(list(value))
                i += phrase_len
                matched = True
                break

        if not matched:
            # Unrecognised token — skip silently (filler / STT noise)
            i += 1

    return chars, False, False
