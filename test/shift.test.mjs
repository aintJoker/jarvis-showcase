// Shift mode: which kind of day it is, where you are in it, and when "today" rolls over.
import test from "node:test";
import assert from "node:assert/strict";
import { dayView, logicalDay, mergeWeeks } from "../public/core/shift.js";

const WEEKS = [{ start: "2026-11-02", end: "2026-11-09" }]; // the real calendar: Mon 2 Nov to Mon 9 Nov, end exclusive
const at = text => new Date(text);
const view = text => dayView(at(text), WEEKS);

test("the label matches the daily mail: Wednesday morning is night 3", () => {
  assert.equal(view("2026-11-04T09:30:00").label, "Night 3/7");
  assert.equal(view("2026-11-04T09:30:00").kind, "night");
});

test("during a shift the label is the shift you're on", () => {
  assert.equal(view("2026-11-03T23:30:00").label, "Night 2/7");
  assert.equal(view("2026-11-04T02:00:00").label, "Night 2/7");
});

test("a night day goes up, work, home, wind down, asleep", () => {
  const phases = [["2026-11-03T22:30:00", "UP"], ["2026-11-03T23:00:00", "AT WORK"], ["2026-11-04T06:59:00", "AT WORK"], ["2026-11-04T07:00:00", "HOME"],
    ["2026-11-04T13:30:00", "WIND DOWN"], ["2026-11-04T14:00:00", "ASLEEP"], ["2026-11-04T21:59:00", "ASLEEP"], ["2026-11-04T22:00:00", "UP"]];
  for (const [when, phase] of phases) assert.equal(view(when).phase, phase, when);
});

test("the countdown runs to the next change", () => {
  const v = view("2026-11-04T09:30:00");
  assert.equal(v.countLabel, "Wind down in");
  assert.equal(v.leftMs, 4 * 3600 * 1000);
});

test("the ring fills from waking to sleep, across midnight", () => {
  assert.equal(view("2026-11-03T22:00:00").fraction, 0);
  assert.equal(view("2026-11-04T06:00:00").fraction, .5); // 8 of the 16 hours from 22:00 to 14:00
  assert.equal(view("2026-11-04T14:00:00").fraction, 1);
});

test("alerts stay quiet at work and asleep, not while you're home", () => {
  assert.equal(view("2026-11-04T02:00:00").quiet, true);
  assert.equal(view("2026-11-04T15:00:00").quiet, true);
  assert.equal(view("2026-11-04T09:00:00").quiet, false);
});

test("the first Monday has a nap before the first shift", () => {
  assert.equal(view("2026-11-02T10:00:00").label, "First Monday");
  assert.equal(view("2026-11-02T10:00:00").countLabel, "Nap in");
  assert.equal(view("2026-11-02T17:00:00").phase, "NAP");
  assert.equal(view("2026-11-02T22:30:00").label, "Night 1/7");
  assert.equal(view("2026-11-02T23:30:00").phase, "AT WORK");
});

test("the last shift ends on the last Monday", () => {
  assert.equal(view("2026-11-09T06:00:00").phase, "AT WORK");
  assert.equal(view("2026-11-09T06:00:00").label, "Night 7/7");
  assert.equal(view("2026-11-09T08:00:00").label, "Last Monday");
  assert.equal(view("2026-11-09T22:30:00").phase, "REST DAY", "no shift on the Monday evening");
});

test("an off day runs 07:00 to 23:00", () => {
  assert.equal(view("2026-11-11T12:00:00").label, "Off day");
  assert.equal(view("2026-11-11T12:00:00").phase, "DAY OFF");
  assert.equal(view("2026-11-11T06:00:00").phase, "ASLEEP");
  assert.equal(view("2026-11-11T23:30:00").phase, "ASLEEP");
  assert.equal(view("2026-11-11T23:30:00").leftMs, 7.5 * 3600 * 1000);
});

test("with no calendar data every day is an off day", () => {
  assert.equal(dayView(at("2026-11-04T12:00:00"), []).kind, "off");
  assert.equal(dayView(at("2026-11-04T12:00:00"), undefined).kind, "off");
});

test("today doesn't reset at midnight during a night week", () => {
  assert.equal(logicalDay(at("2026-11-03T21:59:00"), WEEKS), "2026-11-03");
  assert.equal(logicalDay(at("2026-11-03T22:00:00"), WEEKS), "2026-11-04");
  assert.equal(logicalDay(at("2026-11-04T00:30:00"), WEEKS), "2026-11-04");
  assert.equal(logicalDay(at("2026-11-04T13:00:00"), WEEKS), "2026-11-04");
});

test("a late night on an off day still counts as that day", () => {
  assert.equal(logicalDay(at("2026-11-11T23:50:00"), WEEKS), "2026-11-11");
  assert.equal(logicalDay(at("2026-11-12T01:00:00"), WEEKS), "2026-11-11");
  assert.equal(logicalDay(at("2026-11-12T04:00:00"), WEEKS), "2026-11-12");
});

test("the flip days roll over in the right place", () => {
  assert.equal(logicalDay(at("2026-11-02T21:00:00"), WEEKS), "2026-11-02");
  assert.equal(logicalDay(at("2026-11-02T22:00:00"), WEEKS), "2026-11-03");
  assert.equal(logicalDay(at("2026-11-09T01:00:00"), WEEKS), "2026-11-09", "still on the last shift");
  assert.equal(logicalDay(at("2026-11-10T01:00:00"), WEEKS), "2026-11-09", "a late last Monday");
});

test("work weeks are picked out of the calendar and remembered", () => {
  const events = [
    { title: "Work week", allDay: true, start: "2026-11-15T23:00:00.000Z", end: "2026-11-22T23:00:00.000Z" },
    { title: "House cleaning", allDay: false, start: "2026-11-16T12:00:00.000Z", end: "2026-11-16T14:00:00.000Z" },
    { title: "Homework week", allDay: true, start: "2026-11-16T00:00:00.000Z", end: "2026-11-17T00:00:00.000Z" },
  ];
  const merged = mergeWeeks(WEEKS, events, at("2026-11-16T12:00:00"));
  assert.deepEqual(merged, [{ start: "2026-11-02", end: "2026-11-09" }, { start: "2026-11-16", end: "2026-11-23" }]);
  assert.equal(mergeWeeks(merged, events, at("2026-11-16T12:00:00")), merged, "the same list back when nothing changed, so nothing saves");
});

test("work weeks long past are forgotten", () => {
  assert.deepEqual(mergeWeeks(WEEKS, [], at("2026-12-20T12:00:00")), []);
});
