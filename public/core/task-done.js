// Ticking a task off. The tick goes into today's log (state.doneToday) at once, so the count can't be lost by
// whatever happens to the task afterwards; CLEAR_MS later the task leaves the list. Every way of ticking comes
// through here (the box, voice, Claude). No DOM here, so it can be tested under Node.
import { state, save, onChange, newDayCheck } from "./store.js";

export const CLEAR_MS = 7000;

const logDone = ({ id, name, secret }) => { // a secret task stays secret in the log (core/secret-tasks.js)
  if (!state.doneToday.some(x => x.id === id)) state.doneToday = [...state.doneToday, secret ? { id, name, secret } : { id, name }];
};
const stripDone = ({ doneAt, ...task }) => ({ ...task, done: false });

export function setTaskDone(id, done) {
  const task = state.tasks.find(t => t.id === id);
  if (!task || !!task.done === done) return;
  if (!done) return reopenTask(task);
  newDayCheck();
  state.tasks = state.tasks.map(t => (t.id === id ? { ...t, done: true, doneAt: Date.now() } : t));
  logDone(task);
  save();
}

// Not done after all, also when the task has already left the list (UNDO of a voice or Claude tick can come late)
export function reopenTask(task, makeActive = false) {
  const onList = state.tasks.some(t => t.id === task.id);
  state.tasks = onList ? state.tasks.map(t => (t.id === task.id ? stripDone(t) : t)) : [...state.tasks, stripDone(task)];
  state.doneToday = state.doneToday.filter(x => x.id !== task.id);
  if (makeActive) state.activeId = task.id;
  save();
}

let timer = null;

function clearDue() {
  const now = Date.now();
  const gone = new Set(state.tasks.filter(t => t.done && now - t.doneAt >= CLEAR_MS).map(t => t.id));
  if (gone.size) {
    state.tasks = state.tasks.filter(t => !gone.has(t.id));
    if (gone.has(state.activeId)) state.activeId = state.tasks.find(t => !t.done)?.id ?? null;
    save();
  }
  schedule();
}

function schedule() {
  clearTimeout(timer);
  const due = state.tasks.filter(t => t.done).map(t => t.doneAt + CLEAR_MS);
  if (due.length) timer = setTimeout(clearDue, Math.max(0, Math.min(...due) - Date.now()));
}

// Ticked before the log existed: they showed as done today until now, so they count once and then leave
function adoptOldTicks() {
  const old = state.tasks.filter(t => t.done && !t.doneAt);
  if (!old.length) return;
  old.forEach(logDone);
  const now = Date.now();
  state.tasks = state.tasks.map(t => (t.done && !t.doneAt ? { ...t, doneAt: now } : t));
  save();
}

// Timers are worked out from the saved doneAt on every save, so a restart or an undone delete can't strand a ticked task
export function watchDoneTasks() {
  adoptOldTicks();
  onChange(schedule);
  schedule();
}
