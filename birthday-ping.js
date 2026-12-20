// The birthday morning push (option D of drafts/phone-more-draft.html): on a friend's or family member's birthday the
// paired phones get one push in the morning. Fixed words only, never the name (pushes carry no text from the page);
// the name and CALL / TEXT show once the phone page is open. The page marks the day's birthday with ping (phone-snapshot.js).
// birthday-ping.json keeps the last day it pushed, so a restarted helper doesn't push twice.
const fs = require("fs");
const { localDay, writeJsonAtomic } = require("./paths");

const PING_HOUR = 8, LAST_HOUR = 14;      // a morning push: not before 08:00, and not at all once it's afternoon
const STALE_MS = 30 * 60 * 1000;           // the dashboard must have spoken lately: an old snapshot may be yesterday's
const QUIET_PHASES = new Set(["ASLEEP", "NAP"]); // public/core/shift.js: wait until awake
const MESSAGE = { title: "Jarvis", body: "A birthday today, Sir. Open Jarvis.", tag: "bday", url: "/phone/" };

// Push now? A pure function so the rules can be tested.
function shouldPing({ now, snapshot, lastDay }) {
  if (!snapshot || now - Date.parse(snapshot.at) > STALE_MS) return false;
  if (lastDay === localDay(now) || now.getHours() < PING_HOUR || now.getHours() >= LAST_HOUR) return false;
  if (QUIET_PHASES.has(snapshot.shift?.phase)) return false;
  return (snapshot.minute || []).some(m => m.kind === "bday" && m.ping === true);
}

function createBirthdayPing({ file, readOnly = false, log = () => {} }) {
  let lastDay = null;
  try { lastDay = JSON.parse(fs.readFileSync(file, "utf8")).day || null; } catch { /* never pushed */ }
  async function tick({ now = new Date(), snapshot, push }) {
    if (!shouldPing({ now, snapshot, lastDay })) return false;
    lastDay = localDay(now); // marked before sending: a push service that's down must not mean a push every minute
    if (!readOnly) writeJsonAtomic(file, { day: lastDay });
    log(`birthday: push reached ${await push(MESSAGE)} phone(s)`);
    return true;
  }
  return { tick };
}

module.exports = { createBirthdayPing, shouldPing, MESSAGE };
