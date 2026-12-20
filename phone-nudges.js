// One-off pushes that aren't a ladder (starred ideas of drafts/nag-daily-draft.html, D):
//   bedtime  – the PC is still in use 30 min before bedtime (wind-down on night days): "Bed, Meatbag." and once more at
//              bedtime + 30 min if it still is. Core turns red on the PC at the same time (public/core/bedtime.js).
//   leave    – a timed calendar event with a place (not a meeting link): "Time to leave in 15 min" at start − travel − 15
//              min. No maps and no location: travel is one number you set.
//   break    – half way through a night shift (03:00): the feed's best time. "One minute with Jarvis" opens Your minute.
//   checkin  – the two anchor check-ins on the phone (public/phone/checkin.js) open: one push each, if not done yet.
//   deadline – today's promise (public/core/promise.js) is due and not kept: once at its deadline (and again after +1 HOUR).
// Like every push, only the fixed WORDS below go out, never an event's title or place. A test copy never pushes
// (server.js). nudges.json keeps the settings and which pushes went out today.
const fs = require("fs");
const path = require("path");
const { localDay, writeJsonAtomic } = require("./paths");

const MIN = 60 * 1000;
const WORDS = {
  bed: "Bed, Meatbag. The PC will still be here tomorrow.",
  bed2: "Still up, Bro? Bed. Now.",
  leave: "Time to leave in 15 min.",
  am: "Check-in: 3 taps. Pick today's one thing.",
  pm: "Evening check-in: 3 taps, then wind down.",
  break: "Break? Skip the feed. One minute with Jarvis first.",
  deadline: "Deadline, Bro. Did you do your one thing?",
};
const TAGS = { bed: "bed", bed2: "bed", leave: "leave", am: "checkin", pm: "checkin", break: "break", deadline: "promise" };
const WIND_DOWN_MS = 30 * MIN, BED_AGAIN_MS = 30 * MIN, BED_LATE_MS = 3 * 60 * MIN;
const LEAVE_NOTICE_MS = 15 * MIN, LEAVE_WINDOW_MS = 15 * MIN;
const DEADLINE_WINDOW_MS = 60 * MIN; // a deadline more than an hour gone (the PC was asleep) isn't pushed late
const TRAVEL_CHOICES = [10, 20, 30, 45, 60];
const SNAPSHOT_STALE_MS = 30 * MIN;
const QUIET_PHASES = new Set(["ASLEEP", "NAP", "AT WORK"]);
const ONLINE = /^(?:microsoft teams|teams|zoom|google meet|meet|online|skype|webex)\b/i;
const DEFAULTS = { bedtime: true, leave: true, travel: 30, checkins: true, breaks: true };
const SHIFT_END_BEFORE_SLEEP_MS = 7 * 60 * MIN, BREAK_BEFORE_END_MS = 4 * 60 * MIN, BREAK_WINDOW_MS = 30 * MIN; // 07:00, 14:00 → 03:00

// A place you travel to: some text after links are removed, and not just the name of a video call
const isPlace = location => { const l = String(location || "").trim(); return l.length > 1 && !ONLINE.test(l); };

// What to push now: a pure function so the rules can be tested. Returns [{ key, kind }] not yet in `sent`.
//   snapshot: the dashboard's latest (shift.sleep, atPC, checkin windows); events: the calendar, location already cleaned
function decide({ now, settings, snapshot, events = [], sent = {} }) {
  const t = now.getTime(), out = [];
  const add = (key, kind) => { if (!sent[key]) out.push({ key, kind }); };
  const fresh = snapshot && t - Date.parse(snapshot.at) < SNAPSHOT_STALE_MS;
  const sleep = Number(snapshot?.shift?.sleep);
  if (settings.bedtime && fresh && snapshot.atPC === true && Number.isFinite(sleep) && t >= sleep - WIND_DOWN_MS && t < sleep + BED_LATE_MS) {
    add(`bed|${sleep}`, "bed");
    if (t >= sleep + BED_AGAIN_MS && sent[`bed|${sleep}`]) add(`bed2|${sleep}`, "bed2");
  }
  if (settings.leave) for (const e of events) {
    if (e.allDay || !isPlace(e.location)) continue;
    const at = Date.parse(e.start) - settings.travel * MIN - LEAVE_NOTICE_MS;
    if (t >= at && t < at + LEAVE_WINDOW_MS) add(`leave|${e.title}|${e.start}`, "leave");
  }
  if (settings.breaks && fresh && snapshot.shift?.phase === "AT WORK" && Number.isFinite(sleep)) {
    const at = sleep - SHIFT_END_BEFORE_SLEEP_MS - BREAK_BEFORE_END_MS;
    if (t >= at && t < at + BREAK_WINDOW_MS) add(`break|${sleep}`, "break");
  }
  const c = snapshot?.checkin;
  if (settings.checkins && fresh && c && !QUIET_PHASES.has(snapshot.shift?.phase)) {
    if (!c.morning && t >= c.amFrom && t < c.amTo) add(`am|${c.day}`, "am");
    if (!c.evening && t >= c.pmFrom && t < c.pmTo) add(`pm|${c.day}`, "pm");
  }
  const p = snapshot?.promise;
  if (settings.checkins && fresh && ["open", "due"].includes(p?.status) && t >= p.by && t < p.by + DEADLINE_WINDOW_MS && !QUIET_PHASES.has(snapshot.shift?.phase)) add(`deadline|${p.by}`, "deadline");
  return out;
}

const message = kind => ({ title: "Jarvis", body: WORDS[kind], tag: TAGS[kind], url: kind === "am" || kind === "pm" || kind === "deadline" ? "/phone/#checkin" : kind === "break" ? "/phone/#minute" : "/phone/" });

function createNudges({ dataDir, readOnly = false, log = () => {} }) {
  const file = path.join(dataDir, "nudges.json");
  let data = load();
  function load() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* first use */ }
    return { settings: clean(d.settings || {}, DEFAULTS), day: typeof d.day === "string" ? d.day : "", sent: d.sent && typeof d.sent === "object" ? d.sent : {} };
  }
  function clean(input, base) {
    const out = Object.fromEntries(["bedtime", "leave", "checkins", "breaks"].map(k => [k, typeof input[k] === "boolean" ? input[k] : base[k]]));
    out.travel = TRAVEL_CHOICES.includes(input.travel) ? input.travel : base.travel;
    return out;
  }
  const persist = () => { if (!readOnly) writeJsonAtomic(file, data); };
  function rollDay(now) { const day = localDay(now); if (data.day !== day) data = { ...data, day, sent: {} }; }

  function setSettings(input) { data.settings = clean(input || {}, data.settings); persist(); return settings(); }
  const settings = () => ({ ...data.settings, travelChoices: TRAVEL_CHOICES });

  async function tick({ now = new Date(), snapshot, events, push }) {
    rollDay(now);
    const due = decide({ now, settings: data.settings, snapshot, events, sent: data.sent });
    if (!due.length) return [];
    data = { ...data, sent: { ...data.sent, ...Object.fromEntries(due.map(d => [d.key, true])) } }; // marked first: a down push service can't mean a push every minute
    persist();
    for (const d of due) log(`nudges: ${d.kind} reached ${await push(message(d.kind))} phone(s)`);
    return due;
  }
  return { settings, setSettings, tick };
}

module.exports = { createNudges, decide, message, isPlace, WORDS, DEFAULTS, WIND_DOWN_MS };
