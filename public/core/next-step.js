// Core's next step (option 2 of drafts/less-to-read-full-draft.html, with the hidden note kept): instead of a wall of
// lines, Core says one step to do now, big, with DONE / NOT NOW and today's wins. The oldest open task goes first (a
// rotting one gets roasted), its first open step is the step. NOT NOW passes it over until tomorrow. Never a secret
// task: the card is always in view. Words are fixed lists, no Claude. No DOM here, so it can be tested under Node.
import { state, save, tallyDay } from "./store.js";
import { rotDays, rotTier, touchTask } from "./task-rot.js";
import { setTaskDone } from "./task-done.js";

export const DAY_GOAL = 5; // win squares in Core: steps or tasks done today
const NICKS = ["Meatbag", "Sir", "Dude", "Bro", "Coolguy"];
const PUSH = [
  "Ten minutes, {n}. Then you can go back to doing nothing.",
  "One step. That's the whole ask, {n}.",
  "Small step. Huge, for a Meatbag.",
  "Do it now and I'll stop looking at you like that, {n}.",
];
const ROT = [null, [
  "{d} days old and starting to smell, {n}.",
  "{d} days untouched. Mould makes more progress, {n}.",
], [
  "Day {d} of rotting. Archaeologists are interested, {n}.",
  "{d} days. I've seen milk with a better work ethic, {n}.",
], [
  "{d} days. It's not a task now, {n}, it's a roommate.",
  "{d} days. Do a step or bin it, {n}.",
]];
const ALL_STEPS = "Every step done. Tick it off and bask in it, {n}.";
const PRAISE = ["Step done. Next one's up.", "Look at you, functioning.", "Progress. Call the newspapers, {n}.", "Keep this up and I'll need new insults."];
const WON = "That's the day won, {n}. Insults suspended.";

const fill = (text, k, days) => text.replace("{d}", days).replace("{n}", NICKS[k % NICKS.length]);
const skippedToday = () => (state.nextSkip?.day === tallyDay() ? state.nextSkip.ids : []);

// Open, normal tasks: today's one thing first (the promise, core/promise.js), then least recently moved first; ones
// passed over today go last (all passed over: back in order)
export function nextTasks(tasks, skipped = [], now = Date.now(), oneId = null) {
  const first = t => (oneId != null && String(t.id) === String(oneId) ? 0 : 1);
  const open = (tasks || []).filter(t => !t.done && !t.secret).sort((a, b) => first(a) - first(b) || rotDays(b, now) - rotDays(a, now) || a.id - b.id);
  return [...open.filter(t => !skipped.includes(t.id)), ...open.filter(t => skipped.includes(t.id))];
}

// The step to show: the first open sub-step, or the task itself when it has none. `at` steps of `of` are done.
export function stepOf(t) {
  const subs = t.subs || [];
  if (!subs.length) return { name: t.name, at: 0, of: 1 };
  const open = subs.find(s => !s.done);
  return { name: open ? open.name : null, at: subs.filter(s => s.done).length, of: subs.length };
}

// The headline: the first word plain, the rest lit ("Pick" / "the one to cancel.")
export function headline(name) {
  const [first, ...rest] = String(name).trim().split(/\s+/);
  const tail = rest.join(" ");
  return { first, rest: tail ? tail.replace(/[.!?]*$/, ".") : "" };
}

// The small line under it: a roast for a rotting task, a push otherwise (picked by the task's id and age, so it holds still)
export function subLine(t, now = Date.now()) {
  const days = rotDays(t, now), k = Number(t.id) + days;
  if (stepOf(t).name === null) return fill(ALL_STEPS, k, days);
  const lines = ROT[rotTier(days)] || PUSH;
  return fill(lines[k % lines.length], k, days);
}

export const winsToday = () => (state.doneToday || []).length + (state.stepWins?.day === tallyDay() ? state.stepWins.n : 0);

// What Core shows now, or null when the list is empty
export function nextStep(now = Date.now()) {
  const t = nextTasks(state.tasks, skippedToday(), now, state.oneThing?.id)[0];
  if (!t) return null;
  const days = rotDays(t, now);
  return { task: t, step: stepOf(t), days, rotting: rotTier(days) > 0, sub: subLine(t, now), wins: winsToday() };
}

// DONE: ticks the step (or the task when it has no steps, or all are done). Returns what Jarvis says back.
export function doStep(id) {
  const t = state.tasks.find(x => x.id === id && !x.done && !x.secret);
  if (!t) return null;
  const open = (t.subs || []).find(s => !s.done);
  if (open) {
    t.subs = t.subs.map(s => (s.id === open.id ? { ...s, done: true } : s));
    touchTask(t);
    save();
  } else setTaskDone(t.id, true);
  const k = winsToday();
  return fill(k === DAY_GOAL ? WON : PRAISE[k % PRAISE.length], k, 0);
}

// NOT NOW: passed over for the rest of your day
export function skipStep(id) {
  state.nextSkip = { day: tallyDay(), ids: [...skippedToday().filter(x => x !== id), id] };
  save();
}
