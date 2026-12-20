// The page's side of the command layer: takes commands from the helper's stream, checks them against its own
// copy of the list (never trusting the stream), and runs them, or for an "ask" waits for a click in the Jarvis log
// card. That click is the only way an ask can run. The log is kept under its own key, out of state and backups.
//
// registerCommand(name, args => ({ text, run })): the handler works out its target up front and binds it, so an
// ask card can't end up doing something else than it showed. run() returns { note, undo? } or throws CommandFailure.
import { checkCommand, commandInfo } from "./command-list.js";
import { postJson } from "./api.js";
import { isStrayTab } from "./host.js";

export const MAX_WAITING = 5;
export const WAITING_MS = 10 * 60 * 1000;
// A request can appear under your pointer just as you click something else, so OK stays dead for a moment
export const ARM_MS = 800;
export const MAX_LOG = 50;
export const LOG_KEY = "jarvis-command-log";
const EXPIRE_CHECK_MS = 30 * 1000;
const RECONNECT_MS = 5000;
const RETAKE_MS = 60 * 1000;
const SOURCE_MAX = 8;
const PHONE_SOURCE = "PHONE";
const REFUSED_NAME_MAX = 100;

// A failure worth showing as it is. Anything else thrown is a bug, and its message stays in the console.
export class CommandFailure extends Error {}

const handlers = new Map();
const listeners = new Set();
let waiting = [];
let log = loadLog();

function loadLog() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOG_KEY));
    return Array.isArray(saved) ? saved.filter(e => typeof e?.text === "string").slice(0, MAX_LOG) : [];
  } catch { return []; }
}
function saveLog() {
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch { /* the log is a convenience, the command still ran */ }
}
function changed() {
  listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
}
function addLog(entry) {
  log = [{ at: Date.now(), ...entry }, ...log].slice(0, MAX_LOG);
  saveLog();
  changed();
}

// Tells the helper how it went, for whoever sent it. A helper that's gone must not stop the command.
// ref: a new task's id, so a phone that added it can undo it
function report(id, status, note = "", ref) {
  if (!id) return Promise.resolve(); // started in this page (voice), so nobody outside is waiting for the answer
  return postJson(`/api/commands/${encodeURIComponent(id)}/result`, { status, note, ...(ref ? { ref: String(ref) } : {}) }).catch(() => {});
}

export const registerCommand = (name, handler) => handlers.set(name, handler);
export const onCommandsChange = fn => listeners.add(fn);
export const getWaiting = () => waiting;
export const getLog = () => log;

const sourceName = source => String(source ?? "?").slice(0, SOURCE_MAX);
const failureText = e => {
  if (e instanceof CommandFailure) return e.message;
  console.error(e);
  return "That didn't work, Meatbag. Details are in the console.";
};

async function execute(id, source, run, command) {
  try {
    const result = await run();
    addLog({ source, text: result.note, undo: result.undo, command }); // command: what ran, for the phrase book
    await report(id, "done", result.note, result.ref);
  } catch (e) {
    const text = failureText(e);
    addLog({ source, text, no: true });
    await report(id, "failed", text);
  }
}

export async function receiveCommand({ id, name, args, source: rawSource, confirm }) {
  const source = sourceName(rawSource);
  const checked = checkCommand(name, args);
  if (!checked.ok) {
    addLog({ source, text: `Refused: ${checked.error}.`, no: true });
    return report(id, "refused", checked.error);
  }
  if (commandInfo(checked.name)?.phoneOnly && source !== "PHONE") { // the helper refuses these already; the page checks too
    addLog({ source, text: `Refused: ${checked.name} only comes from your phone.`, no: true });
    return report(id, "refused", "phone only");
  }
  const handler = handlers.get(checked.name);
  if (!handler) {
    const text = `${checked.name} isn't ready, its card didn't load.`;
    addLog({ source, text, no: true });
    return report(id, "failed", text);
  }
  let prepared;
  try {
    prepared = handler(checked.args);
  } catch (e) {
    const text = failureText(e);
    addLog({ source, text, no: true });
    return report(id, "failed", text);
  }
  // confirm comes from the helper: this Claude chat has read outside text, so even a safe command waits for a click
  const command = { name: checked.name, args: checked.args };
  // A paired phone's tap is a click too, for the commands marked phone (only the helper can say PHONE: commands.js)
  const runsNow = checked.tier !== "ask" || (checked.phone && source === PHONE_SOURCE);
  if (runsNow && !confirm) return execute(id, source, prepared.run, command);

  if (waiting.length >= MAX_WAITING) {
    const text = "Refused: too many requests are already waiting for you, Sir.";
    addLog({ source, text, no: true });
    return report(id, "refused", text);
  }
  // A voice command has no id from the helper, and every card needs its own: OK finds its card by id
  waiting = [...waiting, { id: id || crypto.randomUUID(), reportId: id, source, command, confirm: !!confirm, text: prepared.text, run: prepared.run, readyAt: Date.now() + ARM_MS, expires: Date.now() + WAITING_MS }];
  changed();
  return report(id, "waiting", "Waiting for an OK in the LOG card");
}

// Takes the card off the list before anything else, so a double click finds nothing the second time
function takeWaiting(id) {
  const card = waiting.find(c => c.id === id);
  if (card) waiting = waiting.filter(c => c !== card);
  return card;
}
export async function approve(id, at = Date.now()) {
  if (at < (waiting.find(c => c.id === id)?.readyAt ?? 0)) return; // too soon to be a click meant for this card
  const card = takeWaiting(id);
  if (card) await execute(card.reportId, card.source, card.run, card.command);
}
export async function cancel(id) {
  const card = takeWaiting(id);
  if (!card) return;
  const text = "Cancelled. Nothing happened.";
  addLog({ source: card.source, text, no: true });
  await report(card.reportId, "cancelled", text);
}
export function expireWaiting(at = Date.now()) {
  for (const card of waiting.filter(c => at > c.expires)) {
    takeWaiting(card.id);
    addLog({ source: card.source, text: `Nobody answered, so I dropped it: ${card.text}`, no: true });
  }
}

export async function undo(entry) {
  if (!entry.undo) return;
  const run = entry.undo;
  const replace = changes => {
    log = log.map(e => (e === entry ? { at: e.at, source: e.source, ...changes } : e));
    saveLog();
    changed();
  };
  delete entry.undo; // the same entry can't be undone twice, even if it was still on screen
  try {
    replace({ text: (await run())?.note || "Undone." });
  } catch (e) {
    replace({ text: failureText(e), no: true });
  }
}

export function addRefused({ name, source }) {
  addLog({ source: sourceName(source), text: `Refused “${String(name).slice(0, REFUSED_NAME_MAX)}”: it isn't on the list, Coolguy. Nothing happened.`, no: true });
}

// Only one window ever connects, so being replaced means something else on this PC opened the stream
export function noteReplaced() {
  addLog({ source: "JARVIS", text: "Another program took over the command line, Sir. Commands may have gone to it. Trying to take it back in a minute.", no: true });
}

export function resetCommandsForTest() {
  waiting = [];
  log = [];
}

export function startCommands() {
  if (isStrayTab()) return; // see core/host.js
  connect();
  setInterval(expireWaiting, EXPIRE_CHECK_MS);
}

function connect() {
  const source = new EventSource("/api/commands/stream");
  let replaced = false;
  const onMessage = fn => e => {
    let data;
    try { data = JSON.parse(e.data); } catch { return; }
    fn(data);
  };
  source.addEventListener("command", onMessage(receiveCommand));
  source.addEventListener("refused", onMessage(addRefused));
  source.addEventListener("replaced", () => {
    replaced = true;
    source.close();
    noteReplaced();
    setTimeout(connect, RETAKE_MS);
  });
  // The browser retries by itself after a dropped connection, but gives up for good on an error status
  source.onerror = () => {
    if (replaced || source.readyState !== EventSource.CLOSED) return;
    setTimeout(connect, RECONNECT_MS);
  };
}
