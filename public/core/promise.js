// The promise (option B of drafts/accountability-draft.html, with A's strip): the morning check-in's ONE THING gets a
// deadline ("by when?": in 2, 4 or 6 hours, or before bed). When it comes, Jarvis asks on Core and the phone (phone-nudges.js
// pushes): DONE (ticks its next step), +1 HOUR (once) or NO. Missed or NO is broken: Core says so all evening and the Gaming
// Deal won't give guilt-free play until the task moves (core/game-deal.js). Moving it after the deadline still counts, as late.
// Every day with a promise is a square in a 14-day strip on the phone: kept, late or broken.
// state.promises: [{ day, id, name, setAt, by, extended, moved, no }], your days (core/shift.js), the last MAX_KEPT.
// The one thing is never a secret task when promised (anchors.js refuses). Made secret later, the promise goes quiet:
// no name on Core, the phone or out loud (`hidden`).
import { state, save, onChange, tallyDay } from "./store.js";
import { hhmm, addDays } from "./dom.js";
import { checkinWindows, oneThing } from "./anchors.js";
import { doStep } from "./next-step.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { addSpeaker, SAY } from "./core-say.js";

const H = 3600 * 1000;
const BY_CHOICES = ["2", "4", "6", "bed"];   // hours from now, rounded up to the hour, or wind-down before bed
export const EXTRA_MS = H;                          // +1 HOUR, once a promise
const STRIP_DAYS = 14;
const MAX_KEPT = 60;

// ---- pure, for tests ----
// The deadline for a choice made at `now`; never after `bedAt` (wind-down)
export function deadlineFor(choice, now, bedAt) {
  if (choice === "bed") return bedAt;
  const d = new Date(+now + Number(choice) * H);
  if (d.getMinutes() || d.getSeconds()) { d.setHours(d.getHours() + 1, 0, 0, 0); }
  return Math.min(+d, bedAt);
}
export const deadline = p => p.by + (p.extended ? EXTRA_MS : 0);
// kept / late (moved after the deadline) / broken (NO, or the day ended) / due (asking now) / open
export function statusOf(p, now = Date.now(), today = p.day) {
  if (p.moved) return p.moved <= deadline(p) ? "kept" : "late";
  if (p.no || p.day < today) return "broken";
  return now >= deadline(p) ? "due" : "open";
}
// The last STRIP_DAYS days, oldest first: "k" kept, "l" late, "b" broken, "" no promise (today open: "")
export function strip(promises, today, now = Date.now()) {
  return Array.from({ length: STRIP_DAYS }, (_, i) => {
    const day = addDays(today, -(STRIP_DAYS - 1 - i)), p = promises.find(x => x.day === day);
    const s = p ? statusOf(p, now, today) : "";
    return { kept: "k", late: "l", broken: "b" }[s] || "";
  });
}

// ---- today's ----
const list = () => state.promises || [];
export const todays = () => list().find(p => p.day === tallyDay()) || null;
const hidden = p => !!state.tasks.find(t => t.id === p.id)?.secret;
function update(change) {
  const day = tallyDay();
  state.promises = list().map(p => (p.day === day ? { ...p, ...change } : p));
  save();
}
export function promiseBy(choice, now = Date.now()) {
  const t = oneThing();
  if (!t) throw new CommandFailure("Pick your one thing first, Dude.");
  if (!BY_CHOICES.includes(choice)) throw new CommandFailure("That's not a time I know.");
  const was = todays();
  if (was && statusOf(was, now) !== "open") throw new CommandFailure("Today's promise stands, Coolguy. No do-overs."); // a new time once due, missed or kept would wipe it
  const bedAt = checkinWindows(new Date(now)).pmTo;
  const p = { day: tallyDay(), id: t.id, name: t.name, setAt: now, by: deadlineFor(choice, now, bedAt), extended: false };
  state.promises = [...list().filter(x => x.day !== p.day), p].slice(-MAX_KEPT);
  save();
  return p;
}
// DONE / +1 HOUR / NO; returns what Jarvis says back
export function answer(kind) {
  const p = todays();
  if (!p || p.moved) throw new CommandFailure("No promise waiting today.");
  if (kind === "hour") {
    if (p.extended) throw new CommandFailure("One extra hour a day, Coolguy. Used it.");
    update({ extended: true, no: false });
    return `One hour. Back at ${hhmm(deadline({ ...p, extended: true }))}. No second extension, Dude.`;
  }
  if (kind === "no") { update({ no: true }); return "Red square. Do it later and it's still kept, late."; }
  doStep(p.id); // its next step, or the task (gone or ticked elsewhere: your word is enough)
  update({ moved: Date.now() });
  return "Kept. Green square. Go play, guilt-free.";
}
// The task moved (ticked, or a step ticked) after the promise was made
function watch() {
  const p = todays();
  if (!p || p.moved) return;
  const t = state.tasks.find(x => x.id === p.id);
  if (t && (t.done || (t.touched || 0) > p.setAt)) update({ moved: Date.now() });
}
// For the Gaming Deal: today's promise when it's broken and the task hasn't moved
export const owedToday = () => { const p = todays(); return p && !hidden(p) && statusOf(p) === "broken" ? p : null; };

export function promiseForPhone(now = Date.now()) {
  const p = todays(), today = tallyDay();
  return { strip: strip(list(), today, now), ...(p && !hidden(p) && { name: p.name, by: deadline(p), extended: !!p.extended, status: statusOf(p, now, today) }) };
}

// ---- Core ----
function sayDue() {
  const p = todays();
  if (!p || hidden(p) || statusOf(p) !== "due") return null;
  const acts = [{ label: "DONE", run: () => answer("done") }, ...(p.extended ? [] : [{ label: "+1 HOUR", run: () => answer("hour"), ghost: true }]), { label: "NO", run: () => answer("no"), ghost: true }];
  return { key: `promise-${p.day}-${deadline(p)}`, text: `⏰ Deadline, Bro. Did you do "${p.name}"?`, acts };
}
function sayBroken() {
  const p = owedToday();
  if (!p) return null;
  return { key: `broken-${p.day}`, text: `You broke today's promise: "${p.name}". Do it now and it still counts, late. No guilt-free gaming till then.`,
    acts: [{ label: "DO IT NOW", run: () => answer("done") }] };
}

export function setupPromise() {
  registerCommand("promise.by", ({ choice }) => ({ text: `Promise · by ${choice === "bed" ? "bed" : `+${choice} h`}`, run() {
    const p = promiseBy(choice);
    return { note: `Promised: ${p.name} by ${hhmm(p.by)}. I'll ask.` };
  } }));
  registerCommand("promise.answer", ({ choice }) => ({ text: `Promise · ${choice}`, run: () => ({ note: answer(choice) }) }));
  addSpeaker(SAY.ASK - 4, sayDue);         // after a nag, before anything else
  addSpeaker(SAY.OFFER + 4, sayBroken);    // all evening, when nothing more urgent has the line
  onChange(watch); // the deadline comes by the clock: anchors.js refreshes Core every minute
}
