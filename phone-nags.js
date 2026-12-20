// The nag ladder (options A + B of drafts/nag-daily-draft.html): a task with a 🔔 and a start time pushes to the paired
// phones at +0, +20, +40 and +60 min, then every 30 min, ruder each time, until it's ticked. Each push replaces the last one
// on the lock screen (one tag) and sets the Jarvis icon's red number to how many nags are open. A snooze needs a reason
// from a fixed list, lasts an hour, and there are SNOOZES_PER_DAY of them. Quiet while asleep, napping, at work or in a
// meeting, like the reps reminder. Pushes carry only the fixed words below and a count, never the task's name.
// The helper adds two kinds of its own (the starred ideas of the same draft): a 💊 dose not ticked MED_GRACE_MS after its
// time, and an unpaid bill BILL_DAYS before it's due (from 09:00 each day). Their ids start m- and b-, tasks' are digits.
// Proof of done: a nag that reached PROOF_RUNG asks the phone for a photo (kept on the phone) or today's codeword, which
// only the dashboard's Daily card shows. nags.json in the data folder keeps the settings, the codeword and today's rungs
// and snoozes.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { localDay, writeJsonAtomic } = require("./paths");

const RUNGS = [
  "Something's waiting, Sir.",
  "Still waiting, Dude. It won't tick itself.",
  "Third time, Meatbag. I'm not going anywhere.",
  "Coolguy. I have all day. You don't.",
  "Still here, Bro. Every 30 min until it's done.",
];
// The one thing a nag may say about itself, and only with ⚙ → private → icons ON: one of these, chosen by key
const ICONS = { trash: "🧹", meds: "💊", call: "📞", shop: "🛒", workout: "🏃", money: "💸" };
const REASONS = { busy: "Busy right now", away: "Not home", later: "Later today" };
const SNOOZES_PER_DAY = 2;
const MAX_MISSES = 5;    // wrong proof words a day before the word stops working until tomorrow
const SNOOZE_MS = 60 * 60 * 1000;
const MAX_PER_DAY = 30;                       // a safety cap: a stuck nag can't buzz the phone all night and day
const AFTER_MEETING_MS = 10 * 60 * 1000;
const SNAPSHOT_STALE_MS = 30 * 60 * 1000;     // no fresh word from the dashboard: don't push (the PC may be asleep)
const QUIET_PHASES = new Set(["ASLEEP", "NAP", "AT WORK"]); // public/core/shift.js
const DEFAULTS = { on: true, icons: false, proof: true, meds: true, bills: true };
const MAX_NAGS = 20, MAX_AGE_MS = 3 * 24 * 3600 * 1000;
const TASK_ID = /^[0-9]{1,16}$/;
const NAG_ID = /^(?:[0-9]{1,16}|m-[0-9a-f]{12}|b-[0-9a-f-]{36})$/; // a task, a 💊 dose or a bill
const MED_GRACE_MS = 30 * 60 * 1000;
const BILL_DAYS = 3, BILL_HOUR = 9;
const PROOF_RUNG = 4; // an hour of dodging
const CODEWORDS = ["anvil", "badger", "cobalt", "dynamo", "ember", "falcon", "glacier", "harbor", "ignite", "jigsaw", "kettle", "lantern", "magnet",
  "nebula", "orbit", "piston", "quartz", "rocket", "saturn", "tundra", "vortex", "walrus", "zephyr", "comet", "fjord", "granite", "moose", "pixel"];

// Which rung a nag that started `ms` ago is on: 1 at the start, 2 at +20, 3 at +40, 4 at +60, then one more every 30 min
function rungAt(ms) {
  const m = Math.max(0, ms) / 60000;
  return m <= 60 ? Math.floor(m / 20) + 1 : 4 + Math.floor((m - 60) / 30);
}
const wordFor = rung => RUNGS[Math.min(rung, RUNGS.length) - 1];

// The nags the page sent ([{ id, since, icon }]), cleaned: digit ids, a start time within a few days, a known icon key
// The helper's own nags: today's 💊 doses not ticked half an hour after their time, and unpaid bills due within BILL_DAYS.
// events: the calendar as the helper has it; takenAt(event) from the medicine log; bills from the bill radar's view()
function extraNags({ events = [], takenAt = () => null, bills = [], settings = DEFAULTS, now = new Date() }) {
  const day = localDay(now), out = [];
  if (settings.meds) for (const e of events) {
    if (e.allDay || !String(e.title || "").trim().startsWith("💊") || localDay(new Date(e.start)) !== day || takenAt(e)) continue;
    out.push({ id: "m-" + crypto.createHash("sha256").update(`${e.title}|${e.start}`).digest("hex").slice(0, 12), since: Date.parse(e.start) + MED_GRACE_MS,
      icon: "meds", kind: "med", name: e.title, title: e.title, start: e.start });
  }
  const nine = new Date(now.getFullYear(), now.getMonth(), now.getDate(), BILL_HOUR).getTime();
  if (settings.bills) for (const b of bills) {
    if (b.paid || b.removed || !(b.daysLeft <= BILL_DAYS) || !/^[0-9a-f-]{36}$/.test(b.id)) continue;
    out.push({ id: "b-" + b.id, since: nine, icon: "money", kind: "bill", name: `Bill: ${b.payee}`, due: b.due });
  }
  return out.slice(0, MAX_NAGS);
}

function cleanNags(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_NAGS).map(n => ({ id: String(n?.id ?? ""), since: Number(n?.since), icon: Object.hasOwn(ICONS, n?.icon ?? "") ? n.icon : "" }))
    .filter(n => TASK_ID.test(n.id) && Number.isFinite(n.since) && Math.abs(now - n.since) < MAX_AGE_MS);
}

// Push now? A pure function so the rules can be tested. Returns null or what to send and which rungs it reaches.
//   rungs: { id: last rung pushed today }; snoozed: { id: { until } }; sent: pushes today
function decide({ now, settings, nags, rungs = {}, snoozed = {}, sent = 0, phase, events = [] }) {
  if (!settings.on || sent >= MAX_PER_DAY) return null;
  const t = now.getTime();
  const started = nags.filter(n => n.since <= t);
  const open = started.filter(n => !(snoozed[n.id]?.until > t));
  if (!open.length || !phase || QUIET_PHASES.has(phase)) return null;
  const inMeeting = events.some(e => !e.allDay && e.busy !== false && Date.parse(e.start) <= t && t < Date.parse(e.end) + AFTER_MEETING_MS);
  if (inMeeting) return null;
  const due = open.filter(n => rungAt(t - n.since) > (rungs[n.id] || 0));
  if (!due.length) return null;
  const top = open.reduce((a, b) => (b.since < a.since ? b : a)); // the oldest open nag sets the tone
  return { rung: rungAt(t - top.since), icon: top.icon, count: started.length, reached: Object.fromEntries(due.map(n => [n.id, rungAt(t - n.since)])) };
}

// Does DONE on this nag need proof? Only once it reached PROOF_RUNG today, with ⚙ → private → proof ON
const needsProof = (settings, nag, now = Date.now()) => !!settings.proof && nag.kind !== "med" && rungAt(now - nag.since) >= PROOF_RUNG;

function message(choice, settings) {
  const icon = settings.icons && choice.icon ? `${ICONS[choice.icon]} ` : "";
  const more = choice.count > 1 ? ` ${choice.count} waiting.` : "";
  return { title: `${icon}Jarvis`, body: wordFor(choice.rung) + more, tag: "nag", url: "/phone/#nag", badge: choice.count };
}

function createNags({ dataDir, readOnly = false, log = () => {} }) {
  const file = path.join(dataDir, "nags.json");
  let data = load();

  function load() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { /* first use */ }
    const settings = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, typeof d.settings?.[k] === "boolean" ? d.settings[k] : v]));
    return { settings, day: typeof d.day === "string" ? d.day : "", rungs: d.rungs || {}, snoozed: d.snoozed || {}, snoozes: d.snoozes | 0, sent: d.sent | 0,
      codeword: typeof d.codeword === "string" ? d.codeword : "" };
  }
  function persist() { if (!readOnly) writeJsonAtomic(file, data); }
  // A new day starts with fresh rungs and snoozes; a nag still open from yesterday starts its ladder at the rung it's at
  function rollDay(now) {
    const day = localDay(now);
    if (data.day !== day) data = { ...data, day, rungs: {}, snoozed: {}, snoozes: 0, sent: 0, misses: 0, codeword: CODEWORDS[crypto.randomInt(CODEWORDS.length)] };
  }

  function setSettings(input) {
    data.settings = Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, typeof input?.[k] === "boolean" ? input[k] : data.settings[k]]));
    persist();
    return { ...data.settings };
  }

  // What the phone and the dashboard show: the settings, snoozes left and who's snoozed until when, and why
  function view(now = new Date()) {
    rollDay(now);
    const snoozed = Object.fromEntries(Object.entries(data.snoozed).filter(([, s]) => s.until > now.getTime()).map(([id, s]) => [id, { until: s.until, reason: REASONS[s.reason] || "" }]));
    return { ...data.settings, snoozesLeft: Math.max(0, SNOOZES_PER_DAY - data.snoozes), snoozed, reasons: REASONS, proofRung: PROOF_RUNG };
  }

  // Today's codeword: only the dashboard shows it (Daily card), so typing it on the phone means you went and looked
  function codeword(now = new Date()) { rollDay(now); persist(); return data.codeword; }
  // MAX_MISSES wrong words a day, then none count: there are only CODEWORDS.length words to try
  function checkWord(word, now = new Date()) {
    rollDay(now);
    if ((data.misses || 0) >= MAX_MISSES) return false;
    const a = Buffer.from(String(word ?? "").trim().toLowerCase()), b = Buffer.from(data.codeword);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    data = { ...data, misses: (data.misses || 0) + 1 };
    persist();
    return false;
  }

  // A snooze from the phone: a known reason, a digit id, and only while there are snoozes left today
  function snooze({ id, reason }, now = new Date()) {
    rollDay(now);
    if (!NAG_ID.test(String(id ?? "")) || !Object.hasOwn(REASONS, reason ?? "")) return { ok: false, error: "Unknown task or reason" };
    if (data.snoozes >= SNOOZES_PER_DAY) return { ok: false, error: "No snoozes left today. Just do it." };
    data = { ...data, snoozes: data.snoozes + 1, snoozed: { ...data.snoozed, [id]: { until: now.getTime() + SNOOZE_MS, reason } } };
    persist();
    return { ok: true, ...view(now) };
  }

  // Called every minute by the helper with the dashboard's latest snapshot. push(message) → number of phones reached.
  // extra: the helper's own nags (extraNags), under the same rules (a fresh snapshot, not asleep or at work)
  async function tick({ now = new Date(), snapshot, events, push, extra = [] }) {
    rollDay(now);
    const fresh = snapshot && now - Date.parse(snapshot.at) < SNAPSHOT_STALE_MS;
    if (!fresh) return null;
    const choice = decide({ now, settings: data.settings, nags: [...(snapshot.nags || []), ...extra], rungs: data.rungs, snoozed: data.snoozed, sent: data.sent, phase: snapshot.shift?.phase || null, events });
    if (!choice) return null;
    // Marked as sent before sending: a push service that's down must not mean a push every minute
    data = { ...data, rungs: { ...data.rungs, ...choice.reached }, sent: data.sent + 1 };
    persist();
    const reached = await push(message(choice, data.settings));
    log(`nags: rung ${choice.rung} for ${choice.count} nag(s) reached ${reached} phone(s)`); // no task names in the log
    return { ...choice, reached };
  }

  return { settings: () => ({ ...data.settings }), setSettings, view, snooze, tick, codeword, checkWord };
}

module.exports = { createNags, decide, rungAt, message, cleanNags, extraNags, needsProof, NAG_ID, RUNGS, ICONS, REASONS, SNOOZES_PER_DAY, MAX_PER_DAY };
