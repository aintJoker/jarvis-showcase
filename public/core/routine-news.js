// "Do it, tell me after" for the routines that change your accounts (helper: week-plan.js, inbox-sort.js): when one of
// them has just done something, Core says so with UNDO, and the toast says it too if the dashboard can't be seen.
// The words are the receipt's own (counts only, made by the helper). Seen receipts are kept in state so a restart
// doesn't tell you twice. Pure enough to test: newsFor() decides, the rest wires it up.
import { state, save } from "./store.js";
import { addSpeaker, refreshSay, SAY } from "./core-say.js";
import { showToast } from "./toast.js";
import { onRoutinesChange, routinePost } from "./routines.js";

const TELL = new Set(["weekplan", "inbox", "bigshop"]);
const SHOW_MS = 30 * 60 * 1000;   // Core keeps the line this long, unless you answer it
const FRESH_MS = 6 * 3600 * 1000; // older receipts are only marked seen (e.g. the first start after this was added)
const KEEP_SEEN = 50;
const OPENERS = { weekplan: "Done, Meatbag.", inbox: "Done, Sir.", bigshop: "Booked, Bro." };

let shown = null; // { id, text, routine, canUndo, until }

// The receipts worth telling about now: done by a TELL routine, recent, not seen before
export const newsFor = (receipts, seen, now = Date.now()) =>
  (receipts || []).filter(r => TELL.has(r.routine) && r.status === "done" && !seen.includes(r.id) && now - r.at < FRESH_MS);

const lineOf = r => `${OPENERS[r.routine]} ${r.text}.`;

function markSeen(ids) {
  state.routineSeen = [...ids, ...(state.routineSeen || [])].slice(0, KEEP_SEEN);
  save();
}
function undo(r) {
  shown = null;
  refreshSay();
  routinePost("undo", { id: r.id });
}
const acts = r => [{ label: "FINE", run: () => { shown = null; refreshSay(); } }, ...(r.canUndo ? [{ label: "UNDO", run: () => undo(r) }] : [])];

function onReceipts({ receipts }) {
  const seen = state.routineSeen || [];
  const old = (receipts || []).filter(r => TELL.has(r.routine) && !seen.includes(r.id) && !newsFor([r], seen).length).map(r => r.id);
  const fresh = newsFor(receipts, seen);
  if (old.length || fresh.length) markSeen([...old, ...fresh.map(r => r.id)]);
  const r = fresh[0];
  if (!r) return;
  shown = { ...r, until: Date.now() + SHOW_MS };
  refreshSay();
  showToast(lineOf(r), { acts: acts(r) });
}

function sayNews() {
  if (!shown || Date.now() > shown.until) return null;
  return { key: "routine-news-" + shown.id, text: lineOf(shown), acts: acts(shown) };
}

export function setupRoutineNews() {
  addSpeaker(SAY.ASK - 6, sayNews);
  onRoutinesChange(onReceipts);
}
