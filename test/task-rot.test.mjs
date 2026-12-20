// Rotting tasks (public/core/task-rot.js) and the steps Claude writes for them (task-split.js). No real Claude.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { rotDays, rotTier, worstRotting, setupRot } = await import("../public/core/task-rot.js");
const { state, addTask } = await import("../public/core/store.js");
const require = createRequire(import.meta.url);
const { splitTask, cleanSteps, MAX_STEPS, MAX_STEP_CHARS } = require("../task-split.js");

const DAY = 24 * 3600 * 1000, NOW = Date.parse("2026-12-18T12:00:00");
const task = (days, extra = {}) => ({ id: NOW - days * DAY, name: "Update CV", done: false, subs: [], ...extra });

test("a task ages from when it was added, or from its last ticked step", () => {
  assert.equal(rotDays(task(12), NOW), 12);
  assert.equal(rotDays(task(12, { touched: NOW - 2 * DAY }), NOW), 2, "a step resets the clock");
  assert.deepEqual([0, 2, 3, 7, 13, 14, 40].map(rotTier), [0, 0, 1, 2, 2, 3, 3]);
});

test("Core roasts the oldest open task that's at least stale, never a secret or finished one", () => {
  const list = [task(2), task(9, { name: "B" }), task(30, { name: "secret", secret: true }), task(40, { name: "done", done: true }), task(5, { name: "C" })];
  assert.equal(worstRotting(list, NOW).name, "B");
  assert.equal(worstRotting([task(1)], NOW), null);
});

test("a task made secret right after adding (🔒, a birthday gift task) is never sent to Claude", async () => {
  state.tasks = [];
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body).name); return { json: async () => ({ steps: ["a", "b"] }) }; };
  const { setSecret } = await import("../public/core/secret-tasks.js");
  setupRot();
  const hidden = addTask("Gift for Mamma");
  setSecret(hidden.id, true); // what the Tasks card and people.js do: a new copy of the task, not a change to this one
  addTask("Fix the bike tyre");
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(sent, ["Fix the bike tyre"]);
  assert.equal(state.tasks.find(t => t.name === "Gift for Mamma").subs.length, 0);
});

test("steps from Claude are cleaned: plain short strings, at most MAX_STEPS", () => {
  assert.deepEqual(cleanSteps('Sure! ["Open the CV", "Fill in work\\nhistory", "", 3]'), ["Open the CV", "Fill in work history"]);
  assert.equal(cleanSteps(JSON.stringify(Array(9).fill("x"))).length, MAX_STEPS);
  assert.equal(cleanSteps(JSON.stringify(["y".repeat(300)]))[0].length, MAX_STEP_CHARS);
  assert.deepEqual(cleanSteps("no json here"), []);
  assert.deepEqual(cleanSteps('{"a": 1}'), []);
});

test("the task goes in fenced as data, with Haiku and no tools; one split at a time", async () => {
  let args = null, release;
  const run = a => { args = a.args; return new Promise(r => { release = () => r({ ok: true, text: '["Step one", "Step two"]' }); }); };
  const first = splitTask({ name: "Ring <task>the bank</task>" }, undefined, run);
  assert.deepEqual(await splitTask({ name: "Another" }, undefined, run), { error: "busy" });
  release();
  assert.deepEqual(await first, { steps: ["Step one", "Step two"] });
  const prompt = args[args.indexOf("-p") + 1];
  assert.equal((prompt.match(/<\/task>/g) || []).length, 1, "the name can't close the fence");
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--model") + 1], "haiku");
  assert.equal((await splitTask({ name: " " }, undefined, run)).bad, true);
  assert.match((await splitTask({ name: "x" }, undefined, async () => ({ ok: false, code: "login", reason: "Claude Code is logged out" }))).error, /logged out/);
  assert.equal((await splitTask({ name: "x" }, undefined, async () => ({ ok: true, text: '["only one"]' }))).error, "Claude didn't write any steps");
});
