// The private reps reminder (option A · RING of drafts/reps-reminder-draft.html): 2-3 pushes a day to the paired phones
// with only a codeword in them; tapping one opens a guided session on the phone (public/phone/reps.js).
// Kept in reps.json in the data folder: the settings, a random seed for the times, and each day's sessions done and
// pushes sent. Nothing about it goes into the page's state, the brief, the wrap-up, Claude or Jarvis memory.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { localDay, writeJsonAtomic } = require("./paths");

// The off-week rhythm is 3, 8 and 13 hours after waking at 07:00. Night days (Tue-Mon of a work week) keep it from the
// 22:00 wake-up, so two land during the shift; the first Monday fits its three in before the 16:00 nap.
const SLOT_HOURS = {
  off: { 2: [11, 19], 3: [10, 15, 20] },
  night: { 2: [2, 10], 3: [1, 6, 11] },
  first: { 2: [10, 14], 3: [9, 12, 15] },
};
const JITTER_MIN = 15;                       // each time moves up to this much either way, a new draw every day
const FOLLOW_UP_MS = 45 * 60 * 1000;         // one more nudge if the session still isn't done
const AFTER_MEETING_MS = 10 * 60 * 1000;     // wait this long after a busy calendar event ends
const SNAPSHOT_STALE_MS = 30 * 60 * 1000;    // without a fresh word from the dashboard about the shift, don't push
const MAX_LATE_MS = 2 * 60 * 60 * 1000;      // a push held back longer than this (asleep, a long meeting) is dropped
const KEEP_DAYS = 14;
const QUIET_PHASES = new Set(["ASLEEP", "NAP"]); // public/core/shift.js; at work is fine for this one
const LIMITS = { perDay: [2, 3], reps: [10, 12, 15], hold: [3, 4, 5], relax: [5] };
// The only words a push may carry: fixed texts, chosen by key, never text from the phone or the page
const WORDS = {
  reps: (n, total) => `Reps · ${n} of ${total}`,
  set: (n, total) => `Set ${n}/${total}`,
  timer: () => "⏳ 2 min",
  core: () => "Core check",
};
const DEFAULTS = { on: false, perDay: 3, reps: 12, hold: 4, relax: 5, word: "reps" };

const pad = n => String(n).padStart(2, "0");

// Which set of times a date follows, from the shift label the dashboard sends (public/core/shift.js dayView).
// A night day's times are all after midnight, and the last Monday starts with the last shift, so both are "night".
function patternOf(shift) {
  const label = shift?.label || "";
  if (/^Night \d/.test(label) || label === "Last Monday") return "night";
  if (label === "First Monday") return "first";
  return "off";
}

// The day's times as Date objects: fixed hours plus a jitter only someone with the seed can predict
function planDay(day, perDay, seed, pattern = "off") {
  const hours = SLOT_HOURS[pattern] || SLOT_HOURS.off;
  return (hours[perDay] || hours[3]).map((hour, i) => {
    const h = crypto.createHmac("sha256", seed).update(`${day}|${i}`).digest();
    const minutes = (h.readUInt16BE(0) % (2 * JITTER_MIN + 1)) - JITTER_MIN;
    return new Date(new Date(`${day}T${pad(hour)}:00:00`).getTime() + minutes * 60000);
  });
}

// What to push right now, or null. A pure function of its inputs so the rules can be tested:
//   - only the latest time that has come counts, and only while fewer sessions are done than times have come;
//   - one push for that time, then one follow-up FOLLOW_UP_MS later, never more;
//   - nothing while asleep / napping, or until AFTER_MEETING_MS after a busy event; it goes out when that ends,
//     unless that's more than MAX_LATE_MS after its time: then it's dropped rather than sent the moment you wake up.
// sent: [{ slot, at }] for today. events: the calendar's events ({ start, end, allDay, busy }).
function decide({ now, settings, slots, done, sent, phase, events }) {
  if (!settings.on) return null;
  const slot = slots.reduce((last, t, i) => (t <= now ? i : last), -1);
  if (slot < 0 || done > slot) return null;
  const mine = sent.filter(s => s.slot === slot);
  if (mine.length >= 2) return null;
  if (mine.length === 1 && now - mine[0].at < FOLLOW_UP_MS) return null;
  if (now - slots[slot] > MAX_LATE_MS) return null;
  if (!phase || QUIET_PHASES.has(phase)) return null;
  const inMeeting = (events || []).some(e => !e.allDay && e.busy !== false &&
    Date.parse(e.start) <= now.getTime() && now.getTime() < Date.parse(e.end) + AFTER_MEETING_MS);
  if (inMeeting) return null;
  return { slot, followUp: mine.length === 1, text: WORDS[settings.word](done + 1, settings.perDay) };
}

// Settings from the dashboard: only known keys and allowed values, anything else keeps what was there
function cleanSettings(input, current = DEFAULTS) {
  const out = { ...current };
  if (typeof input?.on === "boolean") out.on = input.on;
  for (const [key, allowed] of Object.entries(LIMITS)) if (allowed.includes(input?.[key])) out[key] = input[key];
  if (Object.hasOwn(WORDS, input?.word ?? "")) out.word = input.word;
  return out;
}

function createReps({ dataDir, readOnly = false, log = () => {} }) {
  const file = path.join(dataDir, "reps.json");
  let data = load();

  function load() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* first use */ }
    return {
      settings: cleanSettings(d.settings),
      seed: typeof d.seed === "string" && /^[0-9a-f]{64}$/.test(d.seed) ? d.seed : crypto.randomBytes(32).toString("hex"),
      days: d.days && typeof d.days === "object" ? d.days : {},
    };
  }
  function persist() {
    if (readOnly) return;
    const cutoff = localDay(Date.now() - KEEP_DAYS * 24 * 3600 * 1000);
    data.days = Object.fromEntries(Object.entries(data.days).filter(([day]) => day >= cutoff));
    writeJsonAtomic(file, data);
  }
  const today = (now = new Date()) => {
    const key = localDay(now);
    const d = data.days[key];
    return { key, done: Number.isInteger(d?.done) ? d.done : 0, sent: Array.isArray(d?.sent) ? d.sent : [] };
  };

  function setSettings(input) {
    data.settings = cleanSettings(input, data.settings);
    persist();
    return data.settings;
  }

  // A session finished on the phone. Capped, so a stuck button can't run the count up.
  function markDone(now = new Date()) {
    const t = today(now);
    const done = Math.min(t.done + 1, data.settings.perDay + 2);
    data.days = { ...data.days, [t.key]: { done, sent: t.sent } };
    persist();
    return done;
  }

  // What the phone's session screen needs: the settings, today's count and the title it shows (the codeword)
  function view(now = new Date()) {
    const s = data.settings, t = today(now);
    return { on: s.on, reps: s.reps, hold: s.hold, relax: s.relax, perDay: s.perDay, done: t.done,
      title: WORDS[s.word](Math.min(t.done + 1, s.perDay), s.perDay) };
  }

  // Called every minute by the helper. push(message) → number of phones reached.
  async function tick({ now = new Date(), snapshot, events, push }) {
    const fresh = snapshot && now - Date.parse(snapshot.at) < SNAPSHOT_STALE_MS;
    const t = today(now);
    const shift = fresh ? snapshot.shift : null;
    const slots = planDay(t.key, data.settings.perDay, data.seed, patternOf(shift));
    const choice = decide({ now, settings: data.settings, slots, done: t.done, sent: t.sent, phase: shift?.phase || null, events });
    if (!choice) return null;
    // Marked as sent before sending: a push service that's down must not turn into a push every minute
    data.days = { ...data.days, [t.key]: { done: t.done, sent: [...t.sent, { slot: choice.slot, at: now.getTime() }] } };
    persist();
    const reached = await push({ title: "Jarvis", body: choice.text, tag: "reps", url: "/phone/#reps" });
    log(`reps: push ${choice.slot + 1}${choice.followUp ? " (follow-up)" : ""} reached ${reached} phone(s)`); // no text: it's private
    return { ...choice, reached };
  }

  // A test push from the dashboard's settings: the codeword, nothing else
  const testMessage = () => ({ title: "Jarvis", body: WORDS[data.settings.word](1, data.settings.perDay), tag: "reps", url: "/phone/#reps" });

  return { settings: () => ({ ...data.settings }), setSettings, markDone, view, tick, today: () => today().done, testMessage };
}

module.exports = { createReps, planDay, patternOf, decide, cleanSettings, WORDS, FOLLOW_UP_MS, MAX_LATE_MS, JITTER_MIN };
