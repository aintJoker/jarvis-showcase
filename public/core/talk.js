// Talking to Jarvis: tap (Ctrl+Alt+N twice, 🎙 in the one box, or TALK in the LOG card), speak, and it stops by itself when you do.
//   Your voice becomes text on this PC (core/speech.js), and a sentence Jarvis knows runs at once (core/voice-phrases.js).
//   Anything else goes to the Claude card as a question, so only those use your plan, and only as text.
// An OK is still a click, never a spoken yes: the microphone could hear the TV or Jarvis's own voice.
import { state, save } from "./store.js";
import { el } from "./dom.js";
import { addSetting } from "./settings-registry.js";
import { hint, miniButton, row, sub, toggle } from "./settings-ui.js";
import { refreshSettings } from "./settings.js";
import { receiveCommand, getLog, getWaiting, ARM_MS } from "./commands.js";
import { findLink } from "./system-commands.js";
import { speak } from "./voice.js";
import { listen } from "./mic.js";
import { isRealSpeech } from "./mic-gate.js";
import { loadSpeech, transcribe } from "./speech.js";
import { matchPhrase, shortened, findLearned, learnableCommand, addPhrase, canLearn, describeCommand } from "./voice-phrases.js";

const MODEL_SIZE = "about 590 MB";
const MAX_SPOKEN_CHARS = 400;
const NOTE_MS = 7000;
const BEEP_ON_HZ = 880, BEEP_OFF_HZ = 520, BEEP_S = 0.09, BEEP_GAIN = 0.08;
const CLICK_NEEDED = "That one needs your click in the LOG card, Sir.";
const ANSWER_TIMEOUT_MS = 3 * 60 * 1000; // the helper gives up on Claude by then
const OFFER_MS = 20 * 1000;

let phase = "off"; // off, offer, loading, listening, thinking, asking
let note = "", noteIsBad = false, noteTimer = null;
let mic = null, modelReady = false, playing = null, session = 0;
let learn = null, learnTimer = null; // { say, command, readyAt }: the sentence the bar offers to remember
let into = null; // the one box (core/capture.js) wants the words back instead of acting on them: listenInto()
const listeners = new Set();

function changed() { listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }
// For Jarvis Core (widgets/timer.js): its inner ring shows the phase, and its speech bar shows the note
export const onTalkChange = fn => listeners.add(fn);
export const talkState = () => ({ phase, note, speaking: !!playing });
function setPhase(next) { phase = next; changed(); }
function setNote(text, bad = false) {
  note = text;
  noteIsBad = bad;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note = ""; changed(); }, NOTE_MS);
  changed();
}

const speakOutLoud = () => state.voice?.speak !== false;

function beep(hz) {
  try {
    const ctx = new AudioContext(), tone = ctx.createOscillator(), gain = ctx.createGain();
    tone.frequency.value = hz;
    gain.gain.value = BEEP_GAIN;
    tone.connect(gain).connect(ctx.destination);
    tone.onended = () => ctx.close();
    tone.start();
    tone.stop(ctx.currentTime + BEEP_S);
  } catch { /* the beep is only a courtesy */ }
}

function stopSpeaking() {
  try { playing?.stop(); } catch { /* it had already ended */ }
  playing = null;
}

// Says it and shows it. Long answers stay in the card; here it stops at the end of a sentence.
// The voice failing must never stop the command that already ran.
async function reply(fullText, bad = false) {
  const text = shortened(fullText, MAX_SPOKEN_CHARS);
  setNote(text, bad);
  if (speakOutLoud()) await playLine(text);
}
// Jarvis speaking up by himself (core/speak-first.js): spoken only, the line itself is already on Core
export const announce = fullText => (playing || phase !== "off" ? Promise.resolve(false) : playLine(shortened(fullText, MAX_SPOKEN_CHARS)).then(() => true));

async function playLine(text) {
  const mine = session;
  try {
    const clips = [];
    await speak([text], { onClip: (_, clip) => clips.push(clip) });
    if (mine !== session || !clips.length) return;
    const ctx = new AudioContext({ sampleRate: clips[0].rate });
    const buffer = ctx.createBuffer(1, clips[0].audio.length, clips[0].rate);
    buffer.copyToChannel(clips[0].audio, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      ctx.close();
      if (playing === source) { playing = null; changed(); }
    };
    source.start();
    playing = source;
    changed();
  } catch (e) {
    console.error("Jarvis couldn't speak", e);
  }
}

async function runPhrase({ name, args }) {
  const before = getLog()[0];
  await receiveCommand({ name, args, source: "VOICE" }); // no id: nobody outside the page is waiting for this answer
  const entry = getLog()[0];
  // A small command that worked is just done, and shown: talking over the music you just started helps nobody.
  // Jarvis only speaks up when it needs you.
  if (entry === before) await reply(CLICK_NEEDED);
  else if (entry.no) await reply(entry.text, true);
  else setNote(entry.text);
}

function clearOffer() {
  learn = null;
  clearTimeout(learnTimer);
}
function offerToLearn(say, command) {
  learn = { say, command, readyAt: Date.now() + ARM_MS };
  clearTimeout(learnTimer);
  learnTimer = setTimeout(() => { learn = null; changed(); }, OFFER_MS);
  changed();
}
// Only ever from a click in the bar. Claude can't add to the book, and neither can anything you say.
function rememberPhrase() {
  if (!learn || Date.now() < learn.readyAt) return;
  state.voice = { ...state.voice, phrases: addPhrase(state.voice?.phrases, learn.say, learn.command) };
  save();
  refreshSettings("voice");
  clearOffer();
  setNote("Learned it, Bro. That sentence uses no Claude from now on.");
}
function forgetPhrase(key) {
  state.voice = { ...state.voice, phrases: (state.voice?.phrases || []).filter(p => p.key !== key) };
  save();
  refreshSettings("voice");
}

// What Claude ran for this question: new entries in the log, and asks waiting for a click (a tainted chat's are
// marked confirm, and it isn't offered anyway). A failure means it isn't worth remembering.
function commandsSince(before, waitingBefore) {
  const log = getLog(), end = before ? log.indexOf(before) : log.length;
  const fresh = log.slice(0, end < 0 ? log.length : end).filter(e => e.source === "CLAUDE");
  const asks = getWaiting().filter(c => !waitingBefore.includes(c) && c.source === "CLAUDE");
  if (fresh.some(e => e.no || !e.command)) return null;
  return [...fresh.map(e => e.command), ...asks.map(c => c.command)];
}

// A question for Claude. The card asks it and tells us the answer with "jarvis:answer".
function askClaude(question) {
  setPhase("asking");
  const mine = session, before = getLog()[0], waitingBefore = getWaiting();
  return new Promise(resolve => {
    const finish = async ({ text, music = [], tainted = true }) => {
      window.removeEventListener("jarvis:answer", onAnswer);
      clearTimeout(timer);
      if (mine === session) {
        const ran = commandsSince(before, waitingBefore);
        const command = ran && learnableCommand([...ran, ...music], tainted);
        if (command && canLearn(question)) offerToLearn(question, command);
        if (text) await reply(text);
      }
      resolve();
    };
    const onAnswer = e => finish(e.detail);
    const timer = setTimeout(() => finish({}), ANSWER_TIMEOUT_MS);
    window.addEventListener("jarvis:answer", onAnswer);
    window.dispatchEvent(new CustomEvent("claude:ask-spoken", { detail: question }));
  });
}

// deliver: the one box's callback, which gets the words instead (it sorts them itself, and hands questions and
// commands back to actOnSpoken)
async function hear(audio, deliver) {
  if (!audio) { setPhase("off"); deliver?.(null); return setNote("Didn't hear anything, Coolguy."); }
  setPhase("thinking");
  const mine = session;
  try {
    const { text } = await transcribe(audio);
    if (mine !== session) return;
    if (!isRealSpeech(text)) { setPhase("off"); deliver?.(null); return setNote("Didn't catch that, Meatbag."); }
    if (deliver) { setPhase("off"); return deliver(text); }
    setNote(`“${text}”`);
    await actOnSpoken(text);
  } catch (e) {
    console.error(e);
    deliver?.(null);
    setNote("Hearing failed, Meatbag. Details are in the console.", true);
  }
  if (mine === session) setPhase("off");
}

// A spoken sentence: one Jarvis knows runs at once, anything else goes to Claude (answers are said out loud)
export async function actOnSpoken(text) {
  const mine = session;
  setNote(`“${text}”`);
  // Your own sentences first: "open my project folder" may need one to know which link you mean
  const learned = findLearned(text, state.voice?.phrases);
  let phrase = learned || matchPhrase(text);
  // Which link did you mean? Not a guess for this page to make: Claude knows the names and can work it out
  if (!learned && phrase?.name === "link.open" && !findLink(phrase.args.name, state.links || [])) phrase = null;
  try {
    if (phrase) await runPhrase(phrase); else await askClaude(text);
  } finally {
    if (mine === session && phase === "asking") setPhase("off");
  }
}

const MIC_PROBLEMS = {
  NotAllowedError: "The microphone is blocked. Check Windows' microphone privacy settings, Sir.",
  NotFoundError: "No microphone found, Dude.",
  NotReadableError: "Another program is holding the microphone, Bro.",
};

async function startListening() {
  const mine = ++session;
  const deliver = into;
  into = null;
  stopSpeaking();
  setPhase("listening");
  note = "";
  // Loads next to the microphone, so you can start talking at once while the model wakes up
  loadSpeech().then(() => { modelReady = true; }).catch(e => console.error(e));
  try {
    mic = await listen();
  } catch (e) {
    if (mine === session) { setPhase("off"); deliver?.(null); setNote(MIC_PROBLEMS[e.name] || "The microphone wouldn't open, Meatbag.", true); }
    return;
  }
  if (mine !== session) return mic.stop();
  beep(BEEP_ON_HZ);
  const audio = await mic.done;
  mic = null;
  if (mine !== session) return;
  beep(BEEP_OFF_HZ);
  await hear(audio, deliver);
}

async function modelOnDisk() {
  if (modelReady) return true;
  try { return !!(await (await fetch("/api/voice-model")).json()).present; } catch { return false; }
}

// The one button: starts, or stops listening early, or interrupts Jarvis
export async function tap() {
  clearOffer();
  if (phase === "listening") return mic?.stop();
  if (phase === "offer" || phase === "loading") return;
  if (await modelOnDisk()) startListening(); else setPhase("offer");
}

// The one box's mic key (and Ctrl+Alt+N pressed again): fn(text) gets what you said, or null if nothing came of it.
// While listening, the same call stops early, like tap().
export function listenInto(fn) {
  if (phase !== "listening") into = fn;
  return tap();
}
export const isListening = () => phase === "listening";
// The first time only, and only from a click, because it's a big download
async function acceptDownload() {
  setPhase("loading");
  try {
    await loadSpeech();
    modelReady = true;
    startListening();
  } catch (e) {
    console.error(e);
    setPhase("off");
    setNote("The voice model didn't download. Try again later, Meatbag.", true);
  }
}
function declineDownload() { into?.(null); into = null; setPhase("off"); }

// ---- on screen: a small bar at the bottom of the window, there only while something is going on ----
const LABELS = { listening: "LISTENING", thinking: "WORKING OUT WHAT YOU SAID", asking: "ASKING CLAUDE", loading: `DOWNLOADING THE VOICE MODEL (${MODEL_SIZE})` };

function renderBar(bar) {
  // Jarvis Core's speech bar shows the note while that card is open; the bar only needs it when the card is folded
  const inCore = !!document.querySelector(".timer:not(.collapsed) .say");
  const noteLine = note && !inCore ? [el("div", "text" + (noteIsBad ? " bad" : ""), note)] : [];
  const button = (text, cls, onClick) => {
    const b = el("button", cls, text);
    b.type = "button";
    b.onclick = onClick;
    return b;
  };
  if (phase === "offer") {
    const go = el("div", "go");
    go.append(button("Download", "btn", acceptDownload), button("Not now", "btn ghost", declineDownload));
    bar.replaceChildren(el("div", "text", `To hear you, Jarvis needs a voice model: ${MODEL_SIZE}, downloaded once from Hugging Face. After that it works offline.`), go);
  } else if (phase === "off" && learn) {
    const go = el("div", "go"), yes = button("Remember", "btn", rememberPhrase);
    // Dead for a moment, so a click meant for something else can't teach it
    yes.disabled = true;
    setTimeout(() => { yes.disabled = false; }, Math.max(0, learn.readyAt - Date.now()));
    go.append(yes, button("No", "btn ghost", () => { clearOffer(); changed(); }));
    bar.replaceChildren(...noteLine, el("div", "text", `Remember “${learn.say}” as ${describeCommand(learn.command)}? Next time it runs at once with no Claude, and no click unless the command itself needs one.`), go);
  } else if (phase === "off") {
    bar.replaceChildren(...noteLine);
  } else {
    const status = el("div", "status " + phase);
    status.append(el("i"), document.createTextNode(LABELS[phase]));
    if (phase === "listening") status.append(button("STOP", "stop", tap));
    bar.replaceChildren(status, ...noteLine);
  }
  bar.hidden = !bar.childNodes.length;
}

// The phrase book in the settings panel. Text is written with textContent, like everything else from your voice.
function learnedRows() {
  const phrases = state.voice?.phrases || [];
  if (!phrases.length) return [sub("PHRASE BOOK"), hint("Nothing learned yet. When Claude does one small thing for a sentence, the bar offers to remember it.")];
  return [sub("PHRASE BOOK"), ...phrases.map(p => row(`“${p.say}” → ${describeCommand(p)}`, miniButton("×", () => forgetPhrase(p.key), true)))];
}

export function setupTalk() {
  const bar = el("div", "talk-bar");
  bar.hidden = true;
  document.body.append(bar);
  listeners.add(() => renderBar(bar));
  addSetting("voice", () => [
    row("Say answers out loud", toggle(speakOutLoud(), on => { state.voice = { ...state.voice, speak: on }; save(); refreshSettings("voice"); })),
    hint("Press Ctrl+Alt+N twice (or 🎙 in its box, or TALK in the LOG card) and talk, in English or Norwegian. Your voice stays on this PC. Sentences Jarvis knows use no Claude and run silently; anything else goes to Claude as text."),
  ]);
  addSetting("voice", learnedRows, { private: true }); // the phrase book shows what you say to Jarvis
}
