// The Gaming Deal (public/core/game-deal.js): when Jarvis bargains, with what, and what he says. No games, no audio.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { didStepToday, pickStep, skipsThisWeek, dealLine, owedLine } = await import("../public/core/game-deal.js");
const DAY = 24 * 3600 * 1000, NOW = new Date("2026-12-18T19:40:00");
const task = (id, extra = {}) => ({ id, name: `Task ${id}`, done: false, subs: [], ...extra });

test("a step ticked or a task finished today counts; yesterday's and secret ones don't", () => {
  assert.equal(didStepToday({ tasks: [task(1, { touched: NOW - 3600e3 })] }, NOW), true);
  assert.equal(didStepToday({ tasks: [task(1, { touched: NOW - 2 * DAY })] }, NOW), false);
  assert.equal(didStepToday({ tasks: [], doneToday: [{ id: 2, name: "x" }] }, NOW), true);
  assert.equal(didStepToday({ tasks: [], doneToday: [{ id: 2, name: "x", secret: true }] }, NOW), false);
});

test("the deal is about the task you're on, else the oldest rotting one; its next open step; never a secret task", () => {
  const tasks = [
    task(NOW - 2 * DAY),
    task(NOW - 20 * DAY, { name: "Old", subs: [{ id: 1, name: "Done bit", done: true }, { id: 2, name: "Next bit", done: false }] }),
    task(NOW - 40 * DAY, { name: "Hidden", secret: true }),
  ];
  assert.deepEqual(pickStep(tasks, null, +NOW), { taskId: tasks[1].id, text: "Next bit" });
  assert.deepEqual(pickStep(tasks, tasks[0].id, +NOW), { taskId: tasks[0].id, text: tasks[0].name });
  assert.equal(pickStep([task(1, { secret: true }), task(2, { done: true })], null, +NOW), null);
});

test("dodged deals count for 7 days and show up in the next offer", () => {
  assert.equal(skipsThisWeek([NOW - DAY, NOW - 8 * DAY, NOW - 6 * DAY], +NOW), 2);
  assert.match(dealLine("World of Warcraft - Forever", "Fill in the work history", 0), /^World of Warcraft - Forever is loading\. Deal: 15 minutes on "Fill in the work history"/);
  assert.doesNotMatch(dealLine("x", "y", 0), /dodged/);
  assert.match(dealLine("x", "y", 2), /dodged 2 deals this week/);
  assert.match(dealLine("", "y", 1), /^The game is loading.*dodged 1 deal this/);
  assert.equal(dealLine("A".repeat(200), "y", 0).indexOf(" is loading"), 40, "a long name is cut");
});

test("a broken promise's deal names the promised step and says why", () => {
  assert.match(owedLine("Hades II", "List them"), /^Hades II\? You broke today's promise.*"List them"/);
});
