// phone-nags.js: the ladder's timing, quiet hours, snoozes with reasons, fixed words only, and the icon switch. Temp folders.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createNags, decide, rungAt, message, cleanNags, RUNGS, SNOOZES_PER_DAY, MAX_PER_DAY } = require("../phone-nags.js");

const at = hm => new Date(`2026-12-14T${hm}:00`);
const ON = { on: true, icons: false };
const nag = (id, hm, icon = "") => ({ id, since: at(hm).getTime(), icon });
const base = { settings: ON, nags: [nag("1", "10:00")], phase: "DAY OFF" };

test("rungAt: +0, +20, +40, +60, then every 30 min", () => {
  assert.deepEqual([0, 19, 20, 40, 60, 89, 90, 120].map(m => rungAt(m * 60000)), [1, 1, 2, 3, 4, 4, 5, 6]);
});

test("decide: nothing before the start; then one push per new rung", () => {
  assert.equal(decide({ ...base, now: at("09:59") }), null);
  assert.equal(decide({ ...base, now: at("10:00") }).rung, 1);
  assert.equal(decide({ ...base, now: at("10:10"), rungs: { 1: 1 } }), null);
  assert.deepEqual(decide({ ...base, now: at("10:20"), rungs: { 1: 1 } }).reached, { 1: 2 });
});

test("decide: quiet while asleep, napping, at work, in a meeting, off, or past the daily cap", () => {
  for (const phase of ["ASLEEP", "NAP", "AT WORK", null]) assert.equal(decide({ ...base, now: at("10:30"), phase }), null);
  const meeting = { start: at("10:00").toISOString(), end: at("10:30").toISOString(), allDay: false };
  assert.equal(decide({ ...base, now: at("10:35"), events: [meeting] }), null);
  assert.ok(decide({ ...base, now: at("10:45"), events: [meeting] }));
  assert.equal(decide({ ...base, now: at("10:30"), settings: { ...ON, on: false } }), null);
  assert.equal(decide({ ...base, now: at("10:30"), sent: MAX_PER_DAY }), null);
});

test("decide: a snoozed nag waits, then comes back at the rung it's reached", () => {
  const snoozed = { 1: { until: at("11:00").getTime() } };
  assert.equal(decide({ ...base, now: at("10:30"), rungs: { 1: 2 }, snoozed }), null);
  assert.equal(decide({ ...base, now: at("11:00"), rungs: { 1: 2 }, snoozed }).rung, 4);
});

test("message: fixed words and a count, never a name; the icon only when switched on", () => {
  const two = decide({ ...base, nags: [nag("1", "10:00", "trash"), nag("2", "10:30")], now: at("10:40") });
  const m = message(two, ON);
  assert.equal(m.title, "Jarvis");
  assert.equal(m.body, `${RUNGS[2]} 2 waiting.`);
  assert.equal(m.badge, 2);
  assert.equal(m.tag, "nag");
  assert.equal(message(two, { ...ON, icons: true }).title, "🧹 Jarvis");
});

test("cleanNags: digit ids, recent start times and known icons only", () => {
  const now = at("10:00").getTime();
  const out = cleanNags([{ id: "12", since: now, icon: "meds" }, { id: "x", since: now }, { id: "3", since: 0 }, { id: "4", since: now, icon: "<b>" }], now);
  assert.deepEqual(out, [{ id: "12", since: now, icon: "meds" }, { id: "4", since: now, icon: "" }]);
});

test("createNags: snoozes need a reason, run out, and reset the next day; tick pushes once per rung", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nags-"));
  const nags = createNags({ dataDir: dir });
  assert.equal(nags.snooze({ id: "1", reason: "nope" }, at("10:00")).ok, false);
  for (let i = 0; i < SNOOZES_PER_DAY; i++) assert.equal(nags.snooze({ id: "1", reason: "busy" }, at("10:00")).ok, true);
  assert.equal(nags.snooze({ id: "1", reason: "busy" }, at("10:00")).ok, false);
  assert.equal(nags.view(at("10:00")).snoozed["1"].reason, "Busy right now");
  assert.equal(nags.view(new Date("2026-12-15T10:00:00")).snoozesLeft, SNOOZES_PER_DAY);

  const sent = [];
  const snapshot = when => ({ at: when.toISOString(), shift: { phase: "DAY OFF" }, nags: [nag("5", "10:00")] });
  const push = async m => { sent.push(m); return 1; };
  const fresh = createNags({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "nags-")) });
  await fresh.tick({ now: at("10:00"), snapshot: snapshot(at("10:00")), events: [], push });
  await fresh.tick({ now: at("10:01"), snapshot: snapshot(at("10:01")), events: [], push });
  await fresh.tick({ now: at("10:20"), snapshot: snapshot(at("10:20")), events: [], push });
  assert.deepEqual(sent.map(m => m.body), [RUNGS[0], RUNGS[1]]);
  assert.equal(await fresh.tick({ now: at("11:30"), snapshot: snapshot(at("10:20")), events: [], push }), null); // stale snapshot
});

test("the helper's own nags: a 💊 dose not ticked after 30 min, a bill due within 3 days", () => {
  const { extraNags, needsProof, NAG_ID } = require("../phone-nags.js");
  const now = new Date("2026-12-14T12:00:00");
  const events = [{ title: "💊 Medisin", start: "2026-12-14T08:00:00", allDay: false }, { title: "💊 Kveld", start: "2026-12-14T22:00:00" },
    { title: "Lunsj", start: "2026-12-14T11:00:00" }, { title: "💊 Medisin", start: "2026-12-13T08:00:00" }];
  const bill = { id: "0b7c7a7e-1111-4222-8333-444455556666", payee: "Fjordkraft", due: "2026-12-16", daysLeft: 2, paid: false };
  const list = extraNags({ events, takenAt: () => null, bills: [bill, { ...bill, id: "0b7c7a7e-1111-4222-8333-444455556667", daysLeft: 9 }], now,
    settings: { meds: true, bills: true } });
  assert.deepEqual(list.map(n => n.kind), ["med", "med", "bill"]);
  assert.equal(list[0].since, Date.parse("2026-12-14T08:30:00"));
  assert.ok(list.every(n => NAG_ID.test(n.id)));
  assert.equal(list[2].since, new Date("2026-12-14T09:00:00").getTime(), "a bill's ladder starts at 09:00 each day");
  assert.equal(extraNags({ events, takenAt: e => (e.start.includes("08:00") ? "x" : null), now, settings: { meds: true } }).length, 1, "a ticked dose stops");
  assert.equal(extraNags({ events, bills: [bill], now, settings: { meds: false, bills: false } }).length, 0);
  assert.equal(needsProof({ proof: true }, { since: now - 59 * 60000 }, +now), false);
  assert.equal(needsProof({ proof: true }, { since: now - 61 * 60000 }, +now), true);
  assert.equal(needsProof({ proof: true }, { kind: "med", since: 0 }, +now), false, "medicine never needs proof");
});

test("the codeword is new each day and checked case-blind", () => {
  const { createNags } = require("../phone-nags.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nags-"));
  const nags = createNags({ dataDir: dir });
  const word = nags.codeword(new Date("2026-12-14T10:00:00"));
  assert.match(word, /^[a-z]+$/);
  assert.equal(nags.checkWord(` ${word.toUpperCase()} `, new Date("2026-12-14T11:00:00")), true);
  assert.equal(nags.checkWord("nope", new Date("2026-12-14T11:00:00")), false);
  for (let i = 0; i < 5; i++) nags.checkWord("nope", new Date("2026-12-14T11:00:00"));
  assert.equal(nags.checkWord(word, new Date("2026-12-14T11:00:00")), false, "5 misses: guessing stops for the day");
  assert.equal(nags.view().codeword, undefined, "the phone's view never carries it");
  assert.equal(nags.snooze({ id: "b-0b7c7a7e-1111-4222-8333-444455556666", reason: "later" }).ok, true, "a bill nag can be snoozed");
});
