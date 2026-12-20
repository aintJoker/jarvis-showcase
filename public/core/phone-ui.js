// Settings → PHONE (private): is Tailscale ready, pair a phone with a one-time code, and the paired phones with
// REMOVE. Also keeps the phone's copy of the open tasks fresh (core/phone-snapshot.js; secret tasks never go).
// The phone itself is public/phone/, served by phone-door.js; the helper's side of this is /api/phone/* in server.js.
import { el } from "./dom.js";
import { postJson } from "./api.js";
import { onChange } from "./store.js";
import { isStrayTab, onHostCommand } from "./host.js";
import { addSetting, onSettingsOpen } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, hint, sub, miniButton, stateText, toggle, seg } from "./settings-ui.js";
import { phoneSnapshot } from "./phone-snapshot.js";

const SEND_DELAY_MS = 400;             // a burst of task edits goes to the phone as one, soon enough to feel instant there
const RESEND_MS = 10 * 60 * 1000;      // and again now and then, in case the helper restarted
const TICK_MS = 1000;                  // the pairing countdown

let status = null, code = null, message = "", tick = null, sendTimer = null, lastSent = "";

async function loadStatus(force) {
  try {
    const r = await fetch("/api/phone/status" + (force ? "?force" : ""));
    status = r.ok ? await r.json() : null;
  } catch { status = null; }
  refreshSettings("phone");
}

async function call(route, body = {}) {
  try {
    const r = await postJson(route, body);
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) { message = answer.error || "The helper refused."; return null; }
    return answer;
  } catch { message = "Can't reach the helper."; return null; }
}

function stopCountdown() { clearInterval(tick); tick = null; code = null; }
async function startPairing() {
  message = "";
  const answer = await call("/api/phone/pair/start");
  if (!answer) return refreshSettings("phone");
  code = { text: answer.code, until: Date.parse(answer.expiresAt) };
  clearInterval(tick);
  tick = setInterval(() => {
    if (Date.now() >= code?.until) { stopCountdown(); message = "The code ran out. Start a new one."; loadStatus(); }
    // A paired phone shows up in the list: check now and then while a code is open
    else if (Math.round((code.until - Date.now()) / TICK_MS) % 5 === 0) loadStatus().then(() => { if (status && !status.pairing && code) { stopCountdown(); message = "Paired."; refreshSettings("phone"); } });
    else refreshSettings("phone");
  }, TICK_MS);
  refreshSettings("phone");
}

const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 2 ? "just now" : m < 120 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

function tailscaleLines(ts, port) {
  if (!ts?.installed) return [hint("Step 1: install Tailscale from tailscale.com on this PC and from the App Store on the iPhone, and sign in to the same account on both.")];
  if (!ts.running || !ts.host) return [row("Tailscale", stateText("OFF", true)), hint("Tailscale is installed but not connected. Open it from the tray and sign in.")];
  const lines = [row("Tailscale", stateText("CONNECTED"))];
  if (!ts.serving) {
    lines.push(row("Phone address", stateText("NOT SHARED YET", true)));
    lines.push(hint(`Step 2: share the phone's door with your own devices. Run this once in a terminal: tailscale serve --bg ${port}`));
    lines.push(hint("It stays on after restarts. Only devices signed in to your Tailscale can reach it, not the internet."));
  } else {
    lines.push(row("Phone address", stateText("SHARED")));
    lines.push(hint(`On the iPhone, open https://${ts.host}/phone/ in Safari, tap Share → Add to Home Screen, then open Jarvis from the icon and pair it.`));
  }
  return lines;
}

function render() {
  if (!status) return [hint("Checking…")];
  if (!status.door) return [hint("The phone door is off on this copy of the helper.")];
  const nodes = [...tailscaleLines(status.tailscale, status.port)];
  nodes.push(sub("PAIR"));
  if (code) {
    const left = Math.max(0, Math.round((code.until - Date.now()) / 1000));
    nodes.push(el("div", "set-code", code.text));
    nodes.push(row(`Type it on the phone · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`, miniButton("CANCEL", async () => { stopCountdown(); await call("/api/phone/pair/cancel"); loadStatus(); })));
  } else {
    nodes.push(row("A new phone", miniButton("PAIR A PHONE", startPairing)));
  }
  nodes.push(sub("PAIRED"));
  if (!status.devices.length) nodes.push(hint("No phones yet."));
  for (const d of status.devices) {
    nodes.push(row(`${d.name}${d.push ? " · 🔔" : ""} · seen ${ago(d.lastSeen)}`, miniButton("REMOVE", async () => { await call("/api/phone/revoke", { id: d.id }); loadStatus(); }, true)));
  }
  if (status.reps) nodes.push(...repsLines(status.reps, status.devices));
  if (status.nags) nodes.push(...nagLines(status.nags));
  if (status.nudges) nodes.push(...nudgeLines(status.nudges));
  if (message) nodes.push(hint(message));
  return nodes;
}

// ---- the private reps reminder (phone-reps.js on the helper): its settings live there, not in the page's state ----
const WORDS = [["reps", "REPS"], ["set", "SET"], ["timer", "⏳"], ["core", "CORE"]];
const WORD_TEXT = { reps: n => `Reps · 1 of ${n}`, set: n => `Set 1/${n}`, timer: () => "⏳ 2 min", core: () => "Core check" };
function repsLines(reps, devices) {
  const set = async change => { message = ""; await call("/api/phone/reps", change); loadStatus(); };
  const reached = devices.filter(d => d.push).length;
  return [
    sub("REMINDER"),
    row("Reminder on the phone", toggle(reps.on, on => set({ on }))),
    row("Times a day", seg([[2, "2"], [3, "3"]], reps.perDay, perDay => set({ perDay }))),
    row("Reps · hold", seg([[10, "10"], [12, "12"], [15, "15"]], reps.reps, n => set({ reps: n })), seg([[3, "3 S"], [4, "4 S"], [5, "5 S"]], reps.hold, hold => set({ hold }))),
    row(`Codeword · "${WORD_TEXT[reps.word](reps.perDay)}"`, seg(WORDS, reps.word, word => set({ word }))),
    row(`Today · ${reps.done} of ${reps.perDay} done`, miniButton("TEST PUSH", async () => {
      const answer = await call("/api/phone/push/test");
      if (answer) message = answer.reached ? `Sent to ${answer.reached} phone${answer.reached > 1 ? "s" : ""}.` : "No phone got it. Turn on notifications on the phone first.";
      refreshSettings("phone");
    })),
    hint(reached ? `${reached} phone${reached > 1 ? "s get" : " gets"} notifications (🔔).` : "No phone gets notifications yet: on the phone, tap Turn on notifications at the bottom of Today (from the Home Screen icon)."),
    hint(`About ${reps.perDay === 2 ? "11:00 and 19:00" : "10:00, 15:00 and 20:00"}, ±15 min, one reminder more after 45 min. Never while asleep, at work or in a meeting. Only the codeword leaves the PC, and only while it's on.`),
  ];
}

// ---- the nag ladder (phone-nags.js): 🔔 on a task; the switches live on the helper, like the reps reminder's ----
function nagLines(nags) {
  const set = async change => { message = ""; await call("/api/phone/nags", change); loadStatus(); };
  return [
    sub("NAGS"),
    row("Nag on the phone (🔔 on a task)", toggle(nags.on, on => set({ on }))),
    row("Icon on the lock screen", toggle(nags.icons, icons => set({ icons }))),
    row("💊 not ticked after 30 min", toggle(nags.meds, meds => set({ meds }))),
    row("💸 bill due within 3 days", toggle(nags.bills, bills => set({ bills }))),
    row("Proof of done after an hour", toggle(nags.proof, proof => set({ proof }))),
    hint("Proof: a nag you've dodged for an hour needs a photo (it stays on the phone) or today's codeword from the Daily card here before DONE counts."),
    hint("A push at the start, +20, +40, +60 min, then every 30 min, ruder each time, until the task is ticked. Never while asleep, at work or in a meeting. Two snoozes a day, each with a reason."),
    hint("The lock screen only ever shows fixed words and how many are waiting, never the task. With the icon ON it may also show one icon you pick on the task: 🧹 💊 📞 🛒 🏃 💸."),
  ];
}

// Bedtime guard, leave-on-time and the check-in pushes (phone-nudges.js): fixed words, once each
function nudgeLines(n) {
  const set = async change => { message = ""; await call("/api/phone/nudges", change); loadStatus(); };
  return [
    sub("PUSHES"),
    row("Bedtime guard", toggle(n.bedtime, bedtime => set({ bedtime }))),
    row("Leave-on-time", toggle(n.leave, leave => set({ leave }))),
    row("Travel time", seg(n.travelChoices.map(m => [m, `${m}`]), n.travel, travel => set({ travel }))),
    row("Check-in reminders", toggle(n.checkins, checkins => set({ checkins }))),
    row("Night-shift break", toggle(n.breaks, breaks => set({ breaks }))),
    hint("Bedtime: still at the PC 30 min before bed (13:30 on night days), Core turns red and the phone gets “Bed, Meatbag.” Leave: for an event with a place, “Time to leave in 15 min” at its start minus the travel time minus 15. The words never include the event."),
  ];
}

// ---- the phone's copy of the open tasks ----
async function sendSnapshot(force) {
  const body = phoneSnapshot(), text = JSON.stringify(body);
  if (!force && text === lastSent) return;
  try { if ((await postJson("/api/phone/snapshot", body)).ok) lastSent = text; } catch { /* the helper is down: the next change or resend tries again */ }
}

export function setupPhone() {
  addSetting("phone", render);
  onSettingsOpen(() => { message = ""; loadStatus(true); });
  if (isStrayTab()) return; // a plain tab on the real port has its own empty tasks and must not send them
  sendSnapshot(true);
  onChange(() => { clearTimeout(sendTimer); sendTimer = setTimeout(() => sendSnapshot(false), SEND_DELAY_MS); });
  for (const k of ["away", "back"]) onHostCommand(k, () => setTimeout(() => sendSnapshot(true), SEND_DELAY_MS)); // the bedtime guard needs to know
  setInterval(() => sendSnapshot(true), RESEND_MS);
}
