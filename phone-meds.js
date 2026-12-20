// The medicine log: a ✓ on a 💊 calendar event from the phone writes one line, what and when, to
// %LOCALAPPDATA%\FocusTimer\meds-log.json. Your calendar itself is never changed. Only an event that's really in
// the calendar right now can be ticked, so the phone can't put text of its own into the log. Later the wrap-up and
// the weekly score can read it.
const fs = require("fs");
const { writeJsonAtomic } = require("./paths");

const KEEP_DAYS = 90;
const isMedicine = e => String(e?.title || "").trim().startsWith("💊");
const DAY_MS = 24 * 3600 * 1000;

const keyOf = e => `${e.title}|${e.start}`;

// readOnly: a test copy that shares the real data folder answers as if it saved, but writes nothing
function createMedsLog({ file, now = Date.now, readOnly = false }) {
  let list = load();

  function load() {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(saved) ? saved.filter(e => typeof e?.title === "string" && typeof e?.start === "string" && typeof e?.takenAt === "string") : [];
    } catch { return []; }
  }
  function persist(next) {
    writeJsonAtomic(file, next);
  }

  // {title, start, taken} from the phone; events: the calendar as the helper has it now
  function set(body, events) {
    const { title, start, taken } = body || {};
    if (typeof title !== "string" || typeof start !== "string" || typeof taken !== "boolean") return { ok: false, error: "Needs title, start and taken" };
    const event = (events || []).find(e => e.title === title && e.start === start);
    if (!isMedicine(event)) return { ok: false, error: "That dose isn't in the calendar" };
    const cutoff = now() - KEEP_DAYS * DAY_MS;
    const takenAt = new Date(now()).toISOString();
    const next = [...list.filter(e => keyOf(e) !== keyOf(event) && Date.parse(e.start) >= cutoff), ...(taken ? [{ title, start, takenAt }] : [])];
    if (readOnly) return { ok: true, takenAt: taken ? takenAt : null, skipped: "test copy" };
    persist(next);
    list = next;
    return { ok: true, takenAt: taken ? takenAt : null };
  }

  const takenAt = event => list.find(e => keyOf(e) === keyOf(event))?.takenAt ?? null;
  return { set, takenAt, entries: () => list.map(e => ({ ...e })) };
}

module.exports = { createMedsLog, isMedicine, KEEP_DAYS };
