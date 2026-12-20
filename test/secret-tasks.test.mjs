// Secret tasks: on the Tasks card's hidden shelf and nowhere else. Everything that hands task names on (Claude,
// the brief, the wrap-up, memory, commands) reads them through these filters.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../public/core/store.js";
import { shownTasks, shownDone, setSecret, activeTaskName } from "../public/core/secret-tasks.js";
import { setTaskDone } from "../public/core/task-done.js";
import { findTask } from "../public/core/task-commands.js";

function fresh() {
  state.tasks = [
    { id: 1, name: "Ring the dentist", pomos: 0, done: false },
    { id: 2, name: "Buy gift for her birthday", pomos: 0, done: false, secret: true },
  ];
  state.doneToday = [];
  state.activeId = 1;
}

test("secret tasks are left out of what's shown to others", () => {
  fresh();
  assert.deepEqual(shownTasks().map(t => t.id), [1]);
});

test("making a task secret and back again doesn't change anything else about it", () => {
  fresh();
  setSecret(1, true);
  assert.deepEqual(shownTasks(), []);
  setSecret(1, false);
  assert.deepEqual(state.tasks[0], { id: 1, name: "Ring the dentist", pomos: 0, done: false });
});

test("a secret task ticked off stays secret in today's log, so memory and the wrap-up skip it", () => {
  fresh();
  setTaskDone(2, true);
  setTaskDone(1, true);
  assert.deepEqual(shownDone().map(d => d.name), ["Ring the dentist"]);
});

test("the active task's name is hidden when it's a secret one", () => {
  fresh();
  assert.equal(activeTaskName(), "Ring the dentist");
  state.activeId = 2;
  assert.equal(activeTaskName(), "a secret task");
  state.activeId = null;
  assert.equal(activeTaskName(), null);
});

test("commands (voice, Claude, other programs) can't find a secret task by its name", () => {
  fresh();
  assert.throws(() => findTask("gift", shownTasks()), /No task matches/);
  assert.equal(findTask("dentist", shownTasks()).id, 1);
});
