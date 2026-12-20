// The day's anchors (starred ideas of drafts/nag-daily-draft.html, D):
//   - two check-ins on the phone (public/phone/checkin.js): one after waking or after the night shift, one before bed.
//     3 taps each; the evening one picks tomorrow's ONE THING and makes the PC wrap-up optional (timer-wrapup.js shows it).
//   - the bedtime guard: from 30 min before bedtime (wind-down on night days) while you're still at the PC, Core turns red
//     and says so; the helper pushes "Bed, Meatbag." to the phone at the same time (phone-nudges.js).
// atPC (from the window's away/back) and the check-in windows go to the helper with the phone snapshot.
import { state, save, onChange } from "./store.js";
import { dayKey } from "./dom.js";
import { dayView } from "./shift.js";
import { onHostCommand } from "./host.js";
import { registerCommand, CommandFailure } from "./commands.js";
import { addSpeaker, SAY, refreshSay } from "./core-say.js";
import { nagView } from "./nags.js";

const H = 3600 * 1000;
const AM_DELAY_MS = 15 * 60 * 1000, AM_LEN_MS = 3 * H;   // morning: from 15 min after waking (or the shift ending), for 3 h
const PM_BEFORE_MS = 2 * H, PM_UNTIL_MS = 30 * 60 * 1000; // evening: from 2 h before bed to wind-down
const WIND_DOWN_MS = 30 * 60 * 1000, BED_LATE_MS = 3 * H;  // phone-nudges.js uses the same
const NIGHT_SHIFT_MS = 7 * H;                              // a night day's sleep (14:00) is 7 h after the shift ends (07:00)
const TICK_MS = 60 * 1000;

let atPC = true;
export const isAtPC = () => atPC;

// The two windows for the day `now` is in. A pure function (no DOM), tested in test/anchors.test.mjs.
export function checkinWindows(now = new Date(), weeks = state.shiftWeeks) {
  const v = dayView(now, weeks), sleep = +v.sleep;
  const morning = v.kind === "night" ? sleep - NIGHT_SHIFT_MS : +v.wake;
  return { day: dayKey(new Date(sleep)), amFrom: morning + AM_DELAY_MS, amTo: morning + AM_DELAY_MS + AM_LEN_MS,
    pmFrom: sleep - PM_BEFORE_MS, pmTo: sleep - PM_UNTIL_MS, wake: +v.wake, sleep };
}

const checkinsFor = day => (state.checkins?.day === day ? state.checkins : { day, morning: false, evening: false });
// The Jarvis streak: days with a check-in, in a row. Today not checked in yet doesn't break it until the day is over.
const MAX_STREAK_DAYS = 400;
const dayBefore = day => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() - 1); return dayKey(d); };
export function jarvisStreak(today) {
  const days = new Set(state.jarvisDays || []);
  let day = days.has(today) ? today : dayBefore(today), n = 0;
  while (days.has(day) && n < MAX_STREAK_DAYS) { n++; day = dayBefore(day); }
  return n;
}
const countDay = day => { if (!(state.jarvisDays || []).includes(day)) state.jarvisDays = [...(state.jarvisDays || []), day].slice(-MAX_STREAK_DAYS); };

export const oneThing = () => state.tasks.find(t => String(t.id) === String(state.oneThing?.id) && !t.done && !t.secret) || null;

// For the phone snapshot: the windows, which are done, today's one thing and how many tasks were ticked today
export function checkinForPhone(now = new Date()) {
  let w;
  try { w = checkinWindows(now); } catch { return null; }
  const c = checkinsFor(w.day);
  return { day: w.day, amFrom: w.amFrom, amTo: w.amTo, pmFrom: w.pmFrom, pmTo: w.pmTo, morning: c.morning, evening: c.evening,
    one: oneThing() ? String(oneThing().id) : "", doneToday: (state.doneToday || []).length, streak: jarvisStreak(w.day) };
}

export function registerAnchorCommands() {
  registerCommand("day.one", ({ id }) => {
    const t = state.tasks.find(x => String(x.id) === id && !x.done);
    if (!t || t.secret) throw new CommandFailure("That task isn't on the list any more, Dude.");
    const before = state.oneThing;
    return { text: `One thing · ${t.name}`, run() {
      state.oneThing = { id: t.id, at: Date.now() };
      save();
      return { note: `Your one thing: ${t.name}.`, undo() { state.oneThing = before; save(); return { note: "One thing put back." }; } };
    } };
  });
  registerCommand("day.checkin", ({ choice }) => ({ text: `Check-in · ${choice}`, run() {
    const w = checkinWindows(), c = checkinsFor(w.day);
    state.checkins = { ...c, [choice]: true, [`${choice}At`]: Date.now() };
    countDay(w.day);
    save();
    return { note: choice === "morning" ? "Checked in. Go get it." : "Checked in. Wind down, Meatbag." };
  } }));
}

// Bedtime: Core's line and its red dial, while you're at the PC from wind-down to 3 h past bedtime
function bedtimeNow(now = Date.now()) {
  if (!atPC || nagView().nudges?.bedtime === false) return null;
  try {
    const { sleep } = checkinWindows(new Date(now));
    return now >= sleep - WIND_DOWN_MS && now < sleep + BED_LATE_MS ? sleep : null;
  } catch { return null; }
}
function sayBedtime(now = Date.now()) {
  const sleep = bedtimeNow(now);
  if (sleep == null) return null;
  const min = Math.round((sleep - now) / 60000);
  return { key: `bed-${sleep}`, text: min > 0 ? `🛏 Bed in ${min} min, Meatbag. Wrap it up.` : `🛏 Bedtime was ${-min} min ago. Bed, Meatbag. The PC will still be here.` };
}
function sayOneThing() {
  const t = oneThing();
  if (!t) return null;
  const subs = t.subs || [], step = subs.find(s => !s.done); // the next small step beats the whole project
  return { key: `one-${t.id}`, text: step ? `☝ Next: ${step.name} · ${t.name} ${subs.length - subs.filter(s => !s.done).length}/${subs.length}` : `☝ Today's one thing: ${t.name}` };
}

export function setupAnchors(coreCard) {
  onHostCommand("away", () => { atPC = false; refreshSay(); });
  onHostCommand("back", () => { atPC = true; refreshSay(); });
  registerAnchorCommands();
  addSpeaker(SAY.ASK - 6, sayBedtime); // above the nags: sleep wins
  addSpeaker(SAY.OFFER + 5, sayOneThing); // last: only when nothing else needs Core's line
  const paint = () => coreCard?.classList.toggle("bedtime", bedtimeNow() != null);
  paint();
  onChange(paint);
  setInterval(() => { paint(); refreshSay(); }, TICK_MS);
}
