// Teach Jarvis (option 3 of drafts/jarvis-next-draft.html): Jarvis notices what you add by hand again and again
// (core/habits.js) and offers to do it. An offer shows on Core's line (one at a time, at most one new one a day) and in
// the LOG card: ASK ME FIRST, JUST DO IT or NO (a NO is never asked again). A learned routine then runs by itself:
// AUTO adds the task / shopping item on its day; ASK puts it on Core's line, and after OKS_FOR_AUTO yeses offers AUTO.
// state.habitLog: what you added ({ kind, name, at }), without secret tasks or what a routine added.
// state.teach: { rules: [{ id, kind, name, weekday?, every?, mode, oks, lastRun, noAuto? }], no: [ids], shown: { id: day },
//   offerDay: the day Core last showed a new offer }
import { state, save, onChange, addTask, today } from "./store.js";
import { addItem } from "./shopping.js";
import { findHabits, habitKey, habitText, WEEKDAYS } from "./habits.js";
import { addSpeaker, refreshSay, SAY } from "./core-say.js";
import { addSetting } from "./settings-registry.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { row, seg, hint, sub, miniButton } from "./settings-ui.js";

const LOG_MAX = 500, LOG_DAYS = 90, OKS_FOR_AUTO = 4, CHECK_MS = 60 * 60 * 1000;
const DAY_MS = 864e5;
const seen = new Set();      // task and shopping ids already looked at
const madeByTeach = new Set(); // ids a routine added: not habits of yours
const teach = () => state.teach || { rules: [], no: [], shown: {} };
const setTeach = change => { state.teach = { ...teach(), ...change }; save(); };

// ---- the log: new tasks and shopping items, looked at a tick later (a gift task is made secret just after it's added) ----
function noteNew() {
  const fresh = [
    ...state.tasks.filter(t => !seen.has("t" + t.id)).map(t => ({ key: "t" + t.id, kind: "task", item: t })),
    ...state.shopping.filter(i => !seen.has("s" + i.id)).map(i => ({ key: "s" + i.id, kind: "shop", item: i })),
  ];
  if (!fresh.length) return;
  fresh.forEach(f => seen.add(f.key));
  const mine = fresh.filter(f => !f.item.secret && !f.item.from && !madeByTeach.has(f.key)).map(f => ({ kind: f.kind, name: f.item.name, at: Date.now() }));
  if (!mine.length) return;
  const cutoff = Date.now() - LOG_DAYS * DAY_MS;
  state.habitLog = [...(state.habitLog || []).filter(e => e.at > cutoff), ...mine].slice(-LOG_MAX);
  save();
}

// ---- offers ----
const known = id => teach().no.includes(id) || teach().rules.some(r => r.id === id);
export const pendingOffers = () => findHabits(state.habitLog || []).filter(h => !known(h.id));
// Core shows an offer already shown before, or a new one if none was first shown today
function coreOffer() {
  const { shown } = teach(), offers = pendingOffers();
  return offers.find(h => shown[h.id]) || (teach().offerDay === today() ? null : offers[0]);
}
export const offerText = h => `You add “${h.name}”${h.kind === "shop" ? " to shopping" : ""} ${habitText(h)}. Want me to do it?`;

export function answer(h, choice) { // "ask" | "auto" | "no"
  const { shown, ...rest } = teach(), { [h.id]: _, ...left } = shown;
  if (choice === "no") setTeach({ ...rest, shown: left, no: [...rest.no, h.id] });
  else setTeach({ ...rest, shown: left, rules: [...rest.rules, { ...h, mode: choice, oks: 0, lastRun: today() }] });
  if (choice === "auto") runDue();
}
const setRule = (id, change) => { setTeach({ rules: teach().rules.map(r => (r.id === id ? { ...r, ...change } : r)) }); if (change.mode === "auto") runDue(); };
const setRuleMode = (id, mode) => mode === "off" ? setTeach({ rules: teach().rules.filter(r => r.id !== id), no: [...teach().no, id] }) : setRule(id, { mode });
const forgetNos = () => setTeach({ no: [] });
export const rules = () => teach().rules;

// ---- running learned routines ----
const lastAdded = name => Math.max(0, ...(state.habitLog || []).filter(e => e.kind === "shop" && habitKey(e.name) === habitKey(name)).map(e => e.at));
function isDue(r, now = new Date()) {
  if (r.lastRun === today()) return false;
  if (r.kind === "task") return now.getDay() === r.weekday && !state.tasks.some(t => habitKey(t.name) === habitKey(r.name));
  const ran = r.lastRun ? new Date(`${r.lastRun}T00:00`).getTime() : 0; // local midnight, not UTC
  return now - Math.max(lastAdded(r.name), ran) >= r.every * DAY_MS && !state.shopping.some(i => !i.done && habitKey(i.name) === habitKey(r.name));
}
function runRule(r) {
  try {
    const item = r.kind === "task" ? addTask(r.name) : addItem(r.name);
    madeByTeach.add((r.kind === "task" ? "t" : "s") + item.id);
  } catch {} // already on the list: fine
}
function runDue() {
  for (const r of rules().filter(r => r.mode === "auto" && isDue(r))) { runRule(r); setRule(r.id, { lastRun: today() }); }
  refreshSay();
}

// An ASK routine answered on Core's line or in the phone's shopping mode
const okRule = r => { runRule(r); setRule(r.id, { lastRun: today(), oks: r.oks + 1 }); };
const skipRule = r => setRule(r.id, { lastRun: today() });
// The phone's shopping mode asks about these (core/phone-snapshot.js)
export const dueShopping = () => rules().filter(r => r.kind === "shop" && r.mode === "ask" && isDue(r));
function dueByName(name) {
  const r = dueShopping().find(r => habitKey(r.name) === habitKey(name));
  if (!r) throw new CommandFailure("That one isn't due any more.");
  return r;
}

// Core: today's ASK routines first, then "always do it?" after enough yeses, then a new offer
function sayAsk() {
  const r = rules().find(r => r.mode === "ask" && isDue(r));
  if (!r) return null;
  const where = r.kind === "task" ? "to tasks" : "to shopping";
  return { key: `teach-${r.id}-${today()}`, text: `${r.kind === "task" ? `It's ${WEEKDAYS[r.weekday]}` : "Running low, I guess"}. Add “${r.name}” ${where}?`, acts: [
    { label: "ADD", run: () => okRule(r) }, { label: "NOT TODAY", run: () => skipRule(r) },
  ] };
}
function sayOffer() {
  const up = rules().find(r => r.mode === "ask" && r.oks >= OKS_FOR_AUTO && !r.noAuto);
  if (up) return { key: `teach-auto-${up.id}`, text: `You've said yes to “${up.name}” ${up.oks} times. Shall I just do it from now on?`, acts: [
    { label: "JUST DO IT", run: () => setRule(up.id, { mode: "auto" }) }, { label: "KEEP ASKING", run: () => setRule(up.id, { noAuto: true }) },
  ] };
  const h = coreOffer();
  if (!h) return null;
  // Marked shown (old marks of offers that no longer qualify are dropped)
  if (!teach().shown[h.id]) queueMicrotask(() => setTeach({ shown: Object.fromEntries([...pendingOffers().filter(o => teach().shown[o.id]).map(o => [o.id, teach().shown[o.id]]), [h.id, today()]]), offerDay: today() }));
  return { key: `teach-offer-${h.id}`, text: offerText(h), acts: [
    { label: "ASK ME FIRST", run: () => answer(h, "ask") }, { label: "JUST DO IT", run: () => answer(h, "auto") }, { label: "NO", run: () => answer(h, "no") },
  ] };
}

export function setupTeach() {
  state.tasks.forEach(t => seen.add("t" + t.id));
  state.shopping.forEach(i => seen.add("s" + i.id));
  onChange(() => setTimeout(noteNew));
  addSpeaker(SAY.ASK, sayAsk);
  addSpeaker(SAY.OFFER, sayOffer);
  runDue();
  setInterval(runDue, CHECK_MS);
  registerCommand("teach.add", ({ name }) => ({ text: `Shopping · ${name} (usual)`, run() { const r = dueByName(name); okRule(r); return { note: `${r.name} is on the list.` }; } }));
  registerCommand("teach.skip", ({ name }) => ({ text: `Not today · ${name}`, run() { const r = dueByName(name); skipRule(r); return { note: "Fine. I'll ask next time." }; } }));
  addSetting("routines", () => [
    sub("LEARNED FROM YOU"),
    ...rules().map(r => row(`${r.name} · ${habitText(r)}`, seg([["off", "FORGET"], ["ask", "ASK"], ["auto", "AUTO"]], r.mode, m => setRuleMode(r.id, m)))),
    hint(rules().length ? `ASK: Core asks on the day. After ${OKS_FOR_AUTO} yeses Jarvis offers AUTO.` : "Nothing yet. When you add the same thing by hand again and again, Jarvis offers to do it for you."),
    ...(teach().no.length ? [miniButton(`ASK AGAIN ABOUT ${teach().no.length} NO${teach().no.length > 1 ? "S" : ""}`, forgetNos)] : []),
  ]);
}
