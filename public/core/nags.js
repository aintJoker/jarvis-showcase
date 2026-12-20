// The nag ladder's page side (options A + B of drafts/nag-daily-draft.html). A task gets t.nag = { since, icon } from its
// 🔔 (widgets/tasks.js); the phone snapshot sends the open ones to the helper (phone-nags.js), which pushes ever ruder fixed
// words until the task is ticked. Here: setting and clearing a nag, the list for the phone, and Core's line, which may name
// the task because it's on this screen only. Who's snoozed and why comes from the helper (/api/phone/nags), since the
// snoozes are tapped on the phone. Secret tasks never get a nag: the phone would show their name. The phone can start and
// stop a nag too (task.nag / task.unnag, by id). The helper's own nags (a 💊 dose, a bill) show on Core's line as well.
import { state, save } from "./store.js";
import { hhmm } from "./dom.js";
import { setTaskDone } from "./task-done.js";
import { addSpeaker, SAY, refreshSay } from "./core-say.js";
import { registerCommand, CommandFailure } from "./commands.js";

export const ICONS = { trash: "🧹", meds: "💊", call: "📞", shop: "🛒", workout: "🏃", money: "💸" }; // phone-nags.js has the same keys
const POLL_MS = 60 * 1000;
let view = { on: true, icons: false, snoozed: {}, snoozesLeft: 2, extra: [], codeword: "" };

// The same ladder as the helper: rung 1 at the start, then +20, +40, +60 min, then one more every 30 min
export function rungAt(ms) {
  const m = Math.max(0, ms) / 60000;
  return m <= 60 ? Math.floor(m / 20) + 1 : 4 + Math.floor((m - 60) / 30);
}

export function setNag(id, since, icon) {
  const t = state.tasks.find(x => x.id === id);
  if (!t || t.secret) return;
  t.nag = since == null ? undefined : { since, icon: Object.hasOwn(ICONS, icon ?? "") ? icon : (t.nag?.icon || "") };
  save();
}

// Today at hh:mm, as a time stamp (a start time in the past starts the ladder at once)
export function todayAt(time, now = new Date()) {
  const [h, m] = String(time).split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0).getTime();
}

const openNags = () => state.tasks.filter(t => t.nag && !t.done && !t.secret);
export const nagsForPhone = () => openNags().slice(0, 20).map(t => ({ id: String(t.id), since: t.nag.since, icon: t.nag.icon || "" }));
export const nagView = () => view;
export const codeword = () => view.codeword || "";

// From the phone: 🔔 on a task row starts its nag now, a second tap stops it
function nagById(on) {
  return ({ id }) => {
    const t = state.tasks.find(x => String(x.id) === id && !x.done);
    if (!t) throw new CommandFailure("That task isn't on the list any more, Dude.");
    if (t.secret) throw new CommandFailure("A secret task can't nag: the phone would show its name.");
    const before = t.nag;
    return {
      text: `${on ? "Nag" : "Stop nagging"} · ${t.name}`,
      run() {
        setNag(t.id, on ? Date.now() : null);
        return { note: on ? `I'll nag you about “${t.name}” until it's done.` : `Stopped nagging about “${t.name}”.`,
          undo() { const x = state.tasks.find(y => y.id === t.id); if (x) { x.nag = before; save(); } return { note: "Back as it was." }; } };
      },
    };
  };
}

function sayNag(now = Date.now()) {
  const tasks = openNags().map(t => ({ id: String(t.id), since: t.nag.since, name: t.name, task: t }));
  const due = [...tasks, ...(view.extra || [])].filter(n => n.since <= now).sort((a, b) => a.since - b.since);
  if (!due.length) return null;
  const n = due[0], t = { name: n.name, nag: { since: n.since } }, s = view.snoozed?.[n.id];
  const min = Math.round((now - t.nag.since) / 60000);
  const more = due.length > 1 ? ` (+${due.length - 1} more)` : "";
  const text = s && s.until > now
    ? `${t.name}: snoozed (“${s.reason}”) until ${hhmm(s.until)}.${more}`
    : `${t.name}: ${min < 1 ? "due now" : `${min} min overdue`}. Rung ${rungAt(now - t.nag.since)}, and I don't run out of rungs.${more}`;
  // A 💊 is ticked on the phone (the medicine log), a bill on the BILLS card: only a task gets DONE here
  return { key: `nag-${n.id}-${n.since}`, text, acts: n.task ? [{ label: "DONE", run: () => setTaskDone(n.task.id, true) }] : [] };
}

export function registerNagCommands() {
  registerCommand("task.nag", nagById(true));
  registerCommand("task.unnag", nagById(false));
}

async function load() {
  try {
    const r = await fetch("/api/phone/nags");
    if (r.ok) view = await r.json();
  } catch { /* the helper is down: keep the last view */ }
  refreshSay();
}

export function setupNags() {
  addSpeaker(SAY.ASK - 5, sayNag); // a nag outranks everything else on Core's line
  registerNagCommands();
  load();
  setInterval(load, POLL_MS); // moves "N min overdue" on, and picks up 💊 and bill nags and the codeword
}
