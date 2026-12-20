// Shift mode: what kind of day it is and where you are in it, worked out from the all-day "Work week" events.
// A work week is 7 night shifts, 23:00 to 07:00, one starting on each date from the event's start up to its end
// (Google's end date is exclusive). "Today" for the day's tally runs from waking up, not from midnight (logicalDay).
// The brief keeps the plain date on purpose: it's meant to arrive after the shift.
import { dayKey, addDays } from "./dom.js";

const WORK_WEEK = /^\s*work week\s*$/i;
const KEEP_WEEKS_MS = 14 * 24 * 3600 * 1000; // long enough to know that yesterday was a shift
const ROLLOVER_HOUR = 4;  // on an ordinary day, this counts as the night before until 04:00
const SHIFT_UP_HOUR = 22; // up for the shift: on a shift date, the next day starts here
export const LAMPS = { night: "#38b6ff", first: "#ffb52e", last: "#ffb52e", off: "#39f27a" };

const at = (key, hour, minute = 0) => new Date(`${key}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`);
const weekOf = (key, weeks) => (weeks || []).find(w => w.start <= key && key < w.end);
const daysBetween = (a, b) => Math.round((at(b, 12) - at(a, 12)) / (24 * 3600 * 1000));

// `kind`, `label`, the current `phase` with `countLabel` and `leftMs` to the next change, and `fraction`: how far
// from waking (`wake`) to sleep (`sleep`). `quiet` means you're not at the PC, so notices can wait.
export function dayView(now, weeks) {
  const today = dayKey(now), yesterday = addDays(today, -1), tomorrow = addDays(today, 1);
  const shift = key => !!weekOf(key, weeks);
  const night = key => {
    const week = weekOf(key, weeks);
    return `Night ${daysBetween(week.start, key) + 1}/${daysBetween(week.start, week.end)}`;
  };
  const make = (kind, label, wake, sleep, phase, countLabel, next, extra) => ({
    kind, label, wake, sleep, phase, countLabel,
    leftMs: next - now,
    fraction: Math.min(1, Math.max(0, (now - wake) / (sleep - wake))),
    asleep: phase === "ASLEEP" || phase === "NAP",
    quiet: phase === "ASLEEP" || phase === "NAP" || phase === "AT WORK",
    ...extra,
  });
  const nightDay = (shiftDate, phase, countLabel, next, label = night(shiftDate)) =>
    make("night", label, at(shiftDate, SHIFT_UP_HOUR), at(addDays(shiftDate, 1), 14), phase, countLabel, next);

  if (shift(yesterday) && now < at(today, 7)) return nightDay(yesterday, "AT WORK", "Home in", at(today, 7));
  if (shift(today) && now >= at(today, 23)) return nightDay(today, "AT WORK", "Home in", at(tomorrow, 7));
  if (shift(today) && now >= at(today, SHIFT_UP_HOUR)) return nightDay(today, "UP", "Shift in", at(today, 23));
  if (shift(yesterday) && shift(today)) {
    const label = night(today);
    if (now < at(today, 13, 30)) return nightDay(yesterday, "HOME", "Wind down in", at(today, 13, 30), label);
    if (now < at(today, 14)) return nightDay(yesterday, "WIND DOWN", "Sleep in", at(today, 14), label);
    return nightDay(yesterday, "ASLEEP", "Up in", at(today, SHIFT_UP_HOUR), label);
  }
  if (shift(today)) { // the first Monday: an ordinary morning, then a nap before the first shift
    const wake = at(today, 7), nap = at(today, 16);
    if (now < wake) return make("first", "First Monday", wake, nap, "ASLEEP", "Up in", wake);
    if (now < nap) return make("first", "First Monday", wake, nap, "DAY", "Nap in", nap);
    return make("first", "First Monday", wake, nap, "NAP", "Up in", at(today, SHIFT_UP_HOUR));
  }
  const [kind, label, name] = shift(yesterday) ? ["last", "Last Monday", "REST DAY"] : ["off", "Off day", "DAY OFF"];
  const wake = at(today, 7), bed = at(today, 23);
  if (now < wake) return make(kind, label, wake, bed, "ASLEEP", "Up in", wake);
  if (now < bed) return make(kind, label, wake, bed, name, "Bedtime in", bed);
  return make(kind, label, wake, bed, "ASLEEP", "Up in", at(tomorrow, 7));
}

// The date whose tally you're in. On a shift date the next day starts when you get up for the shift; otherwise
// the day lasts until the small hours, unless the night before was a shift.
export function logicalDay(now, weeks) {
  const today = dayKey(now), yesterday = addDays(today, -1);
  if (weekOf(today, weeks) && now.getHours() >= SHIFT_UP_HOUR) return addDays(today, 1);
  if (now.getHours() < ROLLOVER_HOUR && !weekOf(yesterday, weeks)) return yesterday;
  return today;
}

// Adds the calendar's work weeks to the ones already known, so a calendar that can't load (or only shows a few days)
// doesn't lose them, and drops the old ones. Returns the same list if nothing changed, so callers can skip the save.
export function mergeWeeks(known, events, now = new Date()) {
  const found = (events || []).filter(e => e.allDay && WORK_WEEK.test(e.title || ""))
    .map(e => ({ start: dayKey(new Date(e.start)), end: dayKey(new Date(e.end)) }));
  const cutoff = dayKey(new Date(now - KEEP_WEEKS_MS));
  const merged = [...(known || []), ...found]
    .filter((w, i, all) => w.end >= cutoff && all.findIndex(o => o.start === w.start) === i)
    .sort((a, b) => a.start.localeCompare(b.start));
  const same = known && merged.length === known.length && merged.every((w, i) => w.start === known[i].start && w.end === known[i].end);
  return same ? known : merged;
}
