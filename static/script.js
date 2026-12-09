/* =====================================================================
   I4C Citizen Feedback Chatbot  -  static/script.js   (logic only)
   Languages, questions and option texts are in static/data.js
   Everything is inside one function, so names can never clash with data.js
   ===================================================================== */
(function () {

/* ---------- 0. SAFETY CHECK ---------- */
if (typeof LC === "undefined" || typeof QDEF === "undefined" || typeof I18N === "undefined") {
  if (window.__fatal) window.__fatal("static/data.js was not loaded or is incomplete. " +
    "It must be in the static folder next to script.js.");
  return;
}

/* ---------- 1. LANGUAGES (English + 22 scheduled languages) ----------
   speech = browser speech-recognition tags in order of preference. Languages with no
   recognition engine in browsers use the closest language; [] = text only.
   (The robot's SPOKEN voice comes from the server: /api/tts)             */
const LANG_LIST = [
  {code:"en",  name:"English",    en:"English",    speech:["en-IN","en-US"]},
  {code:"as",  name:"অসমীয়া",     en:"Assamese",   speech:["as-IN","bn-IN"]},
  {code:"bn",  name:"বাংলা",       en:"Bengali",    speech:["bn-IN","bn-BD"]},
  {code:"brx", name:"बर'",        en:"Bodo",       speech:["hi-IN"]},
  {code:"doi", name:"डोगरी",       en:"Dogri",      speech:["hi-IN"]},
  {code:"gu",  name:"ગુજરાતી",     en:"Gujarati",   speech:["gu-IN"]},
  {code:"hi",  name:"हिन्दी",       en:"Hindi",      speech:["hi-IN"]},
  {code:"kn",  name:"ಕನ್ನಡ",       en:"Kannada",    speech:["kn-IN"]},
  {code:"ks",  name:"کٲشُر",       en:"Kashmiri",   speech:["ur-IN","ur-PK"]},
  {code:"kok", name:"कोंकणी",      en:"Konkani",    speech:["mr-IN","hi-IN"]},
  {code:"mai", name:"मैथिली",      en:"Maithili",   speech:["hi-IN"]},
  {code:"ml",  name:"മലയാളം",     en:"Malayalam",  speech:["ml-IN"]},
  {code:"mni", name:"ꯃꯤꯇꯩꯂꯣꯟ",   en:"Meiteilon (Manipuri)", speech:[]},
  {code:"mr",  name:"मराठी",       en:"Marathi",    speech:["mr-IN"]},
  {code:"ne",  name:"नेपाली",      en:"Nepali",     speech:["ne-NP","hi-IN"]},
  {code:"or",  name:"ଓଡ଼ିଆ",       en:"Odia",       speech:["or-IN"]},
  {code:"pa",  name:"ਪੰਜਾਬੀ",      en:"Punjabi",    speech:["pa-IN","pa-Guru-IN"]},
  {code:"sa",  name:"संस्कृतम्",     en:"Sanskrit",   speech:["hi-IN"]},
  {code:"sat", name:"ᱥᱟᱱᱛᱟᱲᱤ",    en:"Santali",    speech:[]},
  {code:"sd",  name:"سنڌي",       en:"Sindhi",     speech:["sd-IN","ur-IN"]},
  {code:"ta",  name:"தமிழ்",       en:"Tamil",      speech:["ta-IN"]},
  {code:"te",  name:"తెలుగు",      en:"Telugu",     speech:["te-IN"]},
  {code:"ur",  name:"اردو",        en:"Urdu",       speech:["ur-IN","ur-PK"]}
];
const LANG_CFG = Object.fromEntries(LANG_LIST.map(l => [l.code, l]));

/* extra screen texts (English; other languages are translated automatically) */
Object.assign(I18N.en, {
  loading_lang: "Loading language...",
  lang_fail: "Could not load this language. Please check the internet connection and try again.",
  no_voice_lang: "Voice is not available for this language on this device. Please answer by typing.",
  mic_denied: "Microphone permission is blocked. Please allow the microphone, or answer by typing.",
  retry_btn: "Try again"
});

/* ---------- 2. STATE ---------- */
const $ = id => document.getElementById(id);
const chatBox = $("chatBox"), input = $("userInput"), sendBtn = $("sendBtn");
let lang = "en", mode = null, step = -1, answers = {}, currentPage = "chat";
let statsData = null, chartState = null, chartType = null, chartYN = null;
const extraCharts = {};
const STATE_TR = {};                                   // translated state names for new languages
const loaded = new Set(LC);                            // languages whose texts are ready
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

const T  = k => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
const tx = o => (o && (o[lang] || o.en)) || "";        // text of a {en,hi,...} object in current language

/* ---------- 3. AUTOMATIC TRANSLATION (languages without hand-written texts) ---------- */
const isSame = o => LC.every(c => o[c] === o.en);      // e.g. "WhatsApp", "UPI", digits: never translated
function textObjs() {
  const s = new Set();
  [FRAUD, YESNO, [NA], PLATFORM, AMOUNT, PAYMENT, HOURS, RECOVER, EASE, SAT, [OTHER]]
    .forEach(a => a.forEach(o => s.add(o)));
  Object.values(QDEF).forEach(q => s.add(q.q));
  Object.values(LBL).forEach(o => s.add(o));
  s.add(NOVOICE);
  return s;
}
function englishTexts() {
  const out = new Set();
  textObjs().forEach(o => { if (!isSame(o)) out.add(o.en); });
  Object.values(I18N.en).forEach(v => out.add(v));
  STATES.forEach(s => out.add(s[0]));
  return [...out];
}
function applyTranslation(code, map) {
  textObjs().forEach(o => { o[code] = isSame(o) ? o.en : (map[o.en] || o.en); });
  I18N[code] = {};
  Object.keys(I18N.en).forEach(k => { I18N[code][k] = map[I18N.en[k]] || I18N.en[k]; });
  STATE_TR[code] = Object.fromEntries(STATES.map(s => [s[0], map[s[0]] || s[0]]));
}
/* returns true = ready, "partial" = English shown (will retry next time), false = failed */
// async function ensureLang(code) {
//   if (loaded.has(code)) return true;
//   const key = "i4c_tr_v2_" + code;                     // v2: ignores old English-fallback caches
//   try {
//     const c = localStorage.getItem(key);
//     if (c) { applyTranslation(code, JSON.parse(c)); loaded.add(code); return true; }
//   } catch (e) { /* ignore */ }
//   try {
//     const texts = englishTexts();
//     const r = await fetch("/api/translate", {
//       method: "POST", headers: {"Content-Type": "application/json"},
//       body: JSON.stringify({lang: code, texts})
//     });
//     if (!r.ok) throw new Error("translate API error");
//     const j = await r.json();
//     if (!j.ok) throw new Error(j.error || "translate failed");
//     const map = Object.fromEntries(texts.map((t, i) => [t, j.texts[i]]));
//     applyTranslation(code, map);
//     if (j.partial) return "partial";                   // English shown; translation is retried next time
//     loaded.add(code);
//     try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) { /* ignore */ }
//     return true;
//   } catch (e) {
//     console.warn("Translation failed for", code);
//     return false;
//   }
// }

async function ensureLang(code) {
  if (loaded.has(code)) return true;
  const key = "i4c_tr_v3_" + code;
  try {
    const c = localStorage.getItem(key);
    if (c) { applyTranslation(code, JSON.parse(c)); loaded.add(code); return true; }
  } catch (e) { /* ignore */ }
  try {
    const texts = englishTexts();
    const r = await fetch("/api/translate", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({lang: code, texts})
    });
    if (!r.ok) throw new Error("translate API error");
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "translate failed");
    const map = Object.fromEntries(texts.map((t, i) => [t, j.texts[i]]));
    applyTranslation(code, map);
    const changed = texts.filter(t => map[t] !== t).length;
    if (j.partial || changed < texts.length * 0.4) {      // still mostly English = not ready
      console.warn("Incomplete translation for", code, changed + "/" + texts.length);
      return "partial";
    }
    loaded.add(code);
    try { localStorage.setItem(key, JSON.stringify(map)); } catch (e) { /* ignore */ }
    return true;
  } catch (e) {
    console.warn("Translation failed for", code, e);
    return false;
  }
}

/* ---------- 4. HELPERS ---------- */
// makes spelling comparable and turns digits of any Indian script (and Arabic) into 0-9
const ZEROS = [0x660, 0x6F0, 0x966, 0x9E6, 0xA66, 0xAE6, 0xB66, 0xBE6, 0xC66, 0xCE6, 0xD66, 0xABF0, 0x1C50];
const norm = s => String(s).normalize("NFC").toLowerCase().replace(/\p{Nd}/gu, ch => {
  const c = ch.codePointAt(0), z = ZEROS.find(z => c >= z && c < z + 10);
  return z === undefined ? ch : String(c - z);
});
const isAscii = k => /^[a-z0-9 ]+$/.test(k);
const hit = (text, kw) => {
  const t = norm(text), k = norm(kw);
  return isAscii(k) ? new RegExp("\\b" + k + "\\b").test(t) : t.includes(k);
};
const labelsOf = o => [...new Set([o.en, o[lang], ...LC.map(c => o[c])].filter(Boolean).map(norm))];

function matchOption(options, text) {
  const t = norm(text).trim();
  if (!t) return null;
  const sorted = [...options].sort((a, b) => (b.p || 0) - (a.p || 0));
  return sorted.find(o =>
    o.kw.some(k => hit(text, k)) ||
    labelsOf(o).some(l => l === t || hit(t, l) || (t.length >= 3 && !isAscii(l) && l.includes(t)))
  ) || null;
}
const stateNames = s => [...s, ...Object.values(STATE_TR).map(m => m[s[0]]).filter(Boolean)];
function findState(text) {
  const t = norm(text);
  let best = null, len = 0;
  STATES.forEach(s => stateNames(s).forEach(n => {
    const nn = norm(n);
    if (t.includes(nn) && nn.length > len) { best = s; len = nn.length; }
  }));
  return best;
}
function stateName(s) {
  const i = LC.indexOf(lang);
  return i >= 0 ? s[i] : ((STATE_TR[lang] && STATE_TR[lang][s[0]]) || s[0]);
}
const stateLabel = n => { const s = STATES.find(x => x[0] === n); return s ? stateName(s) : n; };
const fraudLabel = k => { const f = FRAUD.find(x => x.key === k); return f ? tx(f) : k; };

const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g,
  c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// rating answers like "4", "four", "चार"
function numberOption(options, text) {
  if (!options.length || options[0].num === undefined) return null;
  const m = norm(text).match(/\d+/);
  return m ? options.find(o => o.num === parseInt(m[0], 10)) || null : null;
}
// money answers like "5000", "50 thousand", "2 lakh", "२ लाख"
const MUL = [
 [1e7, ["crore","करोड़","करोड","কোটি","கோடி","కోటి","કરોડ","ಕೋಟಿ"]],
 [1e5, ["lakh","lac","लाख","লক্ষ","লাখ","லட்சம்","లక్ష","લાખ","ಲಕ್ಷ"]],
 [1e3, ["thousand","हजार","हज़ार","হাজার","ஆயிரம்","వెయ్యి","వేయి","હજાર","ಸಾವಿರ"]]
];
function amountOption(options, text) {
  const t = norm(text).replace(/,/g, "");
  const m = t.match(/\d+(\.\d+)?/);
  if (!m) return null;
  let v = parseFloat(m[0]);
  const mul = MUL.find(([, words]) => words.some(w => t.includes(norm(w))));
  if (mul) v *= mul[0];
  const k = v < 1000 ? "lt1k" : v <= 10000 ? "1k_10k" : v <= 100000 ? "10k_1l" : v <= 1000000 ? "1l_10l" : "gt10l";
  return options.find(o => o.key === k);
}
// one place that turns typed / spoken text into an answer: {key, label} or null
function matchAnswer(q, text) {
  if (q.type === "state") {
    const s = findState(text);
    return s ? {key: s[0], label: stateName(s)} : null;
  }
  const m = numberOption(q.options, text)
         || (q.key === "loss_amount" && amountOption(q.options, text))
         || matchOption(q.options, text);
  return m ? {key: m.key, label: tx(m)} : null;
}
// stored value -> text in the current language
function fmtAnswer(k, v) {
  if (k === "state") return stateLabel(v);
  const q = QDEF[k], o = q && q.options && q.options.find(x => x.key === v);
  return o ? tx(o) : v;
}

function addMsg(text, who) {
  const d = document.createElement("div");
  d.className = "msg " + who; d.textContent = text;
  chatBox.appendChild(d); chatBox.scrollTop = chatBox.scrollHeight;
}
function clearOptions() { chatBox.querySelectorAll(".options").forEach(e => e.remove()); }
function makeButtons(list, cls) {
  const box = document.createElement("div"); box.className = cls;
  list.forEach(o => {
    const b = document.createElement("button");
    b.className = "option-btn"; b.textContent = o.label; b.onclick = o.onClick;
    box.appendChild(b);
  });
  return box;
}
function showOptions(list) {
  chatBox.appendChild(makeButtons(list, "options"));
  chatBox.scrollTop = chatBox.scrollHeight;
}
function makeStateSelect(onPick) {
  const sel = document.createElement("select"); sel.className = "state-select";
  sel.innerHTML = `<option value="">${esc(T("state_select"))}</option>` +
    STATES.map(s => `<option value="${esc(s[0])}">${esc(stateName(s))}</option>`).join("");
  sel.onchange = () => { const s = STATES.find(x => x[0] === sel.value); if (s) onPick(s); };
  return sel;
}
function showStateSelect() {
  const box = document.createElement("div"); box.className = "options";
  box.appendChild(makeStateSelect(s => commit(s[0], stateName(s))));
  chatBox.appendChild(box); chatBox.scrollTop = chatBox.scrollHeight;
}

/* ---------- 5. LANGUAGE SELECTOR ---------- */
function populateLangSelect() {
  const sel = $("langSelect");
  sel.innerHTML = LANG_LIST.map(l => {
    const label = (l.code === "en") ? l.name : `${l.name} (${l.en})`;
    return `<option value="${l.code}">${label}</option>`;
  }).join("");
  sel.value = lang;
  sel.onchange = async () => {
    const code = sel.value;
    sel.disabled = true;
    $("langStatus").textContent = T("loading_lang");
    const ok = await ensureLang(code);
    sel.disabled = false;
    $("langStatus").textContent = "";
    if (!ok) { sel.value = lang; addMsg(T("lang_fail"), "bot"); return; }
    lang = code;
    applyLang();
    if (ok === "partial") addMsg(T("lang_fail"), "bot");
  };
}
function applyLang() {
  document.documentElement.lang = lang;
  updateToggleBtn();
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = T(el.dataset.i18n); });
  $("langSelect").value = lang;
  input.placeholder = T("ph_text");
  if (!mode) {
    clearOptions();
    showModeQuestion();
  } else if (mode === "text" && step >= 0 && step < QUESTIONS.length) {
    clearOptions();
    askQuestion(QUESTIONS[step]);
  }
  if ($("page-home").classList.contains("active")) renderStats();
}

/* ---------- 6. CHAT FLOW (same for text and voice) ---------- */
function showModeQuestion() {
  addMsg(T("ask_mode"), "bot");
  showOptions([
    {label: T("opt_text"),  onClick: () => chooseMode("text")},
    {label: T("opt_voice"), onClick: () => chooseMode("voice")}
  ]);
}
function chooseMode(m) {
  clearOptions();
  if (m === "voice" && !openVoice()) m = "text";       // voice not possible -> continue by text
  mode = m;
  addMsg(m === "text" ? T("opt_text") : T("opt_voice"), "user");
  input.disabled = sendBtn.disabled = (m === "voice");
  input.placeholder = T("ph_text");
  nextStep();
}
function nextStep() {
  step++;
  while (step < QUESTIONS.length && QUESTIONS[step].skip && QUESTIONS[step].skip(answers)) step++;
  if (step >= QUESTIONS.length) return finish();
  askQuestion(QUESTIONS[step]);
}
function askQuestion(q) {
  const text = tx(q.q);
  addMsg(text, "bot");
  if (mode === "voice") return voiceTurn(q, text, 0);
  if (q.type === "choice") showOptions(q.options.map(o => ({label: tx(o), onClick: () => commit(o.key, tx(o))})));
  if (q.type === "state") showStateSelect();
}
function commit(value, shown) {                        // an answer was given (button, typing or voice)
  clearOptions();
  $("vaChips").innerHTML = ""; $("vaHeard").textContent = "";
  addMsg(shown, "user");
  answers[QUESTIONS[step].key] = value;
  nextStep();
}
function handleTyped() {
  const text = input.value.trim();
  if (!text || mode !== "text" || step < 0 || step >= QUESTIONS.length) return;
  const q = QUESTIONS[step];
  input.value = "";
  if (q.type === "text") return commit(text, text);
  const m = matchAnswer(q, text);
  if (m) return commit(m.key, m.label);
  addMsg(text, "user"); addMsg(T("retry"), "bot");
}
sendBtn.onclick = handleTyped;
input.addEventListener("keypress", e => { if (e.key === "Enter") handleTyped(); });

/* last answer given -> save automatically, show the feedback number */
function finish() {
  input.disabled = sendBtn.disabled = true;
  submitFeedback();
}
async function submitFeedback() {
  clearOptions();
  $("vaChips").innerHTML = "";
  if (mode === "voice" && VA.open) setVA("thinking", "");
  let ref;
  try {
    const r = await fetch("/api/submit", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({mode, lang, answers})
    });
    const j = await r.json();
    if (!j.ok) throw new Error("save failed");
    ref = j.ref || String(j.id);
  } catch (e) {
    addMsg(T("save_err"), "bot");
    const again = [{label: T("retry_btn"), onClick: submitFeedback}];
    if (mode === "voice" && VA.open) { $("vaCaption").textContent = T("save_err"); vaButtons(again); }
    else showOptions(again);
    return;
  }
  addMsg(T("thanks") + ref, "bot");
  addMsg(T("complaint_note"), "bot");
  if (mode === "voice" && VA.open) await voiceDone(ref);
}
function resetChat() {
  closeVoice(true);
  chatBox.innerHTML = ""; mode = null; step = -1; answers = {};
  input.value = ""; input.disabled = true; sendBtn.disabled = true;
  input.placeholder = T("ph_text");
  showModeQuestion();
}
$("restartBtn").onclick = resetChat;

/* ---------- 7. VOICE ASSISTANT ---------- */
const VA = {open: false, done: false, run: 0, sttIdx: 0, warned: {}, audio: null};
let rec = null, audioCtx = null;
let SRV_VOICE = {};                                    // language -> server voice (from /api/voices)
fetch("/api/voices").then(r => r.json()).then(j => { SRV_VOICE = j; }).catch(() => {});
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();

function getAC() {
  if (!audioCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) audioCtx = new AC(); }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function setVA(state, caption) {
  const el = $("voiceOverlay");
  el.classList.remove("speaking", "listening", "thinking");
  if (state && state !== "idle") el.classList.add(state);
  if (caption !== undefined) $("vaCaption").textContent = caption;
}
function vaButtons(list) {
  const c = $("vaChips"); c.innerHTML = "";
  list.forEach(o => {
    const b = document.createElement("button");
    b.className = "option-btn"; b.textContent = o.label; b.onclick = o.onClick;
    c.appendChild(b);
  });
}

function openVoice() {
  if (!SR) { addMsg(T("nomic"), "bot"); return false; }
  if (!LANG_CFG[lang].speech.length) { addMsg(T("no_voice_lang"), "bot"); return false; }
  VA.open = true; VA.done = false; VA.sttIdx = 0;
  getAC();                                             // allowed now: this runs inside the button click
  if (!VA.audio) VA.audio = new Audio();               // created inside the click so the browser allows playback
  $("vaCaption").textContent = ""; $("vaHeard").textContent = ""; $("vaRef").textContent = "";
  $("vaChips").innerHTML = "";
  $("voiceOverlay").classList.add("open");
  $("voiceOverlay").setAttribute("aria-hidden", "false");
  return true;
}
/* silent = true: chat is being reset, do not continue the questions in text mode */
function closeVoice(silent) {
  if (!VA.open) return;
  VA.open = false; VA.run++;
  if (rec) { try { rec.abort(); } catch (e) { /* ignore */ } rec = null; }
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (VA.audio) { try { VA.audio.pause(); } catch (e) { /* ignore */ } }
  setVA("idle", "");
  $("voiceOverlay").classList.remove("open");
  $("voiceOverlay").setAttribute("aria-hidden", "true");
  $("vaChips").innerHTML = ""; $("vaHeard").textContent = ""; $("vaRef").textContent = "";
  if (!silent && !VA.done && mode === "voice" && step >= 0 && step < QUESTIONS.length) {
    mode = "text";                                     // continue the same question by typing
    input.disabled = sendBtn.disabled = false;
    input.placeholder = T("ph_text");
    askQuestion(QUESTIONS[step]);
  }
}
$("vaClose").onclick = () => closeVoice(false);

function fallbackToText(msgKey) {
  const msg = T(msgKey);
  closeVoice(false);
  addMsg(msg, "bot");
}

/* ----- speaking: 1) server voice  2) browser voice  3) text only ----- */
async function serverAudio(text) {
  if (!SRV_VOICE[lang]) return null;
  try {
    const r = await fetch("/api/tts?lang=" + lang + "&text=" + encodeURIComponent(text));
    if (r.status !== 200) return null;
    return URL.createObjectURL(await r.blob());
  } catch (e) { return null; }
}
function playUrl(url) {                                // resolves true = played fully, false = failed
  return new Promise(resolve => {
    const a = VA.audio || (VA.audio = new Audio());
    let fin = false, safety = null;
    const done = ok => {
      if (fin) return;
      fin = true; clearTimeout(safety); URL.revokeObjectURL(url); resolve(ok);
    };
    safety = setTimeout(() => done(true), 60000);
    a.onended = () => done(true);
    a.onerror = () => done(false);
    a.src = url;
    a.play().catch(() => done(false));
  });
}
function resolveVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = speechSynthesis.getVoices();
  for (const tag of LANG_CFG[lang].speech) {
    const base = tag.split("-")[0].toLowerCase();
    const v = voices.find(x => x.lang && x.lang.replace("_", "-").toLowerCase() === tag.toLowerCase())
           || voices.find(x => x.lang && x.lang.toLowerCase().startsWith(base));
    if (v) return {voice: v, tag: v.lang.replace("_", "-")};
  }
  return null;
}
function speakBrowser(text) {
  return new Promise(resolve => {
    const v = resolveVoice();
    if (!v) {                                          // no installed voice: show the text, wait a reading time
      if (!VA.warned[lang]) { VA.warned[lang] = true; addMsg(T("no_voice_lang"), "bot"); }
      return setTimeout(resolve, Math.min(7000, 1500 + text.length * 60));
    }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = v.tag; u.voice = v.voice; u.rate = 0.95;
    let ended = false, safety = null;
    const done = () => { if (!ended) { ended = true; clearTimeout(safety); resolve(); } };
    safety = setTimeout(done, 4000 + text.length * 130);          // some browsers never fire onend
    u.onend = done; u.onerror = done;
    speechSynthesis.speak(u);
  });
}
async function speakAsync(text) {
  const url = await serverAudio(text);
  if (url && await playUrl(url)) return;
  return speakBrowser(text);
}
function beep() {
  return new Promise(resolve => {
    const ac = getAC();
    if (!ac) return resolve();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = "sine"; o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g); g.connect(ac.destination);
    o.start(t); o.stop(t + 0.24);
    o.onended = () => setTimeout(resolve, 120);        // mic starts only after the beep is over
  });
}

/* ----- listening ----- */
function listen(long) {
  return new Promise(resolve => {
    const r = new SR(); rec = r;
    r.lang = LANG_CFG[lang].speech[VA.sttIdx] || "en-IN";
    r.interimResults = true; r.continuous = long; r.maxAlternatives = 1;
    let fin = "", part = "", err = "", silenceTimer = null, hardLimitTimer = null;

    hardLimitTimer = setTimeout(() => { try { r.stop(); } catch (e) { /* ignore */ } }, 60000);

    // silence timer starts only after speech is detected
    const resetSilenceTimer = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => { try { r.stop(); } catch (e) { /* ignore */ } }, long ? 4500 : 3000);
    };

    r.onresult = e => {
      part = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin += t + " "; else part += t;
      }
      $("vaHeard").textContent = (fin + part).trim();
      resetSilenceTimer();
    };

    r.onerror = e => { err = e.error; };
    r.onend = () => {
      clearTimeout(silenceTimer);
      clearTimeout(hardLimitTimer);
      if (rec === r) rec = null;
      resolve({text: (fin + part).trim(), err});
    };

    try {
      r.start();
    } catch (e) {
      clearTimeout(hardLimitTimer);
      resolve({text: "", err: e.name || "start_error"});
    }
  });
}

/* ----- one question in voice mode: speak -> beep -> listen -> next ----- */
const isCurrent = my => VA.open && my === VA.run;

/* Show the answer options on screen so the user can read them while the robot speaks. */
function showVoiceQuestionChips(q) {
  const c = $("vaChips");
  c.innerHTML = "";
  if (q.type === "state") {
    const hint = document.createElement("div");
    hint.className = "va-hint";
    hint.textContent = T("state_select");
    c.appendChild(hint);
    const sel = makeStateSelect(s => commit(s[0], stateName(s)));
    sel.style.maxWidth = "260px";
    c.appendChild(sel);
    return;
  }
  if (q.type !== "choice" || !q.options) return;
  q.options.forEach(o => {
    const b = document.createElement("button");
    b.className = "option-btn";
    b.textContent = tx(o);
    b.onclick = () => commit(o.key, tx(o));            // tapping is a shortcut; voice is the main path
    c.appendChild(b);
  });
}

async function voiceTurn(q, text, tries) {
  const my = ++VA.run;
  $("vaHeard").textContent = "";
  setVA("speaking", text);
  showVoiceQuestionChips(q);

  await speakAsync(text);
  if (!isCurrent(my)) return;
  await beep();
  if (!isCurrent(my)) return;
  setVA("listening");
  const {text: heard, err} = await listen(q.type === "text");
  if (!isCurrent(my)) return;
  setVA("thinking");

  if (err === "not-allowed" || err === "service-not-allowed") return fallbackToText("mic_denied");
  if (err === "network") return fallbackToText("nomic");
  if (err === "language-not-supported") {
    if (VA.sttIdx < LANG_CFG[lang].speech.length - 1) { VA.sttIdx++; return voiceTurn(q, text, tries); }
    return fallbackToText("no_voice_lang");
  }

  let ans = null;
  if (heard) ans = q.type === "text" ? {key: heard, label: heard} : matchAnswer(q, heard);
  if (ans) return commit(ans.key, ans.label);

  if (tries >= 2) {                                    // 3 failed tries
    if (q.type === "text") return fallbackToText("mic_err");
    return showVoiceChoices(q, text);
  }
  if (!heard && tries >= 1 && VA.sttIdx < LANG_CFG[lang].speech.length - 1) VA.sttIdx++;  // try next language tag
  const msg = heard ? T("retry") : T("mic_err");
  setVA("speaking", msg);
  await speakAsync(msg);
  if (!isCurrent(my)) return;
  voiceTurn(q, text, tries + 1);
}
function showVoiceChoices(q, text) {                   // last help: tap instead of speaking
  setVA("idle", text);
  const c = $("vaChips"); c.innerHTML = "";
  const again = document.createElement("button");
  again.className = "option-btn"; again.textContent = "🎤";
  again.onclick = () => voiceTurn(q, text, 0);
  if (q.type === "state") {
    c.appendChild(makeStateSelect(s => commit(s[0], stateName(s))));
  } else {
    q.options.forEach(o => {
      const b = document.createElement("button");
      b.className = "option-btn"; b.textContent = tx(o); b.onclick = () => commit(o.key, tx(o));
      c.appendChild(b);
    });
  }
  c.appendChild(again);
}
/* end of voice session: thank you + unique number */
async function voiceDone(ref) {
  VA.done = true;
  const my = ++VA.run;
  $("vaHeard").textContent = "";
  $("vaRef").textContent = ref;
  setVA("speaking", T("thanks").trim());
  await speakAsync(T("thanks") + ref.replace(/-/g, ", "));
  if (VA.open && my === VA.run) setVA("idle");
}

/* ---------- 8. DASHBOARD (View Analysis) ---------- */
function loadStats() {
  fetch("/api/stats").then(r => r.json()).then(d => { statsData = d; renderStats(); });
}
function renderStats() {
  if (!statsData || !$("page-home").classList.contains("active")) return;
  const d = statsData, s = d.sample;

  $("sampleNote").style.display = s ? "block" : "none";
  $("cardTotal").textContent = s ? "—" : d.total;
  $("cardRec").textContent = s ? "—" : d.recovered_pct + "%";
  $("cardFast").textContent = s ? "—" : d.within_1h_pct + "%";

  if (chartState) chartState.destroy();
  chartState = new Chart($("stateChart"), {
    type: "bar",
    data: {labels: d.states.map(x => stateLabel(x.name)),
           datasets: [{label: T("reports"), data: d.states.map(x => x.count), backgroundColor: "#1a3c6e"}]},
    options: {indexAxis: "y", maintainAspectRatio: false, plugins: {legend: {display: false}}}
  });

  if (chartType) chartType.destroy();
  chartType = new Chart($("typeChart"), {
    type: "doughnut",
    data: {labels: d.types.map(x => fraudLabel(x.key)),
           datasets: [{data: d.types.map(x => x.count),
                       backgroundColor: ["#1a3c6e","#ff9933","#138808","#c0392b","#8e44ad","#7f8c8d"]}]},
    options: {maintainAspectRatio: false, plugins: {legend: {position: "right"}}}
  });

  renderExtra(d);
  renderTable(d);
}

const PALETTE = ["#1a3c6e","#ff9933","#138808","#c0392b","#8e44ad","#7f8c8d","#16a085"];

function renderExtra(d) {
  const box = $("extraCharts");
  CHART_KEYS.forEach(k => {
    let panel = $("pn_" + k);
    if (!panel) {
      panel = document.createElement("div"); panel.className = "panel"; panel.id = "pn_" + k;
      panel.innerHTML = '<h3></h3><div class="chart-box small"><canvas></canvas></div>';
      box.appendChild(panel);
    }
    panel.querySelector("h3").textContent = tx(LBL[k]);
    const opts = QDEF[k].options;
    const c = d.sample ? Object.fromEntries(opts.map((o, i) => [o.key, Math.max(5, 40 - i * 7)]))
                       : (d.counts[k] || {});
    if (extraCharts[k]) extraCharts[k].destroy();
    const pie = PIE_KEYS.includes(k);
    extraCharts[k] = new Chart(panel.querySelector("canvas"), {
      type: pie ? "doughnut" : "bar",
      data: {labels: opts.map(o => tx(o)),
             datasets: [{label: T("reports"), data: opts.map(o => c[o.key] || 0),
                         backgroundColor: pie ? PALETTE : "#1a3c6e"}]},
      options: pie ? {maintainAspectRatio: false, plugins: {legend: {position: "right"}}}
                   : {maintainAspectRatio: false, plugins: {legend: {display: false}},
                      scales: {y: {beginAtZero: true, ticks: {precision: 0}}}}
    });
  });

  const rows = YN_KEYS.map(k => {
    const c = d.sample ? {yes: 60, no: 40} : (d.counts[k] || {});
    const y = c.yes || 0, n = c.no || 0, t = y + n;
    const yp = t ? Math.round(y * 100 / t) : 0;
    return {label: tx(LBL[k]), yes: yp, no: t ? 100 - yp : 0};
  });
  if (chartYN) chartYN.destroy();
  chartYN = new Chart($("ynChart"), {
    type: "bar",
    data: {labels: rows.map(r => r.label),
           datasets: [{label: tx(YESNO[0]), data: rows.map(r => r.yes), backgroundColor: "#138808"},
                      {label: tx(YESNO[1]), data: rows.map(r => r.no), backgroundColor: "#c0392b"}]},
    options: {indexAxis: "y", maintainAspectRatio: false,
              scales: {x: {stacked: true, max: 100}, y: {stacked: true}}}
  });
}

const TABLE_KEYS = ORDER.filter(k => k !== "name");
const LONG_KEYS = ["details", "difficulties", "improvements"];
function renderTable(d) {
  const rows = d.sample ? [] : d.rows;
  const heads = [T("th_ref"), tx(LBL.name), ...TABLE_KEYS.map(k => tx(LBL[k])), T("th_date")];
  $("peopleHead").innerHTML = heads.map(h => `<th>${esc(h)}</th>`).join("");
  if (!rows.length) {
    $("peopleBody").innerHTML = `<tr><td colspan="${heads.length}">${esc(T("no_rows"))}</td></tr>`;
    return;
  }
  $("peopleBody").innerHTML = rows.map(r => {
    const cells = TABLE_KEYS.map(k => {
      const v = r.a[k];
      return `<td${LONG_KEYS.includes(k) ? ' class="long"' : ""}>${v ? esc(fmtAnswer(k, v)) : "—"}</td>`;
    }).join("");
    return `<tr><td>${esc(r.ref)}</td><td>${esc(r.name)}</td>${cells}<td>${esc(r.date)}</td></tr>`;
  }).join("");
}

/* ---------- 9. NAVIGATION (bubble button under the title) ---------- */
function updateToggleBtn() {
  const b = $("toggleBtn");
  if (b) b.textContent = T(currentPage === "chat" ? "btn_dash" : "btn_chat");
}
function showPage(p) {
  currentPage = p;
  document.querySelectorAll(".page").forEach(e => e.classList.toggle("active", e.id === "page-" + p));
  updateToggleBtn();
  if (p === "home") loadStats();
}
$("toggleBtn").onclick = () => showPage(currentPage === "chat" ? "home" : "chat");

/* ---------- 9b. ONE-TIME WARM-UP (run in the browser console, F12) ----------
   await prewarmAll()    -> translates all languages and saves them on the server
   await prewarmVoice()  -> generates the robot's audio for all questions (saved on the server) */
// window.prewarmAll = async function () {
//   for (const l of LANG_LIST) { console.log("translating", l.en, await ensureLang(l.code)); }
//   console.log("done");
// };

window.prewarmAll = async function () {
  const bad = [];
  for (const l of LANG_LIST) {
    if (LC.includes(l.code)) continue;                    // hand-written languages
    let ok = false;
    for (let i = 0; i < 4 && ok !== true; i++) {
      console.log("translating", l.en, "try", i + 1);
      ok = await ensureLang(l.code);
      if (ok !== true) await new Promise(r => setTimeout(r, 8000));
    }
    if (ok !== true) bad.push(l.en);
  }
  console.log(bad.length ? "STILL ENGLISH: " + bad.join(", ") : "ALL LANGUAGES READY");
};

window.prewarmVoice = async function () {
  const saved = lang;
  for (const l of LANG_LIST) {
    if (!(await ensureLang(l.code)) || !SRV_VOICE[l.code]) continue;
    lang = l.code;
    const list = [...QUESTIONS.map(q => tx(q.q)), T("retry"), T("mic_err"), T("thanks")];
    for (const t of list) { await serverAudio(t); await new Promise(r => setTimeout(r, 300)); }
    console.log("voice ready:", l.en);
  }
  lang = saved;
  console.log("done");
};

/* ---------- 10. START ---------- */
if (window.Chart) Chart.defaults.font.family = '"Segoe UI","Nirmala UI","Noto Sans Devanagari",Arial,sans-serif';
populateLangSelect();
applyLang();
showPage("chat");   // the feedback chatbot opens first

})();