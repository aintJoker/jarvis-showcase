// Jarvis speaks first (public/core/speak-first.js): when he may talk, and what he says. No audio.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { shouldSpeak, greeting } = await import("../public/core/speak-first.js");
const { toastMessage } = await import("../public/core/toast.js");
const MIN = 60 * 1000, NOW = Date.parse("2026-12-18T15:00:00");
const ok = extra => shouldSpeak({ now: NOW, awayMs: 30 * MIN, ...extra });

test("speaks after 20+ minutes away, with a line to say, when switched on", () => {
  assert.equal(ok(), true);
  assert.equal(ok({ awayMs: 10 * MIN }), false, "a short break gets no greeting");
  assert.equal(ok({ hasLine: false }), false);
  assert.equal(ok({ on: false }), false);
});

test("at most once per 20 minutes, never while muted or before the morning brief", () => {
  assert.equal(ok({ lastAt: NOW - 5 * MIN }), false);
  assert.equal(ok({ lastAt: NOW - 25 * MIN }), true);
  assert.equal(ok({ mutedUntil: NOW + MIN }), false, "SHUT UP");
  assert.equal(ok({ mutedUntil: NOW - MIN }), true);
  assert.equal(ok({ briefDue: true }), false, "the brief speaks first in the morning");
});

test("the greeting fits the time away and drops emoji the voice would read out", () => {
  assert.match(greeting(8 * 60 * MIN, "☝ Next: Fill in the work history"), /^Oh, you're alive\..*Next: Fill in the work history$/);
  assert.match(greeting(90 * MIN, "x"), /^Back again/);
  assert.doesNotMatch(greeting(30 * MIN, "🛏 Bed in 10 min"), /🛏/);
});

test("the toast gets the line without emoji, at most two buttons, and SHUT UP only when asked", () => {
  const run = () => {};
  assert.deepEqual(toastMessage("☝ Next: Fill in the work history", [{ label: "STEP DONE", run }], true),
    { text: "Next: Fill in the work history", acts: ["STEP DONE"], shut: true });
  assert.deepEqual(toastMessage("Game time", [{ label: "DEAL", run }, { label: "PLAY ANYWAY", run }, { label: "X", run }]).acts, ["DEAL", "PLAY ANYWAY"]);
  assert.equal(toastMessage("Bed in 10 min").shut, false);
});
