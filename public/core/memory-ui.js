// Settings → Memory: what Jarvis memory keeps (one switch per source), how much it holds, and forgetting a day or
// everything. Starts the page's sync (core/memory-sync.js). Searching lives in the Claude card (widgets/claude-recall.js).
import { el } from "./dom.js";
import { postJson } from "./api.js";
import { addSetting, onSettingsOpen } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, toggle, hint, sub, miniButton, lineForm } from "./settings-ui.js";
import { memoryOn, setMemoryOn, syncMemory, startMemorySync } from "./memory-sync.js";
import { MEMORY_KINDS, DAY_PATTERN } from "./memory-kinds.js";

const CONFIRM_MS = 4000; // FORGET EVERYTHING needs a second click within this
const DAY = new RegExp(DAY_PATTERN);

let stats = null, message = "", armedUntil = 0;

async function loadStats() {
  try {
    const r = await postJson("/api/memory/stats", {});
    stats = r.ok ? await r.json() : null;
  } catch { stats = null; }
  refreshSettings("memory");
}

async function forget(body) {
  try {
    const r = await postJson("/api/memory/forget", body);
    const answer = await r.json().catch(() => ({}));
    message = !r.ok ? answer.error || "The helper refused" : answer.skipped ? "Test copy: nothing forgotten." : `Forgot ${answer.removed} item${answer.removed === 1 ? "" : "s"}.`;
    if (answer.stats) stats = answer.stats;
  } catch { message = "Can't reach the helper."; }
  refreshSettings("memory", { force: true }); // the day box still has the focus
}

function render() {
  const on = memoryOn(), nodes = [];
  nodes.push(hint(stats ? `${stats.total} items over ${stats.days} days${stats.first ? `, since ${stats.first}` : ""}. Kept only on this PC, in memory.db.` : "Kept only on this PC, in memory.db."));
  nodes.push(sub("KEEPS"));
  for (const { kind, label, keeps } of MEMORY_KINDS) {
    const line = row(label, toggle(on[kind], next => { setMemoryOn(kind, next); refreshSettings("memory"); syncMemory().then(loadStats); }));
    line.title = keeps;
    nodes.push(line);
  }
  nodes.push(hint("Never kept: the clipboard history, mail and calendar text, Claude's answers, your voice. Off stops new items; forget removes old ones."));
  nodes.push(sub("FORGET"));
  nodes.push(lineForm({ placeholder: "YYYY-MM-DD", label: "FORGET DAY", type: "date", onSubmit: text => { if (DAY.test(text)) forget({ day: text }); } }));
  const armed = Date.now() < armedUntil;
  nodes.push(row("Everything in memory", miniButton(armed ? "SURE? CLICK AGAIN" : "FORGET EVERYTHING", () => {
    if (Date.now() < armedUntil) { armedUntil = 0; forget({ all: true }); return; }
    armedUntil = Date.now() + CONFIRM_MS;
    refreshSettings("memory");
    setTimeout(() => refreshSettings("memory"), CONFIRM_MS);
  }, true)));
  if (message) nodes.push(el("p", "set-hint", message));
  return nodes;
}

export function setupMemory() {
  addSetting("memory", render);
  onSettingsOpen(() => { message = ""; loadStats(); });
  startMemorySync();
}
