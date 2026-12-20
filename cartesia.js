// The morning brief's voice: Cartesia's "Archie" (a cloud voice, on its free plan). Each line of today's brief is
// made once and saved on this PC, so replays and restarts cost nothing. The page falls back to Kokoro whenever
// this answers with { fallback }: no key, the monthly guard reached, or Cartesia refusing or out of reach.
// The API key lives only in %LOCALAPPDATA%\FocusTimer\cartesia.json: it's never sent to the page or logged.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./paths");

const API = process.env.FOCUS_TIMER_CARTESIA_URL || "https://api.cartesia.ai"; // override only for testing
const API_VERSION = "2026-08-14";
const MODEL = "sonic-3.6";
const VOICE_NAME = "Archie";
const SAMPLE_RATE = 44100;
const MONTH_LIMIT = 20000;  // characters on Cartesia's free plan
const MONTH_GUARD = 19500;  // stop before the limit; Jarvis's count can differ a little from Cartesia's
const MAX_LINE_CHARS = 550; // the same as a whole brief's limit (MAX_BRIEF_CHARS in widgets/timer-brief.js)
const REQUEST_TIMEOUT_MS = 30 * 1000;

const CONFIG = path.join(DATA_DIR, "cartesia.json");
const USAGE = path.join(DATA_DIR, "cartesia-usage.json");
const AUDIO_DIR = path.join(DATA_DIR, "brief-audio");

const inFlight = new Map(); // file -> promise, so two requests for the same line share one (paid-for) generation

const readJsonFile = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };
function writeJsonFile(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}
const headers = key => ({ Authorization: `Bearer ${key}`, "Cartesia-Version": API_VERSION, "Content-Type": "application/json" });

// ---- usage: Jarvis's own count of the characters sent this calendar month ----
const thisMonth = () => new Date().toLocaleDateString("sv-SE").slice(0, 7);
function usedThisMonth() {
  const usage = readJsonFile(USAGE);
  return usage.month === thisMonth() ? Number(usage.used) || 0 : 0;
}
const addUsage = chars => writeJsonFile(USAGE, { month: thisMonth(), used: usedThisMonth() + chars });

function getStatus() {
  return { hasKey: !!readJsonFile(CONFIG).key, voice: VOICE_NAME, used: usedThisMonth(), limit: MONTH_LIMIT, guard: MONTH_GUARD };
}

// ---- key and voice ----
// Finds Archie in Cartesia's library, preferring the British one. Resolves with the id, or { fallback, error }.
async function findVoice(key, log) {
  let r;
  try {
    r = await fetch(`${API}/voices?q=${VOICE_NAME}&limit=50`, { headers: headers(key), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    log(`cartesia: voice look-up failed: ${e.message}`);
    return { fallback: "unreachable", error: "Couldn't reach Cartesia" };
  }
  if (!r.ok) {
    log(`cartesia: voice look-up answered ${r.status}`);
    return { fallback: "refused", error: r.status === 401 || r.status === 403 ? "Cartesia didn't accept that key" : `Cartesia answered ${r.status}` };
  }
  const { data = [] } = await r.json();
  const named = data.filter(v => String(v.name).toLowerCase().startsWith(VOICE_NAME.toLowerCase()) && v.language === "en");
  const voice = named.find(v => v.country === "GB") || named[0];
  if (!voice) {
    log(`cartesia: no ${VOICE_NAME} among ${data.length} voices`);
    return { fallback: "no-voice", error: `Couldn't find the voice ${VOICE_NAME}` };
  }
  return { id: voice.id };
}

// {key: "..."} checks and saves the key; {key: null} removes it. The answer never contains the key.
async function setKey(key, log) {
  if (key === null) {
    writeJsonFile(CONFIG, {});
    return { ...getStatus(), ok: true };
  }
  const clean = String(key ?? "").trim();
  if (!/^[\x21-\x7e]{8,300}$/.test(clean)) return { error: "That doesn't look like an API key", bad: true };
  const found = await findVoice(clean, log);
  if (!found.id) return { error: found.error };
  writeJsonFile(CONFIG, { key: clean, voiceId: found.id });
  return { ...getStatus(), ok: true };
}

// ---- audio ----
function removeOtherDays(day) {
  try {
    for (const name of fs.readdirSync(AUDIO_DIR)) {
      if (name !== day) fs.rmSync(path.join(AUDIO_DIR, name), { recursive: true, force: true });
    }
  } catch { /* nothing saved yet, or a file in use: tried again with the next new line */ }
}

// Asks Cartesia for one line and saves it. Resolves with { ok: true } or { fallback, error }.
async function generate(text, file, day, log) {
  const config = readJsonFile(CONFIG);
  if (usedThisMonth() + text.length > MONTH_GUARD) return { fallback: "guard" };
  if (!config.voiceId) {
    const found = await findVoice(config.key, log);
    if (!found.id) return found;
    config.voiceId = found.id;
    writeJsonFile(CONFIG, config);
  }
  let r;
  try {
    r = await fetch(`${API}/tts/bytes`, {
      method: "POST",
      headers: headers(config.key),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        model_id: MODEL,
        transcript: text,
        voice: config.voiceId,
        language: "en",
        output_format: { container: "raw", encoding: "pcm_f32le", sample_rate: SAMPLE_RATE },
      }),
    });
  } catch (e) {
    log(`cartesia: speech failed: ${e.message}`);
    return { fallback: "unreachable" };
  }
  if (!r.ok) {
    log(`cartesia: speech answered ${r.status}`); // never the text: it can hold private details
    return { fallback: "refused" };
  }
  const audio = Buffer.from(await r.arrayBuffer());
  if (!audio.length || audio.length % 4) { // 32-bit samples, so anything else is not what was asked for
    log(`cartesia: unexpected audio (${audio.length} bytes)`);
    return { fallback: "refused" };
  }
  addUsage(text.length); // billed once the audio has arrived
  removeOtherDays(day);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".part", audio);
  fs.renameSync(file + ".part", file); // only a complete file gets the real name
  return { ok: true };
}

// POST /api/brief-voice {day, text}: resolves with { file, rate } to send, or { fallback, status }
async function speakLine({ day, text }, log) {
  const clean = String(text ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day)) || !clean || clean.length > MAX_LINE_CHARS) return { error: "Bad brief line", bad: true };
  if (!readJsonFile(CONFIG).key) return { fallback: "no-key" }; // first, also for saved audio: a removed key means Heart reads
  // The name of the saved file says what's in it, so a changed brief can't replay the old audio
  const hash = crypto.createHash("sha256").update(`${VOICE_NAME}|${MODEL}|${clean}`).digest("hex").slice(0, 32);
  const file = path.join(AUDIO_DIR, day, `${hash}.pcm`);
  if (fs.existsSync(file)) return { file, rate: SAMPLE_RATE, saved: true };
  if (!inFlight.has(file)) inFlight.set(file, generate(clean, file, day, log).finally(() => inFlight.delete(file)));
  const result = await inFlight.get(file);
  return result.ok ? { file, rate: SAMPLE_RATE, saved: false } : { fallback: result.fallback };
}

module.exports = { getStatus, setKey, speakLine };
