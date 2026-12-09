"""
Rule-based "AI" helper for I4C feedback.

This is NOT a language model. It scans the user's description for known
phrases (English + transliterated Hindi) and maps them to option keys.

If you ever want real language understanding, replace the bodies of
extract() and interpret() with calls to an LLM — the rest of the app
will not change.
"""

import re

# ---------------------------------------------------------------------------
# AI_FIELDS — phrases that indicate a value when they appear in the
# free-text description. Used by /api/ai/extract after the "details" answer.
# ---------------------------------------------------------------------------
AI_FIELDS = {
    "fraud_type": {
        "upi": [
            "upi", "gpay", "google pay", "phonepe", "phone pe", "paytm",
            "money transfer", "sent money", "paid online",
            "यूपीआई", "पैसे भेजे", "गूगल पे", "फोनपे", "पेटीएम",
        ],
        "digital_arrest": [
            "digital arrest", "cbi", "police video call", "trai", "customs call",
            "fedex call", "courier call", "video call police", "arrest warrant",
            "डिजिटल अरेस्ट", "सीबीआई", "पुलिस वीडियो कॉल",
        ],
        "phishing": [
            "phishing", "fake link", "clicked link", "otp", "fake website",
            "fake email", "fake sms", "fake call",
            "ओटीपी", "फिशिंग", "फर्जी लिंक",
        ],
        "social": [
            "facebook", "instagram", "whatsapp", "social media", "telegram",
            "twitter", "snapchat", "sextortion", "fake profile",
            "सोशल मीडिया", "फेसबुक", "इंस्टाग्राम", "व्हाट्सएप", "टेलीग्राम",
        ],
        "job_invest": [
            "job offer", "job scam", "investment", "trading", "stock tips",
            "part time job", "work from home", "crypto", "bitcoin",
            "नौकरी", "नौकरी का झांसा", "निवेश", "ट्रेडिंग", "क्रिप्टो",
        ],
    },
    "incident_when": {
        "h24": [
            "today", "yesterday", "last 24 hours", "just now", "hours ago",
            "this morning", "tonight", "few hours",
            "आज", "कल", "अभी", "पिछले 24 घंटे",
        ],
        "d3": [
            "2 days ago", "3 days ago", "one to three days", "a few days ago",
            "couple of days", "two days", "three days",
            "दो दिन", "तीन दिन", "कुछ दिन पहले",
        ],
        "d30": [
            "last week", "last month", "one month ago", "weeks ago",
            "two weeks", "3 weeks", "couple of weeks",
            "पिछले हफ्ते", "पिछले महीने", "कुछ हफ्ते पहले",
        ],
        "m6": [
            "2 months ago", "6 months ago", "few months ago", "this year",
            "couple of months", "three months",
            "कुछ महीने पहले", "इस साल",
        ],
        "older": [
            "last year", "years ago", "many years", "long time ago",
            "पिछले साल", "कई साल पहले",
        ],
    },
    "first_contact": {
        "bank": [
            "called bank", "contacted bank", "told bank", "informed bank",
            "went to bank", "bank branch",
            "बैंक गया", "बैंक को बताया", "बैंक से संपर्क",
        ],
        "helpline": [
            "1930", "cyber helpline", "helpline", "called 1930",
            "हेल्पलाइन", "1930 पर कॉल",
        ],
        "portal": [
            "cybercrime.gov.in", "online portal", "filed online",
            "complaint online", "website",
            "पोर्टल", "ऑनलाइन शिकायत", "वेबसाइट",
        ],
        "police": [
            "police station", "went to police", "filed fir", "police thana",
            "थाना", "पुलिस स्टेशन", "पुलिस के पास",
        ],
        "family": [
            "told family", "asked friends", "family helped", "told my son",
            "told my daughter", "asked my brother", "asked my wife",
            "परिवार", "दोस्तों को बताया", "घरवालों को बताया",
        ],
        "none": [
            "did not tell anyone", "no one", "did not contact", "no help",
            "किसी को नहीं बताया", "किसी से संपर्क नहीं",
        ],
    },
    "police_approached": {
        "yes": [
            "went to police", "filed fir", "visited police station",
            "reported to police", "police complaint",
            "पुलिस के पास गया", "पुलिस को बताया", "एफआईआर",
        ],
        "no": [
            "did not go to police", "never went to police", "no police",
            "पुलिस के पास नहीं गया", "पुलिस को नहीं बताया",
        ],
    },
    "reported": {
        "yes": [
            "reported", "filed complaint", "complained", "registered fir",
            "शिकायत की", "शिकायत दर्ज",
        ],
        "no": [
            "did not report", "not reported", "no complaint", "never filed",
            "शिकायत नहीं की", "रिपोर्ट नहीं",
        ],
    },
    "money_lost": {
        "yes": [
            "money", "loss", "lost", "rupees", "rs", "amount", "₹",
            "पैसे गए", "नुकसान", "रुपये",
        ],
        "no": [
            "no money", "no loss", "did not lose", "no financial",
            "पैसे नहीं गए", "कोई नुकसान नहीं",
        ],
    },
}

# Fields that may be auto-filled from the description.
# Any key not in this list is never filled by the AI.
EXTRACT_FIELDS = list(AI_FIELDS.keys())

# ---------------------------------------------------------------------------
# AI_CHOICES — descriptions used by /api/ai/interpret to decide which
# option a single free answer corresponds to.
# ---------------------------------------------------------------------------
AI_CHOICES = {
    "age_band": {
        "u18": ["below 18", "under 18", "teenager", "child", "17 or less"],
        "18_25": ["18 to 25", "18-25", "young", "college", "early twenties"],
        "26_40": ["26 to 40", "26-40", "adult", "working professional"],
        "41_60": ["41 to 60", "41-60", "middle aged", "middle-aged"],
        "60p": ["above 60", "60 plus", "senior citizen", "elderly", "old age"],
    },
    "digital_literacy": {
        "high": ["very comfortable", "expert", "daily user", "advanced user"],
        "some": ["somewhat comfortable", "average", "sometimes use", "okay with"],
        "low": ["not comfortable", "beginner", "rarely use", "new to"],
    },
    "access_problem": {
        "none": ["no problem", "fine", "easy", "smooth"],
        "noconnect": ["call did not connect", "could not reach", "line busy"],
        "wait": ["waited too long", "long queue", "long wait"],
        "language": ["language problem", "did not understand language"],
        "portal": ["website error", "portal not working", "site down"],
        "nowhere": ["did not know where", "no idea where", "did not know how"],
        "other": ["other problem", "other issue"],
    },
    "fir_status": {
        "yes": ["fir registered", "fir filed", "fir done", "yes fir"],
        "no": ["no fir", "fir not registered", "not filed"],
        "pending": ["still in process", "fir pending", "in progress"],
        "unknown": ["not told", "do not know", "don't know", "unsure"],
    },
    "fir_problem": {
        "none": ["no problem", "smooth", "fine"],
        "delay": ["long delay", "waited days", "took days"],
        "documents": ["too many documents", "asked for documents", "paperwork"],
        "visits": ["visit again", "repeated visits", "come back"],
        "money": ["asked for money", "bribe", "demanded money"],
        "rude": ["rude", "blaming", "misbehaved", "harsh"],
        "other": ["other issue", "other problem"],
    },
    "bank_freeze": {
        "fz_hours": ["frozen within hours", "same day freeze", "quickly frozen"],
        "fz_days": ["frozen after days", "frozen late", "days later"],
        "fz_no": ["not frozen", "did not freeze"],
        "fz_unknown": ["not told", "do not know", "unsure"],
    },
    "bank_response": {
        "good": ["helpful", "quick", "cooperative", "fast"],
        "slow": ["slow", "delayed", "took time"],
        "none": ["no response", "silent", "no reply"],
        "refused": ["refused", "denied", "said no"],
    },
    "platform_action": {
        "done": ["blocked", "took action", "removed", "acted"],
        "noresp": ["no response", "ignored", "did nothing"],
        "notasked": ["did not ask", "no complaint to platform", "never asked"],
    },
    "officer_responsive": {
        "quick": ["quick", "responded fast", "prompt", "immediately"],
        "late": ["late", "slow response", "after long time"],
        "none": ["no response", "no reply"],
        "never": ["did not ask", "no officer", "never contacted"],
    },
    "refund_delay": {
        "w1": ["within a week", "one week", "week"],
        "w4": ["weeks", "two weeks", "four weeks", "couple of weeks"],
        "m1": ["more than a month", "over a month", "month"],
        "wait": ["still waiting", "pending", "not received"],
    },
    "impact": {
        "none": ["not much", "no impact", "fine"],
        "stress": ["stress", "worried", "cannot sleep", "anxiety", "tension"],
        "workfamily": ["work problem", "family problem", "lost job", "family issues"],
        "stigma": ["embarrassed", "shame", "fear of people", "society"],
        "other": ["other impact", "other"],
    },
    "payment_method": {
        "upi": ["upi", "gpay", "google pay", "phonepe", "paytm"],
        "bank_transfer": ["bank transfer", "neft", "rtgs", "imps", "net banking"],
        "card": ["credit card", "debit card", "card"],
        "wallet": ["wallet", "amazon pay", "paytm wallet"],
        "other": ["other method", "other"],
    },
    "platform": {
        "whatsapp": ["whatsapp", "wa"],
        "call": ["call", "phone call", "voice call"],
        "sms": ["sms", "text message"],
        "website": ["website", "site", "web"],
        "social": ["social media", "facebook", "instagram", "twitter", "telegram"],
        "email": ["email", "mail"],
        "other": ["other"],
    },
}

# Phrases that mean "skip this question" when spoken as the answer.
SKIP_PHRASES = [
    "skip", "next", "pass", "don't know", "dont know", "no idea",
    "not sure", "unsure", "nothing", "n/a", "na",
]


# ---------------------------------------------------------------------------
# Internals
# ---------------------------------------------------------------------------
def _norm(s):
    """Lowercase, strip punctuation, collapse whitespace."""
    s = str(s).lower()
    s = re.sub(r"[^\w\s]", " ", s, flags=re.UNICODE)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _contains(haystack, phrase):
    """True if `phrase` appears as a whole-word phrase inside `haystack`."""
    if not phrase:
        return False
    h = " " + _norm(haystack) + " "
    p = " " + _norm(phrase) + " "
    return p in h


def _first_match(text, mapping):
    """Return the first value in `mapping` any of whose phrases is in `text`."""
    for value, phrases in mapping.items():
        for p in phrases:
            if _contains(text, p):
                return value
    return None


# ---------------------------------------------------------------------------
# Public API — called by app.py
# ---------------------------------------------------------------------------
def extract(text):
    """
    Scan a free-text description and return {field: value} for every
    field whose keyword is found. Returns {} for short or empty text.

    Example:
        extract("My UPI was hacked on GPay yesterday")
        -> {"fraud_type": "upi", "incident_when": "h24"}

    Skipping a question is never done here; the frontend decides which
    returned keys to accept.
    """
    if not text or len(text) < 8:
        return {}
    out = {}
    for field in EXTRACT_FIELDS:
        val = _first_match(text, AI_FIELDS[field])
        if val:
            out[field] = val
    return out


def interpret(field, text):
    """
    Decide which option key a single free answer corresponds to.

    Returns:
      "skip"       – the user said skip / don't know
      "<option>"   – a valid option key for that field
      None         – no confident match (frontend will retry)
    """
    if not text:
        return None
    t = str(text).strip().lower()
    # Exact option key
    if field in AI_CHOICES and t in AI_CHOICES[field]:
        return t
    # Skip words
    if any(_contains(text, s) for s in SKIP_PHRASES):
        return "skip"
    # Keyword match
    if field in AI_CHOICES:
        return _first_match(text, AI_CHOICES[field])
    return None