// daily.js: the facts parts are built without Claude, one run writes the words (with a stand-in Claude), the page is
// kept per day, two asks start one run, and a failed run waits before trying again. Temp folders, no real Claude.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createDaily, dayFacts, weekFacts, mondayOf } = require("../daily.js");

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "daily-")), "daily.json");
const at = (day, hm) => new Date(`${day}T${hm}:00`).toISOString();
const facts = async () => ({
  shift: { label: "First Monday" }, tasks: ["Ring tannlegen", "Ta ut søpla"], history: { "2026-12-13": { answer: "done", energy: 3 } },
  events: [{ title: "Noroff", start: at("2026-12-14", "10:00"), end: at("2026-12-14", "11:00"), allDay: false },
    { title: "Mamma's birthday", start: at("2026-12-16", "00:00"), end: at("2026-12-17", "00:00"), allDay: true }],
});
const fakeRun = (reply, calls) => async ({ args }) => { calls.push(args); return { ok: true, text: JSON.stringify(reply) }; };
const settle = () => new Promise(r => setTimeout(r, 20));

test("dayFacts: yesterday's answer, the shift, today's events and the plan day, no Claude", async () => {
  const f = dayFacts({ day: "2026-12-14", ...(await facts()) });
  assert.equal(f.yesterday, "🏃 ✓ Done · energy 3");
  assert.equal(f.shift, "First Monday");
  assert.deepEqual(f.today, ["10:00 Noroff"]);
  assert.equal(f.workout, "Mon Rest");
});

test("weekFacts: last week's scoreboard and what's coming", async () => {
  const f = weekFacts({ day: "2026-12-14", history: { "2026-12-08": { answer: "done", energy: 4 }, "2026-12-09": { answer: "skip" }, "2026-12-10": { answer: "bad", energy: 2 } }, events: (await facts()).events });
  assert.deepEqual(f.score, { workouts: "2/6", skipped: 1, energy: "3.0" });
  assert.equal(f.coming.length, 1);
  assert.equal(mondayOf("2026-12-17"), "2026-12-14");
});

test("get: writes once, answers 'writing' meanwhile, then serves the stored page without task names", async () => {
  const calls = [], file = tmp();
  const daily = createDaily({ file, run: fakeRun({ one: "Ring tannlegen", plus: ["Søpla"], note: "Do it, Meatbag." }, calls) });
  const now = new Date("2026-12-14T08:00:00");
  assert.deepEqual(daily.get("day", facts, now), { writing: true });
  assert.deepEqual(daily.get("day", facts, now), { writing: true });
  await settle();
  const { page } = daily.get("day", facts, now);
  assert.equal(calls.length, 1);
  assert.equal(page.one, "Ring tannlegen");
  assert.equal(page.tasks, undefined);
  assert.ok(calls[0].includes("--tools") && calls[0].includes("--strict-mcp-config"));
  assert.equal(createDaily({ file, run: fakeRun({}, calls) }).get("day", facts, now).page.one, "Ring tannlegen"); // kept on disk
});

test("get: nothing before 05:00; a failed run waits before trying again", async () => {
  const calls = [];
  const daily = createDaily({ file: tmp(), run: async ({ args }) => { calls.push(args); return { ok: false, reason: "Logged out" }; } });
  assert.ok(daily.get("day", facts, new Date("2026-12-14T04:00:00")).empty);
  daily.get("day", facts, new Date("2026-12-14T08:00:00"));
  await settle();
  assert.match(daily.get("day", facts, new Date("2026-12-14T08:01:00")).empty, /failed/);
  assert.equal(calls.length, 1);
});

test("get: the week page is keyed by its Monday and keeps only known fields", async () => {
  const calls = [];
  const daily = createDaily({ file: tmp(), run: fakeRun({ note: "2 of 6.", ideas: ["a", "b", "c", "d"], concept: { name: "Idempotency", text: "Twice = once." }, extra: "<x>" }, calls) });
  daily.get("week", facts, new Date("2026-12-16T08:00:00"));
  await settle();
  const { page } = daily.get("week", facts, new Date("2026-12-17T08:00:00"));
  assert.equal(page.ideas.length, 3);
  assert.equal(page.concept.name, "Idempotency");
  assert.equal(page.extra, undefined);
});
