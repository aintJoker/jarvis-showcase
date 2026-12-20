import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

// A saved state from an earlier day, with work worth keeping: the module reads it as it loads
const KEY = "focus-timer-v1";
localStorage.setItem(KEY, JSON.stringify({ tasks: [{ id: 1, name: "Keep me" }], activeId: 1, day: "2000-01-01", done: 4, focusMin: 100 }));
const { state, save, onChange, newDayCheck, freezeSaves, today, tallyDay, addTask } = await import("../public/core/store.js");

test("today is the local date as YYYY-MM-DD", () => {
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
  const now = new Date();
  assert.equal(today(), `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`);
});

test("loading on a new day resets the tally but keeps the tasks", () => {
  assert.equal(state.done, 0);
  assert.equal(state.focusMin, 0);
  assert.equal(state.day, tallyDay());
  assert.equal(state.tasks[0].name, "Keep me");
});

test("newDayCheck starts a new tally only when the date has changed", () => {
  assert.equal(newDayCheck(), false);
  Object.assign(state, { day: "2000-01-02", done: 3, focusMin: 75 });
  assert.equal(newDayCheck(), true);
  assert.deepEqual([state.done, state.focusMin, state.day], [0, 0, tallyDay()]);
});

test("addTask gives each task its own id, even in the same millisecond, and only the first becomes active", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 5000 });
  Object.assign(state, { tasks: [{ id: 5000, name: "Already here" }], activeId: null });
  const first = addTask("First"), second = addTask("Second");
  assert.equal(new Set(state.tasks.map(x => x.id)).size, 3);
  assert.deepEqual(first, { id: first.id, name: "First", pomos: 0, done: false, subs: [] });
  assert.equal(state.activeId, first.id);
  assert.equal(state.tasks.at(-1), second);
});

test("one listener's error doesn't stop the others", t => {
  t.mock.method(console, "error", () => {});
  let reached = false;
  onChange(() => { throw new Error("a widget's bug"); });
  onChange(() => { reached = true; });
  save();
  assert.equal(reached, true);
});

// Last: there's no unfreezing
test("after a restore has frozen saves, nothing overwrites the restored data", () => {
  localStorage.setItem(KEY, "restored");
  freezeSaves();
  state.done = 99;
  save();
  assert.equal(localStorage.getItem(KEY), "restored");
});
