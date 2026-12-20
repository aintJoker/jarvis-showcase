// Saved app state (tasks with subtasks, today's tally, notes, quick links, minimized cards, the running
// timer session), shared by the widgets. Today's tally is `done` (focus sessions), `focusMin` (their minutes)
// and `doneToday` (the tasks finished, kept after they leave the list; see task-done.js).
// Widgets change `state`, call save(), and every onChange listener re-renders.
// A day runs from waking up, not from midnight (core/shift.js), so a night shift's tally survives 00:00.
import { dayKey } from "./dom.js";
import { logicalDay } from "./shift.js";

const KEY = "focus-timer-v1";
const DAY_CHECK_MS = 60 * 1000;

function load() {
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  const day = logicalDay(new Date(), s?.shiftWeeks);
  s = s || { tasks: [], activeId: null, day, done: 0 };
  if (s.day !== day) { s.day = day; s.done = 0; s.focusMin = 0; s.doneToday = []; s.taskBin = []; }
  if (s.focusMin == null) s.focusMin = (s.done || 0) * 25; // saved before minutes were counted: every session was 25 min
  if (!s.doneToday) s.doneToday = [];
  if (!Array.isArray(s.taskBin)) s.taskBin = []; // recently deleted (task.bin): kept until the day changes
  if (!Array.isArray(s.shopping)) s.shopping = []; // the shopping list (core/shopping.js): kept across days
  if (!s.learnedWords || typeof s.learnedWords !== "object" || Array.isArray(s.learnedWords)) s.learnedWords = {}; // the phone bar's corrections
  if (!Array.isArray(s.phoneNotes)) s.phoneNotes = []; // note lines the phone added, so it can take one back
  return s;
}

export const state = load();
export const today = () => dayKey(); // the plain date: the brief is meant to come after a shift, so it doesn't follow your waking day
export const tallyDay = () => logicalDay(new Date(), state.shiftWeeks);
const listeners = new Set();

// Set once a backup restore has written localStorage and the page is reloading: a save after that
// (e.g. the notes' pagehide commit) would overwrite the restored data with the old state.
let frozen = false;
export const freezeSaves = () => { frozen = true; };

export function save() {
  if (frozen) return;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.error("Couldn't save: nothing since this is kept", e); }
  // One widget's bug shouldn't stop the others from re-rendering
  listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } });
}
export const onChange = fn => listeners.add(fn);

// Adds a task (the first becomes active) and returns it. The id stays unique even for two in the same millisecond.
let lastId = 0;
export function addTask(name) {
  lastId = Math.max(Date.now(), lastId + 1);
  while (state.tasks.some(t => t.id === lastId)) lastId++;
  const task = { id: lastId, name, pomos: 0, done: false, subs: [] };
  state.tasks = [...state.tasks, task];
  if (!state.activeId) state.activeId = task.id;
  save();
  queueMicrotask(() => addedListeners.forEach(fn => fn(task))); // after the caller has made it secret, if it does
  return task;
}
const addedListeners = new Set();
export const onTaskAdded = fn => addedListeners.add(fn);

// Start a new day's tally once the date has changed. The window can live in the tray for days, so this
// is checked when a session finishes and whenever the window comes back, not only at load.
// Returns true if it started a new day (the caller saves).
export function newDayCheck() {
  if (state.day === tallyDay()) return false;
  state.day = tallyDay();
  state.done = 0;
  state.focusMin = 0;
  state.doneToday = [];
  state.taskBin = [];
  return true;
}
const checkDayAndSave = () => { if (newDayCheck()) save(); };
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkDayAndSave(); });
window.addEventListener("focus", checkDayAndSave);
setInterval(checkDayAndSave, DAY_CHECK_MS); // a window left open and in view overnight gets neither event
