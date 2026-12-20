// The page's side of the routines (helper: routines.js, downloads-sorter.js, bill-radar.js): one copy of what
// GET /api/routines says, refreshed every POLL_MS and after every click, for the LOG card, the BILLS card and ⚙.
// The modes are set in ⚙ → ROUTINES (added here), never on a card.
import { postJson } from "./api.js";
import { addSetting } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, seg, hint, miniButton } from "./settings-ui.js";

const POLL_MS = 30 * 1000;
const MODES = [["off", "OFF"], ["ask", "ASK"], ["auto", "AUTO"]];
let data = { routines: [], receipts: [], bills: { bills: [], files: [] } };
const listeners = new Set();

export const getRoutines = () => data;
export const onRoutinesChange = fn => { listeners.add(fn); fn(data); };

async function refresh() {
  try {
    const r = await fetch("/api/routines");
    if (!r.ok) return;
    data = await r.json();
    listeners.forEach(fn => fn(data));
    refreshSettings("routines");
  } catch { /* helper restarting: the next poll tries again */ }
}

// POST /api/routines/<what>, then a fresh copy. Resolves with the helper's answer ({ ok, error }).
export async function routinePost(what, body) {
  const answer = await postJson(`/api/routines/${what}`, body).then(r => r.json()).catch(() => ({ ok: false, error: "The helper didn't answer" }));
  await refresh();
  return answer;
}

export function setupRoutines() {
  refresh();
  setInterval(refresh, POLL_MS);
  addSetting("routines", () => data.routines.length ? [
    ...data.routines.flatMap(r => [row(r.name, seg(MODES, r.mode, mode => routinePost("mode", { id: r.id, mode }))), hint(r.about)]),
    hint("ASK: what a routine wants to do waits in the LOG card. AUTO: it does it and leaves a receipt with UNDO."),
    ...data.routines.filter(r => r.mode !== "off").map(r => miniButton(`RUN ${r.name.toUpperCase()} NOW`, () => routinePost("run", { id: r.id }))),
  ] : [hint("Looking for routines…")]);
}
