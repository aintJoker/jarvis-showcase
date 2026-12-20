// Jarvis memory, the page's side: what the page knows about today goes to the helper's memory.db (memory.js) every
// SYNC_MS and at FINISH DAY. The helper adds what it reads itself (learning notes, Claude Code's memory files).
// Sending the same day again changes nothing; a task you UNDO or an emptied notes pad drops out ("replace" scopes).
// No DOM here, so it can be tested under Node (test/memory-sync.test.mjs). Settings: core/memory-ui.js.
import { state, save } from "./store.js";
import { shownDone } from "./secret-tasks.js";
import { loadClips } from "./clips-store.js";
import { postJson } from "./api.js";
import { dayKey } from "./dom.js";
import { isStrayTab } from "./host.js";
import { MEMORY_KINDS } from "./memory-kinds.js";

const SYNC_MS = 10 * 60 * 1000;
const FIRST_SYNC_MS = 15 * 1000; // after the cards have mounted and the brief may have loaded
const DEFAULTS = Object.fromEntries(MEMORY_KINDS.map(k => [k.kind, k.on]));

export const memoryOn = () => ({ ...DEFAULTS, ...state.memory?.on });
export function setMemoryOn(kind, on) {
  state.memory = { ...state.memory, on: { ...memoryOn(), [kind]: !!on } };
  save();
}

// A short stable id for a pinned text, so pinning it again doesn't add a second entry (FNV-1a, 32 bits)
export function textId(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

// Everything the page sends in one routine sync. A kind that's off sends nothing and replaces nothing: switching
// it off stops new entries; Forget in the settings removes old ones.
export function snapshot() {
  const on = memoryOn(), day = state.day;
  const entries = [], replace = [];
  if (on.task) {
    replace.push({ kind: "task", day });
    entries.push(...shownDone().map(t => ({ kind: "task", ref: `task:${t.id}`, day, title: t.name }))); // a secret task is never kept in memory
  }
  if (on.note) {
    replace.push({ kind: "note", day });
    const text = String(state.notes || "").trim();
    if (text) entries.push({ kind: "note", ref: `note:${day}`, day, title: "Notes", body: text });
  }
  // The brief keeps its plain calendar date on purpose (store.js's today()): it's meant to come after a night shift
  const brief = state.brief;
  if (on.brief && brief?.day && brief.lines?.length) {
    entries.push({ kind: "brief", ref: `brief:${brief.day}`, day: brief.day, title: "Morning brief", body: brief.lines.join(" ") });
  }
  if (on.pin) {
    replace.push({ kind: "pin" });
    entries.push(...loadClips().items.filter(i => i.pinned).map(i => ({ kind: "pin", ref: `pin:${textId(i.t)}`, day: dayKey(new Date(i.at || Date.now())), at: i.at, title: "Pinned", body: i.t })));
  }
  return { entries, replace, helperKinds: { learning: on.learning, decision: on.decision } };
}

// FINISH DAY in the wrap-up: one line for the day, replacing an earlier one if you finish twice
export function wrapUpEntry({ sessions, minutes, done, open }) {
  const day = state.day;
  const body = `${sessions} focus sessions (${minutes} min). Done: ${done.join("; ") || "nothing ticked off"}. Still open: ${open.join("; ") || "nothing"}.`;
  return { kind: "wrapup", ref: `wrapup:${day}`, day, title: "Wrap-up", body };
}

// A plain browser tab on the real port has its own, empty localStorage and would replace today's tasks with nothing
async function send(body) {
  if (isStrayTab()) return null;
  try {
    const r = await postJson("/api/memory/sync", body);
    return r.ok ? await r.json() : null;
  } catch { return null; } // the helper is down: the next sync sends the same again
}

export const syncMemory = () => send(snapshot());
export function rememberWrapUp(facts) {
  if (memoryOn().wrapup) send({ entries: [wrapUpEntry(facts)] });
}
// A question typed or spoken to the Claude card, when that's switched on. Claude's answer is never kept.
export function rememberQuestion(text) {
  if (!memoryOn().question || !String(text).trim()) return;
  send({ entries: [{ kind: "question", ref: `question:${Date.now()}`, day: state.day, title: "Asked Claude", body: String(text).trim() }] });
}

export function startMemorySync() {
  if (isStrayTab()) return;
  setTimeout(syncMemory, FIRST_SYNC_MS);
  setInterval(syncMemory, SYNC_MS);
}

export const searchMemory = async (query, signal) => {
  const r = await postJson("/api/memory/search", { query }, signal);
  if (!r.ok) throw new Error("The helper refused the search");
  return r.json();
};
