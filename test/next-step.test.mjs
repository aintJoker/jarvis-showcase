// Core's next step (public/core/next-step.js): which step Core shows, what DONE and NOT NOW do, and today's wins
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { nextTasks, stepOf, headline, subLine, nextStep, doStep, skipStep, winsToday, DAY_GOAL } = await import("../public/core/next-step.js");
const { state } = await import("../public/core/store.js");
const { touchTask } = await import("../public/core/task-rot.js");

const DAY = 24 * 3600 * 1000, NOW = Date.now();
const task = (days, extra = {}) => ({ id: NOW - days * DAY, name: "Update CV", done: false, subs: [], ...extra });
const reset = tasks => { state.tasks = tasks; state.doneToday = []; state.stepWins = undefined; state.nextSkip = undefined; };

test("the least recently moved open task goes first; never a secret or finished one; passed-over ones go last", () => {
  const list = [task(2, { name: "B" }), task(9, { name: "A" }), task(30, { name: "secret", secret: true }), task(40, { name: "done", done: true })];
  assert.deepEqual(nextTasks(list, [], NOW).map(t => t.name), ["A", "B"]);
  assert.deepEqual(nextTasks(list, [list[1].id], NOW).map(t => t.name), ["B", "A"]);
  assert.deepEqual(nextTasks(list, [], NOW, list[0].id).map(t => t.name), ["B", "A"], "today's one thing goes first");
});

test("the step is the first open sub-step, or the task itself", () => {
  assert.deepEqual(stepOf(task(1, { name: "Book dentist" })), { name: "Book dentist", at: 0, of: 1 });
  const subs = [{ id: 1, name: "List what you pay for", done: true }, { id: 2, name: "Pick the one to cancel", done: false }];
  assert.deepEqual(stepOf(task(1, { subs })), { name: "Pick the one to cancel", at: 1, of: 2 });
  assert.equal(stepOf(task(1, { subs: [{ id: 1, name: "x", done: true }] })).name, null);
});

test("the headline lights everything after the first word", () => {
  assert.deepEqual(headline("Pick the one to cancel"), { first: "Pick", rest: "the one to cancel." });
  assert.deepEqual(headline("Ring the bank!"), { first: "Ring", rest: "the bank." });
  assert.deepEqual(headline("Vacuum"), { first: "Vacuum", rest: "" });
});

test("a rotting task gets a roast with its age; a fresh one a push; neither names the task", () => {
  assert.match(subLine(task(9), NOW), /\b9\b/);
  assert.doesNotMatch(subLine(task(1), NOW), /Update CV|\d/);
});

test("DONE ticks the step and counts a win; the last DONE ticks the task", () => {
  const subs = [{ id: 1, name: "One", done: false }];
  reset([task(5, { subs })]);
  const id = state.tasks[0].id;
  assert.ok(doStep(id));
  assert.equal(state.tasks[0].subs[0].done, true);
  assert.equal(winsToday(), 1);
  assert.equal(nextStep().step.name, null, "all steps done: TICK IT");
  doStep(id);
  assert.equal(state.tasks[0].done, true);
  assert.equal(winsToday(), 2, "the task joins today's log");
  assert.equal(doStep(123), null, "an unknown id does nothing");
});

test("steps ticked anywhere count (the Tasks card and the phone use touchTask)", () => {
  reset([task(1)]);
  touchTask(state.tasks[0]); touchTask(state.tasks[0]);
  assert.equal(winsToday(), 2);
  assert.equal(DAY_GOAL, 5);
});

test("NOT NOW moves on, and a secret task is never shown", () => {
  reset([task(9, { name: "A" }), task(5, { name: "B" }), task(20, { name: "S", secret: true })]);
  assert.equal(nextStep().task.name, "A");
  skipStep(state.tasks[0].id);
  assert.equal(nextStep().task.name, "B");
  reset([task(3, { secret: true })]);
  assert.equal(nextStep(), null);
});
