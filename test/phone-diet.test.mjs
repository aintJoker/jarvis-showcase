// phone-diet.js: the phone's Diet card (meal ticks, water, weigh-ins) and the water nag. Temp folders, no real pushes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createDiet, ready, dayOf, waterWindow, decideWater, trend, message, WORDS, NAG_EVERY_MS } = require("../phone-diet.js");

const at = (hm, day = "2026-12-16") => new Date(`${day}T${hm}:00`);
const dayShift = (extra = {}) => ({ phase: "DAY OFF", wake: +at("07:00"), sleep: +at("23:00"), ...extra });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "diet-")), "diet.json");

await ready; // the page's day rule (public/core/shift.js) is loaded once, asynchronously

const WEEKS = [{ start: "2026-12-14", end: "2026-12-21" }]; // night shifts on the 14th to the 20th
test("your day, by the dashboard's rule: 22:00 on a shift day, 04:00 on other days", () => {
  assert.equal(dayOf(at("21:59", "2026-12-17"), WEEKS), "2026-12-17");
  assert.equal(dayOf(at("22:00", "2026-12-17"), WEEKS), "2026-12-18", "up for the shift: a new day");
  assert.equal(dayOf(at("03:00", "2026-12-18"), WEEKS), "2026-12-18", "midnight changes nothing during a shift");
  assert.equal(dayOf(at("01:00", "2026-12-23"), WEEKS), "2026-12-22", "an off night lasts until 04:00");
  assert.equal(dayOf(at("05:00", "2026-12-23"), null), "2026-12-23");
});

test("a new day starts once, at 22:00, and a helper restart after midnight doesn't wipe the ticks", () => {
  const file = tmp(), night = { phase: "UP", weeks: WEEKS };
  createDiet({ file }).set({ meal: "breakfast", done: true }, at("21:00", "2026-12-17"), night);
  const diet = createDiet({ file });
  assert.deepEqual(diet.set({ meal: "midday", done: true }, at("22:30", "2026-12-17"), night).diet.done, ["midday"], "22:30: a new day");
  const restarted = createDiet({ file }); // no snapshot yet: it still knows the weeks it saved
  assert.deepEqual(restarted.view(at("00:30", "2026-12-18"), null).done, ["midday"]);
  assert.deepEqual(createDiet({ file }).view(at("00:30", "2026-12-18"), { phase: "AT WORK" }).done, ["midday"], "no weeks sent: never backwards");
});

test("the switch from the old rule keeps today's count", () => {
  const file = tmp();
  fs.writeFileSync(file, JSON.stringify({ day: "2026-12-17", done: ["breakfast"], water: 3 })); // old: a night named by its first date
  const v = createDiet({ file }).view(at("23:00", "2026-12-17"), { phase: "AT WORK", weeks: WEEKS });
  assert.deepEqual([v.day, v.done], ["2026-12-18", ["breakfast"]]);
  assert.equal("water" in v, false, "nothing about water is kept any more");
});

test("water window: from 30 min after waking to 1 h before bed, quiet while asleep or napping, 08–21 without a shift", () => {
  const w = waterWindow(at("12:00"), dayShift());
  assert.deepEqual([w.from, w.to], [+at("07:30"), +at("22:00")]);
  assert.equal(waterWindow(at("06:00"), dayShift({ wake: +at("07:00") })), null, "not awake yet");
  assert.equal(waterWindow(at("23:30"), dayShift()), null, "after bedtime");
  assert.equal(waterWindow(at("12:00"), dayShift({ phase: "NAP" })), null);
  const f = waterWindow(at("12:00"), null);
  assert.deepEqual([f.from, f.to], [+at("08:00"), +at("21:00")]);
});

test("water nag: every hour inside the waking window, never at night", () => {
  const shift = dayShift(); // 07:30–22:00
  assert.equal(decideWater({ now: at("07:00"), shift, lastNag: 0 }), false, "before the window");
  assert.equal(decideWater({ now: at("07:30"), shift, lastNag: 0 }), true, "the first one at the window's start");
  assert.equal(decideWater({ now: at("08:15"), shift, lastNag: +at("07:30") }), false, "too soon after the last one");
  assert.equal(decideWater({ now: at("08:30"), shift, lastNag: +at("07:30") }), true);
  assert.equal(decideWater({ now: at("23:30"), shift, lastNag: 0 }), false, "never at night");
  assert.equal(NAG_EVERY_MS, 60 * 60 * 1000);
});

test("the push holds only fixed words and opens the Diet card", () => {
  const m = message(0);
  assert.equal(m.tag, "water");
  assert.equal(m.url, "/phone/#diet");
  assert.ok(WORDS.includes(m.body));
  assert.notEqual(message(0).body, message(1).body, "the words rotate");
});

test("weigh-in trend: this week's average against last week's", () => {
  const weighs = { "2026-12-01": 80, "2026-12-08": 79, "2026-12-09": 79.4, "2026-12-14": 78.2, "2026-12-16": 77.8 };
  assert.deepEqual(trend(weighs, "2026-12-16"), { avg: 78, prev: 79.2, count: 2 });
  assert.deepEqual(trend({ "2026-12-16": 77 }, "2026-12-16"), { avg: 77, prev: null, count: 1 });
  assert.equal(trend({}, "2026-12-16"), null);
});

test("ticks and weigh-ins are saved, checked, and the ticks reset on a new day (weigh-ins stay)", () => {
  const file = tmp(), shift = dayShift();
  const diet = createDiet({ file });
  assert.equal(diet.set({ meal: "breakfast", done: true }, at("08:00"), shift).ok, true);
  assert.equal(diet.set({ water: 2 }, at("09:00"), shift).ok, false, "water isn't logged any more");
  assert.equal(diet.set({ kg: 80.04 }, at("07:10"), shift).ok, true);
  assert.equal(diet.set({ meal: "pizza", done: true }, at("09:00"), shift).ok, false);
  assert.equal(diet.set({ kg: 12 }, at("09:00"), shift).ok, false);
  assert.equal(diet.set({ kg: "77" }, at("09:00"), shift).ok, false);
  const v = createDiet({ file }).view(at("12:00"), shift); // read back from disk
  assert.deepEqual(v.done, ["breakfast"]);
  assert.deepEqual(v.weighs, [{ day: "2026-12-16", kg: 80 }]);
  const next = createDiet({ file }).view(at("08:00", "2026-12-17"), dayShift({ wake: +at("07:00", "2026-12-17"), sleep: +at("23:00", "2026-12-17") }));
  assert.deepEqual([next.done, next.weighs.length], [[], 1]);
});

test("tick pushes once an hour; a test copy writes nothing", async () => {
  const file = tmp(), shift = dayShift(), sent = [];
  const diet = createDiet({ file });
  const push = async m => { sent.push(m); return 1; };
  await diet.tick({ now: at("10:00"), snapshot: { shift }, push });
  await diet.tick({ now: at("10:10"), snapshot: { shift }, push });
  await diet.tick({ now: at("11:00"), snapshot: { shift }, push });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].tag, "water");
  const ro = tmp(), copy = createDiet({ file: ro, readOnly: true });
  copy.set({ meal: "breakfast", done: true }, at("09:00"), shift);
  assert.equal(fs.existsSync(ro), false);
});
