// The birthday morning push (birthday-ping.js): once a day, 08:00-14:00, awake, only for a flagged birthday, fixed words.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { createBirthdayPing, shouldPing, MESSAGE } = createRequire(import.meta.url)("../birthday-ping.js");

const at = h => new Date(2026, 11, 3, h, 30);
const snap = (now, extra = {}) => ({ at: now.toISOString(), shift: { phase: "AWAKE" }, minute: [{ kind: "bday", ping: true, text: "It's Mamma's birthday today." }], ...extra });

test("only in the morning, awake, with a fresh snapshot that flags a birthday", () => {
  assert.equal(shouldPing({ now: at(9), snapshot: snap(at(9)) }), true);
  assert.equal(shouldPing({ now: at(7), snapshot: snap(at(7)) }), false);
  assert.equal(shouldPing({ now: at(15), snapshot: snap(at(15)) }), false); // afternoon: too late for a morning push
  assert.equal(shouldPing({ now: at(9), snapshot: snap(at(9), { shift: { phase: "ASLEEP" } }) }), false);
  assert.equal(shouldPing({ now: at(9), snapshot: snap(at(7)) }), false); // stale
  assert.equal(shouldPing({ now: at(9), snapshot: snap(at(9), { minute: [{ kind: "bday", ping: false }] }) }), false);
  assert.equal(shouldPing({ now: at(9), snapshot: null }), false);
});

test("pushes once a day, even across a restart, and never the name", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bday-")), "birthday-ping.json"), sent = [];
  const push = async m => { sent.push(m); return 1; };
  assert.equal(await createBirthdayPing({ file }).tick({ now: at(9), snapshot: snap(at(9)), push }), true);
  assert.equal(await createBirthdayPing({ file }).tick({ now: at(10), snapshot: snap(at(10)), push }), false);
  assert.deepEqual(sent, [MESSAGE]);
  assert.doesNotMatch(JSON.stringify(sent), /Mamma/);
});
