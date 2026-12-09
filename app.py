import hashlib
import json
import os
import threading
import time
from collections import Counter
from contextlib import contextmanager
from datetime import datetime

import psycopg2
import psycopg2.extras
from deep_translator import GoogleTranslator
from flask import Flask, jsonify, render_template, request, send_file
from gtts import gTTS
from gtts.lang import tts_langs

app = Flask(__name__)

# Database address comes from an environment variable (never written in code)
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL environment variable is not set.")

CACHE_FILE = "translations_cache.json"
TTS_DIR = "tts_cache"
MASK_NAMES = True   # True = names shown partly hidden (Ra***) in the dashboard table

os.makedirs(TTS_DIR, exist_ok=True)

# ---------- allowed answer values (what the chatbot is allowed to save) ----------
FRAUD_KEYS = {"upi", "digital_arrest", "phishing", "social", "job_invest", "other"}
HOURS_KEYS = {"within_1h", "1_24h", "over_24h"}
RECOVER_KEYS = {"yes", "partial", "no", "pending"}

YN_KEYS = ["contacted_first", "money_lost", "bank_contacted", "reported", "ack_received",
           "update_received", "guidance_proper", "info_clear", "knew_where", "language_difficulty",
           "accessible", "taken_seriously", "recommend", "want_guidance"]

ALLOWED = {                                   # saved inside the "extra" column
    "platform": {"whatsapp", "call", "sms", "website", "social", "email", "other"},
    "shared_info": {"yes", "no", "na"},
    "loss_amount": {"lt1k", "1k_10k", "10k_1l", "1l_10l", "gt10l"},
    "payment_method": {"upi", "bank_transfer", "card", "wallet", "other"},
    "complaint_ease": {"easy", "moderate", "difficult"},
    "satisfaction": {"1", "2", "3", "4", "5"},
}
for _k in YN_KEYS:
    if _k != "reported":                      # "reported" has its own column
        ALLOWED[_k] = {"yes", "no"}

TEXT_KEYS = ["difficulties", "improvements"]

COUNT_KEYS = ["platform", "shared_info", "loss_amount", "payment_method", "hours_to_report",
              "recovered", "complaint_ease", "satisfaction"] + YN_KEYS

# Demo numbers: shown ONLY until the first real feedback is submitted
SAMPLE = {
    "sample": True, "total": 0, "recovered_pct": 0, "within_1h_pct": 0,
    "states": [
        {"name": "Maharashtra", "count": 120}, {"name": "Uttar Pradesh", "count": 110},
        {"name": "Karnataka", "count": 95}, {"name": "Delhi", "count": 88},
        {"name": "Telangana", "count": 80}, {"name": "Rajasthan", "count": 70},
        {"name": "Gujarat", "count": 66}, {"name": "Tamil Nadu", "count": 60},
        {"name": "West Bengal", "count": 52}, {"name": "Haryana", "count": 48},
    ],
    "types": [
        {"key": "upi", "count": 210}, {"key": "digital_arrest", "count": 140},
        {"key": "phishing", "count": 150}, {"key": "social", "count": 90},
        {"key": "job_invest", "count": 120}, {"key": "other", "count": 40},
    ],
    "counts": {}, "rows": [],
}

# ---------- translation (languages that have no hand-written texts in data.js) ----------
# our language code -> Google Translate code
GT_CODES = {"as": "as", "brx": "brx", "doi": "doi", "kok": "gom", "ks": "ks", "mai": "mai",
            "ml": "ml", "mni": "mni-mtei", "ne": "ne", "or": "or", "pa": "pa", "sa": "sa",
            "sat": "sat", "sd": "sd", "ur": "ur"}
# if Google cannot translate a language, use the closest language that it can
FALLBACK = {"ks": ["ur"], "brx": ["hi"], "doi": ["hi"], "mai": ["hi"], "sat": ["hi"],
            "mni": ["bn"], "sa": ["hi"], "kok": ["mr"], "sd": ["ur"],
            "as": ["bn"], "ne": ["hi"]}
CACHE_LOCK = threading.Lock()


def load_cache():
    try:
        with open(CACHE_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _tr_one(tr, text):
    """Translate one text; retries with waiting (Google blocks fast repeated requests)."""
    for attempt in range(4):
        try:
            res = tr.translate(text)
            if res:
                return res
        except Exception as e:
            app.logger.warning("retry %d for %r: %s", attempt + 1, text[:30], e)
        time.sleep(2 * (attempt + 1))
    raise RuntimeError("translation blocked or failed")


def translate_texts(lang, texts):
    """Returns (translated_list, failed). Only REAL translations are saved; progress is kept."""
    failed = False
    with CACHE_LOCK:
        cache = load_cache()
        store = cache.setdefault(lang, {})
        # self-heal: a language that is mostly English was saved by an old failed run
        if store and sum(1 for k, v in store.items() if v != k) < len(store) * 0.5:
            store.clear()
        missing = [t for t in dict.fromkeys(texts) if t not in store]
        if missing:
            codes = [GT_CODES.get(lang, lang)] + [GT_CODES.get(x, x) for x in FALLBACK.get(lang, [])]
            for code in codes:
                try:
                    tr = GoogleTranslator(source="en", target=code)
                except Exception as e:                # language not known to the library: next code
                    app.logger.warning("translate %s->%s unsupported: %s", lang, code, e)
                    continue
                try:
                    for src in missing:
                        if src not in store:
                            store[src] = _tr_one(tr, src)
                            time.sleep(0.15)          # be gentle with Google
                except Exception as e:                # blocked half way: keep progress, retry later
                    app.logger.warning("translate %s->%s stopped: %s", lang, code, e)
                break
            failed = any(t not in store for t in missing)
            try:
                with open(CACHE_FILE, "w", encoding="utf-8") as f:
                    json.dump(cache, f, ensure_ascii=False)
            except OSError as e:
                app.logger.warning("could not write cache: %s", e)
        return [store.get(t, t) for t in texts], failed


# ---------- robot voice (server side text-to-speech) ----------
# our language -> gTTS voices in order of preference (the first one gTTS supports is used)
TTS_MAP = {
    "en": ["en"], "as": ["as", "bn"], "bn": ["bn"], "brx": ["hi"], "doi": ["hi"],
    "gu": ["gu"], "hi": ["hi"], "kn": ["kn"], "ks": ["ur"], "kok": ["mr", "hi"],
    "mai": ["hi"], "ml": ["ml"], "mni": [], "mr": ["mr"], "ne": ["ne", "hi"],
    "or": ["or"], "pa": ["pa"], "sa": ["hi"], "sat": [], "sd": ["sd", "ur"],
    "ta": ["ta"], "te": ["te"], "ur": ["ur"],
}


def tts_code(lang):
    sup = tts_langs()
    return next((c for c in TTS_MAP.get(lang, []) if c in sup), None)


# ---------- database (PostgreSQL) ----------
@contextmanager
def get_db():
    conn = psycopg2.connect(DATABASE_URL)
    try:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        yield cur
        conn.commit()
    finally:
        conn.close()


def rows(c, sql):
    c.execute(sql)
    return c.fetchall()


def scalar(c, sql):
    c.execute(sql)
    return list(c.fetchone().values())[0]


def init_db():
    with get_db() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS feedback (
            id SERIAL PRIMARY KEY, created_at TEXT, mode TEXT, lang TEXT,
            name TEXT, state TEXT, fraud_type TEXT, incident_time TEXT,
            details TEXT, reported TEXT, hours_to_report TEXT,
            recovered TEXT, extra TEXT)""")

def rows(c, sql):
    c.execute(sql)
    return c.fetchall()


def scalar(c, sql):
    c.execute(sql)
    return list(c.fetchone().values())[0]


def init_db():
    with get_db() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS feedback (
            id SERIAL PRIMARY KEY,
            created_at TEXT, mode TEXT, lang TEXT, name TEXT, state TEXT,
            fraud_type TEXT, incident_time TEXT, details TEXT, reported TEXT,
            hours_to_report TEXT, recovered TEXT, extra TEXT)""")


init_db()


def pick(a, key, allowed, default):
    v = str(a.get(key, ""))
    return v if v in allowed else default


def mask_name(n):
    n = (n or "").strip()
    if not MASK_NAMES:
        return n
    return " ".join(w[:2] + "*" * (len(w) - 2) if len(w) > 2 else w for w in n.split())


def full_answers(r):
    try:
        a = json.loads(r["extra"] or "{}")
    except ValueError:
        a = {}
    for k in ("name", "state", "fraud_type", "incident_time", "details",
              "reported", "hours_to_report", "recovered"):
        a[k] = r[k]
    return a


# ---------- pages and API ----------
@app.route("/")
def home():
    return render_template("index.html")


@app.route("/api/translate", methods=["POST"])
def translate_api():
    data = request.get_json(silent=True) or {}
    lang = str(data.get("lang", ""))
    texts = data.get("texts", [])
    if lang not in GT_CODES:
        return jsonify(ok=False, error="unsupported language"), 400
    if (not isinstance(texts, list) or len(texts) > 1000
            or not all(isinstance(t, str) and len(t) <= 600 for t in texts)):
        return jsonify(ok=False, error="bad texts"), 400
    try:
        out, failed = translate_texts(lang, texts)
        return jsonify(ok=True, texts=out, partial=failed)
    except Exception as e:
        app.logger.error("translate failed: %s", e)
        return jsonify(ok=False, error="translation failed"), 502


@app.route("/api/voices")
def voices_api():
    """Which language has a server voice (value = gTTS code used, or null)."""
    return jsonify({l: tts_code(l) for l in TTS_MAP})


@app.route("/api/tts")
def tts_api():
    lang = request.args.get("lang", "")
    text = (request.args.get("text") or "").strip()
    if lang not in TTS_MAP or not text or len(text) > 600:
        return ("", 400)
    code = tts_code(lang)
    if not code:
        return ("", 204)                          # no server voice for this language
    key = hashlib.sha1("{}|{}".format(code, text).encode("utf-8")).hexdigest()
    path = os.path.join(TTS_DIR, key + ".mp3")
    if not os.path.exists(path):
        try:
            kw = {"tld": "co.in"} if code == "en" else {}
            gTTS(text=text, lang=code, **kw).save(path)
        except Exception as e:
            app.logger.warning("tts %s failed: %s", code, e)
            return ("", 204)
    return send_file(path, mimetype="audio/mpeg")


@app.route("/api/submit", methods=["POST"])
def submit():
    data = request.get_json(silent=True) or {}
    a = data.get("answers", {})
    for k in ("name", "state", "fraud_type", "details"):
        if not str(a.get(k, "")).strip():
            return jsonify(ok=False, error=k + " missing"), 400

    fraud = pick(a, "fraud_type", FRAUD_KEYS, "other")
    reported = "yes" if a.get("reported") == "yes" else "no"
    hours = pick(a, "hours_to_report", HOURS_KEYS, "na")
    recovered = pick(a, "recovered", RECOVER_KEYS, "na")

    extra = {}
    for k, allowed in ALLOWED.items():
        v = str(a.get(k, ""))
        if v in allowed:
            extra[k] = v
    for k in TEXT_KEYS:
        text = str(a.get(k, "")).strip()
        if text:
            extra[k] = text[:1000]

    now = datetime.now()
    with get_db() as c:
        c.execute(
            """INSERT INTO feedback
               (created_at, mode, lang, name, state, fraud_type, incident_time,
                details, reported, hours_to_report, recovered, extra)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (now.isoformat(timespec="seconds"),
             str(data.get("mode", "text"))[:10],
             str(data.get("lang", "en"))[:8],
             str(a["name"]).strip()[:80],
             str(a["state"])[:60],
             fraud,
             str(a.get("incident_time", ""))[:200],
             str(a["details"]).strip()[:2000],
             reported, hours, recovered,
             json.dumps(extra, ensure_ascii=False)))
        new_id = c.fetchone()["id"]
        ref = "I4C-{}-{:06d}".format(now.year, new_id)
        return jsonify(ok=True, id=new_id, ref=ref)


@app.route("/api/stats")
def stats():
    with get_db() as c:
        total = scalar(c, "SELECT COUNT(*) FROM feedback")
        if total == 0:
            return jsonify(SAMPLE)

        states = [{"name": r["state"], "count": r["n"]} for r in rows(c,
            "SELECT state, COUNT(*) AS n FROM feedback GROUP BY state ORDER BY n DESC LIMIT 10")]
        types = [{"key": r["fraud_type"], "count": r["n"]} for r in rows(c,
            "SELECT fraud_type, COUNT(*) AS n FROM feedback GROUP BY fraud_type ORDER BY n DESC")]
        rec = scalar(c, "SELECT COUNT(*) FROM feedback WHERE recovered IN ('yes','partial')")
        rec_all = scalar(c, "SELECT COUNT(*) FROM feedback WHERE recovered IN ('yes','partial','no','pending')")
        rep = scalar(c, "SELECT COUNT(*) FROM feedback WHERE reported='yes'")
        fast = scalar(c, "SELECT COUNT(*) FROM feedback WHERE hours_to_report='within_1h'")
        counts = {k: Counter() for k in COUNT_KEYS}
        out_rows = []
        for r in rows(c, """SELECT id, created_at, name, state, fraud_type, incident_time, details,
                                   reported, hours_to_report, recovered, extra
                            FROM feedback ORDER BY id DESC LIMIT 1000"""):
            a = full_answers(r)
            for k in COUNT_KEYS:
                v = a.get(k)
                if v and v != "na":
                    counts[k][v] += 1
            name = mask_name(r["name"])
            a["name"] = name
            out_rows.append({"ref": "I4C-{}-{:06d}".format((r["created_at"] or "")[:4], r["id"]),
                             "name": name,
                             "date": (r["created_at"] or "").replace("T", " ")[:16],
                             "a": a})

    return jsonify(sample=False, total=total,
                   recovered_pct=round(rec * 100 / rec_all) if rec_all else 0,
                   within_1h_pct=round(fast * 100 / rep) if rep else 0,
                   states=states, types=types,
                   counts={k: dict(v) for k, v in counts.items()},
                   rows=out_rows)


if __name__ == "__main__":
    app.run()