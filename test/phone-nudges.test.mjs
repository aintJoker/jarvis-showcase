// phone-nudges.js: the bedtime guard, leave-on-time and the check-in pushes. Fixed words, once each. No real pushes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createNudges, decide, message, isPlace, WORDS, DEFAULTS } = require("../phone-nudges.js");

const at = hm => new Date(`2026-12-14T${hm}:00`);
const snap = (hm, extra = {}) => ({ at: at(hm).toISOString(), atPC: true, shift: { phase: "DAY OFF", sleep: +at("23:00") }, ...extra });
const kinds = list => list.map(d => d.kind);

test("bedtime: only from 30 min before bed, only while at the PC, then once more 30 min after bed", () => {
  assert.deepEqual(decide({ now: at("22:20"), settings: DEFAULTS, snapshot: snap("22:20") }), []);
  assert.deepEqual(kinds(decide({ now: at("22:31"), settings: DEFAULTS, snapshot: snap("22:31") })), ["bed"]);
  assert.deepEqual(decide({ now: at("22:31"), settings: DEFAULTS, snapshot: snap("22:31", { atPC: false }) }), [], "away from the PC: no push");
  const sent = { [`bed|${+at("23:00")}`]: true };
  assert.deepEqual(decide({ now: at("23:10"), settings: DEFAULTS, snapshot: snap("23:10"), sent }), []);
  assert.deepEqual(kinds(decide({ now: at("23:31"), settings: DEFAULTS, snapshot: snap("23:31"), sent })), ["bed2"]);
  assert.deepEqual(decide({ now: at("22:31"), settings: DEFAULTS, snapshot: { ...snap("21:50"), at: at("21:50").toISOString() } }), [], "stale: the PC may be asleep");
});

test("leave-on-time: events with a place, start − travel − 15 min, never online meetings or all-day events", () => {
  const events = [{ title: "Tannlege", start: at("14:00").toISOString(), location: "Storgata 1, Oslo" },
    { title: "Standup", start: at("14:00").toISOString(), location: "Microsoft Teams Meeting" },
    { title: "Ferie", start: at("14:00").toISOString(), allDay: true, location: "Hytta" }];
  assert.deepEqual(decide({ now: at("13:10"), settings: DEFAULTS, events }), []);
  assert.deepEqual(kinds(decide({ now: at("13:15"), settings: DEFAULTS, events })), ["leave"]);
  assert.deepEqual(decide({ now: at("13:31"), settings: DEFAULTS, events }), [], "too late to be useful");
  assert.equal(isPlace(""), false);
  assert.equal(isPlace("Zoom"), false);
});

test("check-ins: one push per window if not done, never at work", () => {
  const checkin = { day: "2026-12-14", amFrom: +at("07:15"), amTo: +at("10:15"), pmFrom: +at("21:00"), pmTo: +at("22:30"), morning: false, evening: false };
  assert.deepEqual(kinds(decide({ now: at("07:20"), settings: DEFAULTS, snapshot: snap("07:20", { checkin }) })), ["am"]);
  assert.deepEqual(decide({ now: at("07:20"), settings: DEFAULTS, snapshot: snap("07:20", { checkin: { ...checkin, morning: true } }) }), []);
  assert.deepEqual(decide({ now: at("07:20"), settings: DEFAULTS, snapshot: snap("07:20", { checkin, shift: { phase: "AT WORK" } }) }), []);
  assert.deepEqual(kinds(decide({ now: at("21:05"), settings: DEFAULTS, snapshot: snap("21:05", { checkin }) })), ["pm"]);
});

test("break: one push half way through a night shift, only while the PC is up to say so", () => {
  const night = hm => snap(hm, { atPC: false, shift: { phase: "AT WORK", sleep: +new Date("2026-12-15T14:00:00") } });
  const t = hm => new Date(`2026-12-15T${hm}:00`), s = hm => ({ ...night(hm), at: t(hm).toISOString() });
  assert.deepEqual(decide({ now: t("02:50"), settings: DEFAULTS, snapshot: s("02:50") }), []);
  assert.deepEqual(kinds(decide({ now: t("03:05"), settings: DEFAULTS, snapshot: s("03:05") })), ["break"]);
  assert.deepEqual(decide({ now: t("03:50"), settings: DEFAULTS, snapshot: s("03:50") }), [], "only in its half hour");
  assert.deepEqual(decide({ now: t("03:05"), settings: { ...DEFAULTS, breaks: false }, snapshot: s("03:05") }), []);
  assert.deepEqual(decide({ now: at("15:05"), settings: DEFAULTS, snapshot: snap("15:05") }), [], "not on a day off");
});

test("pushes carry only the fixed words, and each goes out once a day", async () => {
  for (const k of Object.keys(WORDS)) assert.equal(message(k).body, WORDS[k]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nudges-")), sent = [];
  const nudges = createNudges({ dataDir: dir });
  const push = async m => { sent.push(m); return 1; };
  await nudges.tick({ now: at("22:40"), snapshot: snap("22:40"), events: [], push });
  await nudges.tick({ now: at("22:41"), snapshot: snap("22:41"), events: [], push });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, WORDS.bed);
  assert.equal(nudges.setSettings({ travel: 999, bedtime: false }).travel, 30, "only a listed travel time");
  assert.equal(nudges.settings().bedtime, false);
});

test("deadline: once at today's promise's deadline (an open one turns due by the clock), not when kept, not an hour late", () => {
  const promise = { status: "open", by: +at("15:00"), name: "x", strip: [] };
  assert.deepEqual(decide({ now: at("14:59"), settings: DEFAULTS, snapshot: snap("14:59", { promise }) }), []);
  assert.deepEqual(kinds(decide({ now: at("15:01"), settings: DEFAULTS, snapshot: snap("15:01", { promise }) })), ["deadline"]);
  assert.deepEqual(decide({ now: at("15:01"), settings: DEFAULTS, snapshot: snap("15:01", { promise: { ...promise, status: "kept" } }) }), []);
  assert.deepEqual(decide({ now: at("16:01"), settings: DEFAULTS, snapshot: snap("16:01", { promise }) }), [], "the PC was asleep: not late");
  assert.deepEqual(decide({ now: at("15:01"), settings: DEFAULTS, snapshot: snap("15:01", { promise }), sent: { [`deadline|${+at("15:00")}`]: true } }), []);
  assert.equal(message("deadline").body, WORDS.deadline);
});
