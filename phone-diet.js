// The Diet card on the phone (option A of drafts/phone-diet-draft.html) and the water nag. The menu itself lives on
// the phone (public/phone/diet.js); here only which meals are ticked and the morning weigh-ins, in
// %LOCALAPPDATA%\FocusTimer\diet.json. A "day" is your day by the dashboard's rule (22:00 on shift days, else 04:00), so a night shift's
// meals after midnight still count for the same day.
// The water nag has no off switch on purpose (the user's choice, 16 Dec 2026): while you're awake it pushes "drink a
// glass" every hour, about 3 L over a day. Nothing is counted (18 Dec 2026: logging glasses was a chore; the habit is
// the point). Like every push, only the fixed WORDS go out. A test copy never pushes (server.js) and never writes.
const fs = require("fs");
const { localDay, writeJsonAtomic } = require("./paths");

const MIN = 60 * 1000, H = 60 * MIN, DAY = 24 * H;
const MEALS = ["breakfast", "midday", "dinner", "evening"];
const NAG_EVERY_MS = 60 * MIN;                // a glass (~¼ L) an hour over ~13 waking hours ≈ 3 L
const START_AFTER_WAKE_MS = 30 * MIN, STOP_BEFORE_SLEEP_MS = H;
const FALLBACK_FROM_H = 8, FALLBACK_TO_H = 21;  // no shift known: an ordinary day
const QUIET_PHASES = new Set(["ASLEEP", "NAP"]); // at work isn't quiet: you can drink at work
const MIN_KG = 40, MAX_KG = 250, KEEP_WEIGHS = 60;
const WORDS = [
  "Water, Meatbag. A full glass, now.",
  "Still dry, Bro? Glass. Now.",
  "Your kidneys called, Coolguy. Drink a glass.",
  "Hydrate, Sir. You're mostly water and leaking.",
  "Glass of water, Dude. Not a sip. A glass.",
];

// The shift is usable when it's from the last day and makes sense
const usable = (now, s) => s && Number.isFinite(s.wake) && Number.isFinite(s.sleep) && s.sleep > s.wake && +now - s.wake < DAY;

// "Your day", by the dashboard's own rule (public/core/shift.js, loaded once): a shift day starts at 22:00 when you get
// up for work, any other day at 04:00. Until it has loaded, the 04:00 rule. `weeks` are the calendar's work weeks.
const ROLLOVER_MS = 4 * H;
let logicalDay = null;
const ready = import("./public/core/shift.js").then(m => { logicalDay = m.logicalDay; });
const dayOf = (now, weeks) => (logicalDay ? logicalDay(new Date(now), weeks || []) : localDay(new Date(+now - ROLLOVER_MS)));
const nextDay = day => localDay(new Date(Date.parse(day + "T12:00:00") + DAY));

// When to drink: { from, to } in ms, or null while you're asleep
function waterWindow(now, shift) {
  const t = +now;
  if (usable(now, shift)) {
    if (t < shift.wake || t > shift.sleep || QUIET_PHASES.has(shift.phase)) return null;
    return { from: shift.wake + START_AFTER_WAKE_MS, to: shift.sleep - STOP_BEFORE_SLEEP_MS };
  }
  const at = h => { const d = new Date(now); d.setHours(h, 0, 0, 0); return +d; };
  return { from: at(FALLBACK_FROM_H), to: at(FALLBACK_TO_H) };
}

// Pure, so the rules can be tested: true when a nag is due now (inside the window, an hour since the last one)
function decideWater({ now, shift, lastNag }) {
  const w = waterWindow(now, shift);
  return !!w && +now >= w.from && +now <= w.to && +now - (lastNag || 0) >= NAG_EVERY_MS;
}

const message = n => ({ title: "Jarvis", tag: "water", url: "/phone/#diet", body: WORDS[n % WORDS.length] });

// This week's average weigh-in (today and the 6 days before) against the week before
function trend(weighs, day) {
  const base = Date.parse(day + "T12:00:00");
  const ago = d => Math.round((base - Date.parse(d + "T12:00:00")) / DAY);
  const avg = list => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length * 10) / 10 : null);
  const entries = Object.entries(weighs || {});
  const now = entries.filter(([d]) => ago(d) >= 0 && ago(d) < 7).map(([, kg]) => kg);
  if (!now.length) return null;
  return { avg: avg(now), prev: avg(entries.filter(([d]) => ago(d) >= 7 && ago(d) < 14).map(([, kg]) => kg)), count: now.length };
}

// readOnly: a test copy keeps its changes in memory only
function createDiet({ file, readOnly = false, log = () => {} }) {
  let data = load();
  function load() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* first use */ }
    const weighs = Object.fromEntries(Object.entries(d.weighs && typeof d.weighs === "object" ? d.weighs : {})
      .filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(v)));
    return {
      day: typeof d.day === "string" ? d.day : "", rule: d.rule, weeks: Array.isArray(d.weeks) ? d.weeks : [],
      done: Array.isArray(d.done) ? d.done.filter(m => MEALS.includes(m)) : [],
      weighs, lastNag: Number(d.lastNag) || 0, nags: Number(d.nags) || 0,
    };
  }
  const persist = () => { if (!readOnly) writeJsonAtomic(file, data); };
  // Never backwards: a helper that has just restarted and doesn't know your shifts yet must not wipe today's water
  function rollDay(now, shift) {
    if (shift?.weeks && JSON.stringify(shift.weeks) !== JSON.stringify(data.weeks)) { data = { ...data, weeks: shift.weeks }; persist(); }
    const day = dayOf(now, data.weeks);
    if (data.rule !== 2 && (day === data.day || day === nextDay(data.day))) { data = { ...data, day, rule: 2 }; return; } // once: the old rule named a night by its first date
    if (day > data.day) data = { ...data, day, rule: 2, done: [], lastNag: 0, nags: 0 };
  }

  function view(now = new Date(), shift = null) {
    rollDay(now, shift);
    const weighs = Object.entries(data.weighs).sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([day, kg]) => ({ day, kg }));
    return { day: data.day, done: [...data.done], weighs, trend: trend(data.weighs, data.day) };
  }

  // From the phone: { meal, done } | { kg }
  function set(body, now = new Date(), shift = null) {
    rollDay(now, shift);
    const b = body || {};
    if (typeof b.meal === "string") {
      if (!MEALS.includes(b.meal) || typeof b.done !== "boolean") return { ok: false, error: "Unknown meal" };
      const rest = data.done.filter(m => m !== b.meal);
      data = { ...data, done: b.done ? [...rest, b.meal] : rest };
    } else if ("kg" in b) {
      if (typeof b.kg !== "number" || !(b.kg >= MIN_KG && b.kg <= MAX_KG)) return { ok: false, error: `Weight is ${MIN_KG}–${MAX_KG} kg` };
      const weighs = Object.fromEntries([...Object.entries({ ...data.weighs, [data.day]: Math.round(b.kg * 10) / 10 })]
        .sort(([a], [z]) => a.localeCompare(z)).slice(-KEEP_WEIGHS));
      data = { ...data, weighs };
    } else return { ok: false, error: "Nothing to change" };
    persist();
    return { ok: true, diet: view(now, shift) };
  }

  async function tick({ now = new Date(), snapshot, push }) {
    const shift = snapshot?.shift || null;
    rollDay(now, shift);
    if (!decideWater({ now, shift, lastNag: data.lastNag })) return null;
    const m = message(data.nags);
    data = { ...data, lastNag: +now, nags: data.nags + 1 }; // marked first: a down push service can't mean a push every minute
    persist();
    log(`water: nag reached ${await push(m)} phone(s)`);
    return true;
  }

  return { view, set, tick };
}

module.exports = { createDiet, ready, dayOf, waterWindow, decideWater, trend, message, MEALS, NAG_EVERY_MS, WORDS };
