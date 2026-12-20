// Jarvis memory, the page's side (public/core/memory-sync.js): what a sync sends, and what stays out when a
// source is switched off. No helper and no network: only the snapshot that would be posted.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { state } from "../public/core/store.js";
import { CLIPS_KEY } from "../public/core/clips-store.js";
import { snapshot, setMemoryOn, memoryOn, wrapUpEntry, textId } from "../public/core/memory-sync.js";
import { MEMORY_KINDS } from "../public/core/memory-kinds.js";

const DAY = "2026-11-06";
beforeEach(() => {
  state.day = DAY;
  state.doneToday = [{ id: 1, name: "Ring the dentist" }, { id: 2, name: "Bytt dekk på bilen" }];
  state.notes = "  Mail: keep it at 06:30  ";
  state.brief = { day: DAY, lines: ["Morning, Meatbag.", "Grey and 4 degrees."] };
  state.memory = undefined;
  localStorage.setItem(CLIPS_KEY, JSON.stringify({ items: [
    { t: "adb connect 192.168.0.100:5555", at: Date.parse("2026-10-27T10:00:00"), pinned: true },
    { t: "a password-ish thing nobody pinned", at: Date.now(), pinned: false },
  ] }));
});

const byKind = (snap, kind) => snap.entries.filter(e => e.kind === kind);

test("by default: today's finished tasks, the notes and the brief; pins and questions stay out", () => {
  const snap = snapshot();
  assert.deepEqual(byKind(snap, "task").map(e => [e.ref, e.title]), [["task:1", "Ring the dentist"], ["task:2", "Bytt dekk på bilen"]]);
  assert.deepEqual(byKind(snap, "note"), [{ kind: "note", ref: `note:${DAY}`, day: DAY, title: "Notes", body: "Mail: keep it at 06:30" }]);
  assert.equal(byKind(snap, "brief")[0].body, "Morning, Meatbag. Grey and 4 degrees.");
  assert.equal(byKind(snap, "pin").length, 0);
  assert.deepEqual(snap.replace, [{ kind: "task", day: DAY }, { kind: "note", day: DAY }], "no pin scope: switched off can't wipe old pins");
  assert.deepEqual(snap.helperKinds, { learning: true, decision: true });
});

test("an emptied pad still sends its day's scope, so yesterday's copy isn't kept as today's", () => {
  state.notes = "   ";
  const snap = snapshot();
  assert.equal(byKind(snap, "note").length, 0);
  assert.ok(snap.replace.some(r => r.kind === "note" && r.day === DAY));
});

test("pins come in only when switched on, and only the pinned ones", () => {
  setMemoryOn("pin", true);
  const pins = byKind(snapshot(), "pin");
  assert.equal(pins.length, 1);
  assert.equal(pins[0].body, "adb connect 192.168.0.100:5555");
  assert.equal(pins[0].day, "2026-10-27", "the day it was copied");
  assert.equal(pins[0].ref, `pin:${textId("adb connect 192.168.0.100:5555")}`);
  assert.ok(snapshot().replace.some(r => r.kind === "pin" && r.day === undefined), "unpinning removes it");
});

test("a source switched off sends nothing and replaces nothing", () => {
  for (const kind of ["task", "note", "brief"]) setMemoryOn(kind, false);
  setMemoryOn("learning", false);
  const snap = snapshot();
  assert.deepEqual(snap.entries, []);
  assert.deepEqual(snap.replace, []);
  assert.equal(snap.helperKinds.learning, false);
  assert.equal(memoryOn().decision, true, "the others keep their setting");
});

test("every source has a label and a default, and the switches are saved in state", () => {
  assert.ok(MEMORY_KINDS.every(k => k.kind && k.label && k.keeps && k.tag && k.color && typeof k.on === "boolean" && ["page", "helper"].includes(k.from)));
  setMemoryOn("question", true);
  assert.equal(state.memory.on.question, true);
});

test("the wrap-up is one entry per day, with what was done and what's still open", () => {
  const e = wrapUpEntry({ sessions: 3, minutes: 100, done: ["A", "B"], open: [] });
  assert.equal(e.ref, `wrapup:${DAY}`);
  assert.equal(e.body, "3 focus sessions (100 min). Done: A; B. Still open: nothing.");
});

test("textId is stable and tells texts apart", () => {
  assert.equal(textId("abc"), textId("abc"));
  assert.notEqual(textId("abc"), textId("abd"));
  assert.match(textId("æøå"), /^[0-9a-f]{8}$/);
});
