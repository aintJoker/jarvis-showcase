// Rotting tasks. An open task ages from when it was added or last moved (a step ticked: `touched`); the Tasks card shows
// the age and Core's next step (core/next-step.js) puts the oldest first, with a roast. A new task gets its 15-minute
// steps written by Claude (POST /api/tasks/split, task-split.js); secret tasks never leave the page. The pure parts
// are exported for tests.
import { state, save, onTaskAdded, tallyDay } from "./store.js";
import { postJson } from "./api.js";

const DAY_MS = 24 * 3600 * 1000;
const TIERS = [3, 7, 14];          // days: stale, rotting, dead man walking
export const ROT_LABELS = ["", "STALE", "ROTTING", "DEAD"];
const born = t => Number(t.touched) || Number(t.id) || Date.now(); // a task's id is the time it was added
export const rotDays = (t, now = Date.now()) => Math.max(0, Math.floor((now - born(t)) / DAY_MS));
export const rotTier = days => TIERS.filter(d => days >= d).length;

// The most rotten open, normal task that's at least stale, or null
export function worstRotting(tasks, now = Date.now()) {
  const open = (tasks || []).filter(t => !t.done && !t.secret && rotTier(rotDays(t, now)) > 0);
  return open.sort((a, b) => born(a) - born(b))[0] || null;
}

// Ticking a step resets the rot and counts as one of today's wins (Core's DONE, the Tasks card and the phone's task.step)
export function touchTask(t) {
  t.touched = Date.now();
  const day = tallyDay();
  state.stepWins = { day, n: (state.stepWins?.day === day ? state.stepWins.n : 0) + 1 };
}

// ---- Claude writes the steps ----
const newSubs = names => names.map((name, i) => ({ id: Date.now() + i, name, done: false }));
async function askSteps(task) {
  try {
    const r = await postJson("/api/tasks/split", { name: task.name });
    const body = await r.json();
    return Array.isArray(body.steps) && body.steps.length ? { steps: body.steps } : { error: body.error === "busy" ? "Already writing steps for another task" : body.error || "No steps came back" };
  } catch { return { error: "The helper didn't answer" }; }
}
// A new task gets its steps, unless it's secret or already has some by the time Claude answers. Read from the list,
// not the object addTask() returned: making a task secret puts a new copy in its place (core/secret-tasks.js).
const current = id => state.tasks.find(x => x.id === id);
async function autoSplit(added) {
  const now = current(added.id);
  if (!now || now.secret || (now.subs || []).length) return;
  const { steps } = await askSteps(now);
  const t = current(added.id);
  if (!steps || !t || t.secret || t.done || (t.subs || []).length) return;
  t.subs = newSubs(steps);
  save();
}

export function setupRot() {
  onTaskAdded(autoSplit);
}
