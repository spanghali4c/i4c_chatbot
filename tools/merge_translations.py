
"""
Merges all language translations from lang_packs_all.json
into translations_cache.json.

Keep this file, texts_en.json and lang_packs_all.json
in the project folder next to app.py.

Run:
    python merge_translations.py
"""

import json
import os
import re
import glob

HERE = os.path.dirname(os.path.abspath(__file__))

CACHE = os.path.join(HERE, "translations_cache.json")
ENGLISH_FILE = os.path.join(HERE, "texts_en.json")
COMBINED_FILE = os.path.join(HERE, "lang_packs_all.json")

VALID = {
    "as", "brx", "doi", "kok", "ks",
    "mai", "ml", "mni", "ne", "or",
    "pa", "sa", "sat", "sd", "ur"
}


def read(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def merge_language(code, pack, en, cache):

    if code not in VALID:
        print("SKIPPED:", code, "- unsupported language")
        return

    if not isinstance(pack, dict):
        print("SKIPPED:", code, "- invalid JSON structure")
        return

    missing = [
        key for key in en
        if not str(pack.get(key, "")).strip()
    ]

    if missing:
        print("SKIPPED:", code, "- missing keys:", missing)
        return

    mapping = {}

    for key, english in en.items():

        translation = str(pack[key])

        if english.endswith(" ") and not translation.endswith(" "):
            translation += " "

        mapping[english] = translation

    cache[code] = mapping

    print("MERGED:", code, "-", len(mapping), "translations")


# --------------------------------------------------
# LOAD ENGLISH SOURCE
# --------------------------------------------------

en = json.loads(read(ENGLISH_FILE))

print("English texts:", len(en))


# --------------------------------------------------
# CHECK ENGLISH TEXTS AGAINST PROJECT FILES
# --------------------------------------------------

src = ""

for name in ("static/data.js", "static/script.js"):

    path = os.path.join(HERE, name)

    if os.path.exists(path):
        src += read(path)

if src:

    bad = [
        key for key, value in en.items()
        if value.replace("\n", "\\n") not in src
    ]

    if bad:
        print(
            "WARNING: English texts not found "
            "in data.js / script.js:",
            bad
        )
    else:
        print("OK: English texts match project files")

else:
    print("NOTE: Source text check skipped")


# --------------------------------------------------
# LOAD EXISTING TRANSLATION CACHE
# --------------------------------------------------

try:
    cache = json.loads(read(CACHE))

    if not isinstance(cache, dict):
        cache = {}

except (OSError, ValueError):
    cache = {}


# --------------------------------------------------
# LOAD ONE COMBINED LANGUAGE FILE
# --------------------------------------------------

if os.path.exists(COMBINED_FILE):

    print("\nReading combined language file...")

    all_languages = json.loads(read(COMBINED_FILE))

    if not isinstance(all_languages, dict):
        raise ValueError(
            "lang_packs_all.json must contain a JSON object"
        )

    for code, pack in all_languages.items():

        merge_language(code, pack, en, cache)

else:
    print("\nCombined file not found:", COMBINED_FILE)


# --------------------------------------------------
# OPTIONAL: SUPPORT OLD INDIVIDUAL LANGUAGE FILES
# --------------------------------------------------

old_packs = sorted(
    glob.glob(os.path.join(HERE, "lang_pack_*.json"))
)

for path in old_packs:

    filename = os.path.basename(path)

    match = re.match(r"lang_pack_(.+)\.json$", filename)

    if not match:
        continue

    code = match.group(1)

    if code not in VALID:
        continue

    print("\nReading old language file:", filename)

    pack = json.loads(read(path))

    merge_language(code, pack, en, cache)


# --------------------------------------------------
# SAVE FINAL TRANSLATION CACHE
# --------------------------------------------------

with open(CACHE, "w", encoding="utf-8") as f:

    json.dump(
        cache,
        f,
        ensure_ascii=False
    )

print("\n--------------------------------")
print("DONE!")
print("Languages in translations_cache.json:")
print(", ".join(sorted(cache)))
print("--------------------------------")
