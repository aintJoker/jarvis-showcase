import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

// Ticked before this feature existed: no time on it and not in any log. The module reads it as it loads.
const KEY = "focus-timer-v1";
const today = new Date();
const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
localStorage.setItem(KEY, JSON.stringify({ tasks: [{ id: 900, name: "Ticked long ago", done: true }], activeId: null, day, done: 0 }));
const { state, save, newDayCheck } = await import("../public/core/store.js");
const { CLEAR_MS, setTaskDone, reopenTask, watchDoneTasks } = await import("../public/core/task-done.js");

const useClock = t => t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
const setTasks = (...names) => {
  state.tasks = names.map((name, i) => ({ id: i + 1, name, pomos: 0, done: false, subs: [] }));
  state.doneToday = [];
  state.activeId = null;
};
const logged = () => state.doneToday.map(x => x.name);
const listed = () => state.tasks.map(t => t.name);

// Keep first: watching can only start once
test("a task ticked before this feature is counted once and cleared", t => {
  useClock(t);
  watchDoneTasks();
  assert.deepEqual(logged(), ["Ticked long ago"]);
  assert.deepEqual(listed(), ["Ticked long ago"]);
  t.mock.timers.tick(CLEAR_MS);
  assert.deepEqual(listed(), []);
  assert.deepEqual(logged(), ["Ticked long ago"]);
});

test("a tick counts at once, and the task leaves only when the delay is up", t => {
  useClock(t);
  setTasks("Ring the dentist", "Other");
  setTaskDone(1, true);
  assert.deepEqual(logged(), ["Ring the dentist"]);
  t.mock.timers.tick(CLEAR_MS - 1);
  assert.deepEqual(listed(), ["Ring the dentist", "Other"]);
  t.mock.timers.tick(1);
  assert.deepEqual(listed(), ["Other"]);
  assert.deepEqual(logged(), ["Ring the dentist"]);
});

test("each task gets its own full delay", t => {
  useClock(t);
  setTasks("First", "Second");
  setTaskDone(1, true);
  t.mock.timers.tick(3000);
  setTaskDone(2, true);
  t.mock.timers.tick(CLEAR_MS - 3000);
  assert.deepEqual(listed(), ["Second"]);
  t.mock.timers.tick(3000);
  assert.deepEqual(listed(), []);
});

test("unticking in time keeps the task and takes it off the count", t => {
  useClock(t);
  setTasks("Mis-tick");
  setTaskDone(1, true);
  t.mock.timers.tick(1000);
  setTaskDone(1, false);
  t.mock.timers.tick(CLEAR_MS * 2);
  assert.deepEqual(listed(), ["Mis-tick"]);
  assert.deepEqual(logged(), []);
  assert.equal(state.tasks[0].done, false);
  assert.equal("doneAt" in state.tasks[0], false);
});

test("ticking twice counts once", t => {
  useClock(t);
  setTasks("Once");
  setTaskDone(1, true);
  setTaskDone(1, true);
  assert.deepEqual(logged(), ["Once"]);
  t.mock.timers.tick(CLEAR_MS); // no timer left behind for the next test's clock
});

test("deleting a ticked task keeps the count, deleting an open one never adds to it", t => {
  useClock(t);
  setTasks("Ticked", "Open");
  setTaskDone(1, true);
  state.tasks = [];
  save();
  t.mock.timers.tick(CLEAR_MS);
  assert.deepEqual(logged(), ["Ticked"]);
});

test("when the active task leaves, the next open one becomes active", t => {
  useClock(t);
  setTasks("Active", "Also ticked", "Next open");
  state.activeId = 1;
  setTaskDone(1, true);
  setTaskDone(2, true);
  t.mock.timers.tick(CLEAR_MS);
  assert.equal(state.activeId, 3);
});

test("the active task stays active during the delay, and nothing is left to pick after the last one", t => {
  useClock(t);
  setTasks("Only one");
  state.activeId = 1;
  setTaskDone(1, true);
  assert.equal(state.activeId, 1);
  t.mock.timers.tick(CLEAR_MS);
  assert.equal(state.activeId, null);
});

test("a task that has already left can be reopened", t => {
  useClock(t);
  setTasks("Too quick", "Other");
  state.activeId = 1;
  setTaskDone(1, true);
  const snapshot = state.tasks[0];
  t.mock.timers.tick(CLEAR_MS);
  reopenTask(snapshot, true);
  assert.deepEqual(listed(), ["Other", "Too quick"]);
  assert.equal(state.tasks[1].done, false);
  assert.equal(state.activeId, 1);
  assert.deepEqual(logged(), []);
  t.mock.timers.tick(CLEAR_MS * 2);
  assert.deepEqual(listed(), ["Other", "Too quick"]);
});

test("an unknown id changes nothing", () => {
  setTasks("Here");
  setTaskDone(42, true);
  assert.deepEqual(logged(), []);
});

test("a new day starts a new count", () => {
  setTasks();
  state.doneToday = [{ id: 1, name: "Yesterday's" }];
  state.day = "2000-01-02";
  assert.equal(newDayCheck(), true);
  assert.deepEqual(logged(), []);
});
