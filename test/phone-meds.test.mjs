// The medicine log (phone-meds.js): a tick from the phone is one line per dose, and only for a 💊 event that is
// really in the calendar, so the phone can't write made-up text into it. Temp folder only.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const { createMedsLog, KEEP_DAYS } = createRequire(import.meta.url)("../phone-meds.js");

const MORNING = { title: "💊 Morning medicine", start: "2026-11-11T07:00:00.000Z", end: "2026-11-11T07:10:00.000Z", allDay: false };
const MEETING = { title: "Noroff – lecture", start: "2026-11-11T08:00:00.000Z", end: "2026-11-11T14:00:00.000Z", allDay: false };
let dir, clock, meds;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-meds-test-"));
  clock = { t: Date.parse("2026-11-11T07:12:00Z") };
  meds = createMedsLog({ file: path.join(dir, "meds-log.json"), now: () => clock.t });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a dose is ticked, shows as taken, and can be unticked", () => {
  assert.deepEqual(meds.set({ title: MORNING.title, start: MORNING.start, taken: true }, [MORNING]), { ok: true, takenAt: "2026-11-11T07:12:00.000Z" });
  assert.equal(meds.takenAt(MORNING), "2026-11-11T07:12:00.000Z");
  meds.set({ title: MORNING.title, start: MORNING.start, taken: false }, [MORNING]);
  assert.equal(meds.takenAt(MORNING), null);
});

test("only a 💊 event that's in the calendar can be ticked", () => {
  assert.equal(meds.set({ title: "💊 Made up", start: MORNING.start, taken: true }, [MORNING]).ok, false);
  assert.equal(meds.set({ title: MEETING.title, start: MEETING.start, taken: true }, [MEETING]).ok, false, "not medicine");
  assert.equal(meds.set({ title: MORNING.title, start: "2026-11-12T07:00:00.000Z", taken: true }, [MORNING]).ok, false, "wrong time");
  assert.equal(meds.set({ title: 42, start: null, taken: "yes" }, [MORNING]).ok, false);
});

test("the log survives a restart and is saved whole", () => {
  meds.set({ title: MORNING.title, start: MORNING.start, taken: true }, [MORNING]);
  const again = createMedsLog({ file: path.join(dir, "meds-log.json"), now: () => clock.t });
  assert.equal(again.takenAt(MORNING), "2026-11-11T07:12:00.000Z");
  assert.ok(!fs.existsSync(path.join(dir, "meds-log.json.tmp")));
});

test("old doses are let go after a while", () => {
  meds.set({ title: MORNING.title, start: MORNING.start, taken: true }, [MORNING]);
  clock.t += (KEEP_DAYS + 1) * 864e5;
  const later = { ...MORNING, start: new Date(clock.t).toISOString() };
  meds.set({ title: later.title, start: later.start, taken: true }, [later]);
  assert.equal(meds.takenAt(MORNING), null);
  assert.equal(meds.entries().length, 1);
});

test("a log that can't be written leaves nothing half-done", () => {
  const blocked = createMedsLog({ file: path.join(dir, "meds-log.json"), now: () => clock.t, readOnly: true });
  assert.deepEqual(blocked.set({ title: MORNING.title, start: MORNING.start, taken: true }, [MORNING]), { ok: true, takenAt: "2026-11-11T07:12:00.000Z", skipped: "test copy" });
  assert.ok(!fs.existsSync(path.join(dir, "meds-log.json")));
});
