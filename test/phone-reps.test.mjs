// phone-reps.js and phone-push.js: when the reps push goes out (times, follow-up, quiet hours, meetings), that only fixed
// codewords are sent, and that subscriptions are checked and dropped when gone. Temp folders, no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createReps, planDay, decide, cleanSettings, patternOf, FOLLOW_UP_MS, MAX_LATE_MS, JITTER_MIN } = require("../phone-reps.js");
const { createPushStore } = require("../phone-push.js");

const SEED = "a".repeat(64);
const ON = { ...cleanSettings({}), on: true };
const slots = [new Date("2026-11-20T10:05:00"), new Date("2026-11-20T15:00:00"), new Date("2026-11-20T20:00:00")];
const base = { settings: ON, slots, done: 0, sent: [], phase: "DAY OFF", events: [] };
const at = hm => new Date(`2026-11-20T${hm}:00`);

test("planDay: 3 or 2 times a day near the fixed hours, the same all day, different the next day", () => {
  const a = planDay("2026-11-20", 3, SEED);
  assert.deepEqual(planDay("2026-11-20", 3, SEED), a);
  a.forEach((t, i) => assert.ok(Math.abs(t - new Date(`2026-11-20T${[10, 15, 20][i]}:00:00`)) <= JITTER_MIN * 60000));
  assert.equal(planDay("2026-11-20", 2, SEED).length, 2);
  assert.notDeepEqual(planDay("2026-11-21", 3, SEED).map(t => t.getMinutes()), a.map(t => t.getMinutes()));
});

test("decide: nothing before the first time or when off; then the codeword with the next number", () => {
  assert.equal(decide({ ...base, now: at("10:00") }), null);
  assert.equal(decide({ ...base, now: at("10:30"), settings: { ...ON, on: false } }), null);
  assert.deepEqual(decide({ ...base, now: at("10:30") }), { slot: 0, followUp: false, text: "Reps · 1 of 3" });
  assert.equal(decide({ ...base, now: at("15:10"), done: 1 }).text, "Reps · 2 of 3");
  assert.equal(decide({ ...base, now: at("15:10"), done: 1, settings: { ...ON, word: "core" } }).text, "Core check");
});

test("decide: one follow-up after 45 minutes, then quiet; a session done stops it", () => {
  const sent = [{ slot: 0, at: at("10:30").getTime() }];
  assert.equal(decide({ ...base, now: at("11:00"), sent }), null);
  assert.equal(decide({ ...base, now: new Date(at("10:30").getTime() + FOLLOW_UP_MS), sent }).followUp, true);
  assert.equal(decide({ ...base, now: at("12:00"), sent: [...sent, { slot: 0, at: at("11:15").getTime() }] }), null);
  assert.equal(decide({ ...base, now: at("11:30"), sent, done: 1 }), null);
  assert.equal(decide({ ...base, now: at("21:00"), done: 3 }), null);
});

test("decide: quiet while asleep or napping, and without word from the dashboard; at work is fine", () => {
  for (const phase of ["ASLEEP", "NAP", null]) assert.equal(decide({ ...base, now: at("15:30"), done: 1, phase }), null, String(phase));
  assert.equal(decide({ ...base, now: at("15:30"), done: 1, phase: "AT WORK" }).slot, 1);
});

test("decide: a time held back for more than 2 hours is dropped, not sent the moment you wake up", () => {
  assert.ok(decide({ ...base, now: new Date(slots[2].getTime() + MAX_LATE_MS - 60000), done: 2 }));
  assert.equal(decide({ ...base, now: new Date(slots[2].getTime() + MAX_LATE_MS + 60000), done: 2, phase: "UP" }), null);
  // a follow-up that had to wait past the limit is dropped too
  const sent = [{ slot: 2, at: slots[2].getTime() }];
  assert.equal(decide({ ...base, now: at("22:30"), done: 2, sent, phase: "UP" }), null);
});

test("patternOf: which times the day follows, from the dashboard's shift label", () => {
  assert.equal(patternOf({ label: "Night 3/7", phase: "AT WORK" }), "night");
  assert.equal(patternOf({ label: "Last Monday", phase: "REST DAY" }), "night");
  assert.equal(patternOf({ label: "First Monday", phase: "DAY" }), "first");
  assert.equal(patternOf({ label: "Off day", phase: "DAY OFF" }), "off");
  assert.equal(patternOf(null), "off");
});

test("planDay: night days keep the off-week rhythm from the 22:00 wake-up (01, 06, 11); the first Monday fits before the nap", () => {
  const hours = (pattern, perDay = 3) => planDay("2026-12-02", perDay, SEED, pattern)
    .map(t => Math.round((t.getHours() * 60 + t.getMinutes()) / 60) % 24);
  assert.deepEqual(hours("off"), [10, 15, 20]);
  assert.deepEqual(hours("night"), [1, 6, 11]);
  assert.deepEqual(hours("first"), [9, 12, 15]);
  assert.deepEqual(hours("night", 2), [2, 10]);
  planDay("2026-12-02", 3, SEED, "night").forEach(t => assert.equal(t.toLocaleDateString("sv-SE"), "2026-12-02"));
  // every first-Monday time and its follow-up is before the 16:00 nap
  planDay("2026-12-14", 3, SEED, "first").forEach(t => assert.ok(t.getTime() + FOLLOW_UP_MS <= new Date("2026-12-14T16:00:00").getTime()));
});

test("createReps: a night day pushes at work, from the label the dashboard sends", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-reps-test-"));
  try {
    const reps = createReps({ dataDir: dir });
    reps.setSettings({ on: true });
    const day = new Date().toLocaleDateString("sv-SE");
    const seed = JSON.parse(fs.readFileSync(path.join(dir, "reps.json"), "utf8")).seed;
    const now = new Date(planDay(day, 3, seed, "night")[0].getTime() + 60000);
    const snapshot = { at: now.toISOString(), shift: { label: "Night 2/7", phase: "AT WORK" } };
    const r = await reps.tick({ now, snapshot, events: [], push: async () => 1 });
    assert.equal(r.slot, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("decide: waits until 10 minutes after a busy event, ignores free and all-day ones", () => {
  const meeting = { start: "2026-11-20T09:30:00", end: "2026-11-20T10:30:00", busy: true, allDay: false };
  assert.equal(decide({ ...base, now: at("10:35"), events: [meeting] }), null);
  assert.ok(decide({ ...base, now: at("10:41"), events: [meeting] }));
  assert.ok(decide({ ...base, now: at("10:35"), events: [{ ...meeting, busy: false }, { ...meeting, allDay: true }] }));
});

test("cleanSettings keeps only allowed values", () => {
  const s = cleanSettings({ on: "yes", perDay: 7, reps: 15, hold: 99, word: "<b>secret</b>", extra: 1 });
  assert.deepEqual(s, { ...cleanSettings({}), reps: 15 });
  assert.equal(cleanSettings({ word: "toString" }).word, "reps");
});

test("createReps: tick marks a push as sent before sending, counts sessions, caps them, keeps the seed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-reps-test-"));
  try {
    const reps = createReps({ dataDir: dir });
    reps.setSettings({ on: true });
    const sentMessages = [];
    const snapshot = { at: new Date().toISOString(), shift: { phase: "DAY OFF" } };
    const seed = JSON.parse(fs.readFileSync(path.join(dir, "reps.json"), "utf8")).seed;
    const late = new Date(planDay(new Date().toLocaleDateString("sv-SE"), 3, seed)[2].getTime() + 60000); // just after the last time today
    const first = await reps.tick({ now: late, snapshot: { ...snapshot, at: late.toISOString() }, events: [], push: async m => { sentMessages.push(m); return 1; } });
    assert.equal(first.slot, 2);
    assert.deepEqual(sentMessages[0], { title: "Jarvis", body: "Reps · 1 of 3", tag: "reps", url: "/phone/#reps" });
    assert.equal(await reps.tick({ now: late, snapshot: { ...snapshot, at: late.toISOString() }, events: [], push: async () => { throw new Error("must not push twice"); } }), null);
    assert.equal(await reps.tick({ now: late, snapshot: { at: new Date(late - 3600000).toISOString(), shift: { phase: "DAY OFF" } }, events: [], push: async () => 1 }), null, "stale shift");
    for (let i = 0; i < 9; i++) reps.markDone();
    assert.equal(reps.today(), 5);
    const again = createReps({ dataDir: dir });
    assert.equal(again.today(), 5);
    assert.equal(again.settings().on, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "reps.json"), "utf8")).seed.length, 64);
    assert.equal(again.view().title, "Reps · 3 of 3");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a test copy's reps don't write the data folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-reps-test-"));
  try {
    const reps = createReps({ dataDir: dir, readOnly: true });
    reps.setSettings({ on: true }); reps.markDone();
    assert.equal(fs.existsSync(path.join(dir, "reps.json")), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("push store: checks subscriptions, one per phone, drops gone ones, never sends elsewhere", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-pushstore-test-"));
  const keys = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  try {
    const calls = [];
    const store = createPushStore({ dataDir: dir, send: async (s, m) => { calls.push(s.endpoint); return s.endpoint.endsWith("gone") ? { ok: false, gone: true, status: 410 } : { ok: true, status: 201 }; } });
    assert.equal(store.subscribe("phone-a", { endpoint: "https://evil.example/x", keys }).ok, false);
    assert.equal(store.subscribe("phone-a", { endpoint: "https://web.push.apple.com/1", keys: { ...keys, auth: "x" } }).ok, false);
    assert.ok(store.subscribe("phone-a", { endpoint: "https://web.push.apple.com/1", keys }).ok);
    assert.ok(store.subscribe("phone-a", { endpoint: "https://web.push.apple.com/2", keys }).ok);
    assert.ok(store.subscribe("phone-b", { endpoint: "https://web.push.apple.com/gone", keys }).ok);
    assert.equal(store.count(), 2);
    assert.equal(await store.sendAll({ body: "Reps · 1 of 3" }), 1);
    assert.deepEqual(calls, ["https://web.push.apple.com/2", "https://web.push.apple.com/gone"]);
    assert.equal(store.has("phone-b"), false);
    store.remove("phone-a");
    assert.equal(createPushStore({ dataDir: dir }).count(), 0);
    assert.match(store.publicKey(), /^B[A-Za-z0-9_-]{86}$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
