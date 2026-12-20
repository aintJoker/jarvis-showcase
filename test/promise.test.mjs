// The promise (public/core/promise.js): the deadline, kept / late / broken, the strip, and DONE / +1 HOUR / NO
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { deadlineFor, deadline, statusOf, strip, promiseBy, answer, todays, owedToday, promiseForPhone, EXTRA_MS } = await import("../public/core/promise.js");
const { state, tallyDay } = await import("../public/core/store.js");

const H = 3600e3, at = s => +new Date(s);
const BED = at("2026-12-18T22:30:00");

test("the deadline: hours from now rounded up to the hour, never after wind-down; bed is wind-down", () => {
  assert.equal(deadlineFor("4", at("2026-12-18T10:20:00"), BED), at("2026-12-18T15:00:00"));
  assert.equal(deadlineFor("2", at("2026-12-18T10:00:00"), BED), at("2026-12-18T12:00:00"), "on the hour stays");
  assert.equal(deadlineFor("6", at("2026-12-18T19:10:00"), BED), BED, "capped at bedtime");
  assert.equal(deadlineFor("bed", at("2026-12-18T10:00:00"), BED), BED);
});

test("status: open, due at the deadline (+1 hour moves it), kept before it, late after, broken by NO or the day ending", () => {
  const p = { day: "2026-12-18", by: at("2026-12-18T15:00:00"), setAt: at("2026-12-18T10:00:00") };
  assert.equal(statusOf(p, at("2026-12-18T14:59:00")), "open");
  assert.equal(statusOf(p, at("2026-12-18T15:00:00")), "due");
  assert.equal(statusOf({ ...p, extended: true }, at("2026-12-18T15:30:00")), "open");
  assert.equal(deadline({ ...p, extended: true }), p.by + EXTRA_MS);
  assert.equal(statusOf({ ...p, moved: at("2026-12-18T14:00:00") }), "kept");
  assert.equal(statusOf({ ...p, moved: at("2026-12-18T17:00:00") }), "late");
  assert.equal(statusOf({ ...p, no: true }, at("2026-12-18T15:10:00")), "broken");
  assert.equal(statusOf({ ...p, no: true, moved: at("2026-12-18T18:00:00") }), "late", "done after a NO still counts, late");
  assert.equal(statusOf(p, at("2026-12-19T09:00:00"), "2026-12-19"), "broken", "the day ended");
});

test("the strip: 14 days, oldest first, today last", () => {
  const ps = [{ day: "2026-12-18", by: 1, moved: 1 }, { day: "2026-12-16", by: 1, no: true }, { day: "2026-12-04", by: 1, moved: 1 }, { day: "2026-12-10", by: 10, moved: 20 }];
  const s = strip(ps, "2026-12-18", 5);
  assert.equal(s.length, 14);
  assert.equal(s[13], "k");
  assert.equal(s[11], "b");
  assert.equal(s[5], "l");
  assert.equal(s.filter(Boolean).length, 3, "4 Dec is too old");
});

test("promise, +1 hour once, NO is owed (the Gaming Deal's lock), DONE ticks the next step and keeps it", () => {
  const id = Date.now();
  state.tasks = [{ id, name: "Pick the subscription to cancel", done: false, subs: [{ id: 1, name: "List them", done: false }] }];
  state.oneThing = { id };
  state.promises = [];
  state.shiftWeeks = [];
  const p = promiseBy("bed");
  assert.equal(todays().day, tallyDay());
  assert.equal(p.name, "Pick the subscription to cancel");
  assert.match(answer("hour"), /One hour/);
  assert.throws(() => answer("hour"), /Used it/);
  answer("no");
  assert.equal(owedToday()?.id, id);
  assert.equal(promiseForPhone().status, "broken");
  answer("done");
  assert.equal(state.tasks[0].subs[0].done, true, "DONE ticks the next step");
  assert.equal(owedToday(), null);
  assert.ok(["kept", "late"].includes(promiseForPhone().status));
  assert.throws(() => answer("no"), /No promise/);
});

test("no do-overs once due, missed or kept; a task made secret later goes quiet", () => {
  const id = Date.now() + 1;
  state.tasks = [{ id, name: "Hidden later", done: false }];
  state.oneThing = { id };
  state.promises = [];
  promiseBy("bed");
  promiseBy("2"); // still open: changing your mind is fine
  answer("no");
  assert.throws(() => promiseBy("bed"), /No do-overs/);
  state.tasks = [{ id, name: "Hidden later", done: false, secret: true }];
  assert.equal(promiseForPhone().name, undefined);
  assert.equal(owedToday(), null);
});

test("no one thing, no promise", () => {
  state.oneThing = null;
  assert.throws(() => promiseBy("4"), /one thing first/);
});
