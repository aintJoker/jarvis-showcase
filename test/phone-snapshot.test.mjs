// What the dashboard sends the phone: open tasks and the bin by id, never a secret one (public/core/phone-snapshot.js)
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../public/core/store.js";
import { phoneSnapshot, MAX_PHONE_TASKS } from "../public/core/phone-snapshot.js";

test("secret, finished and empty tasks stay on the PC; the rest go with their ids", () => {
  state.tasks = [
    { id: 1, name: "Ring the dentist", done: false },
    { id: 2, name: "Buy gift for Mum", done: false, secret: true },
    { id: 3, name: "Already done", done: true },
    { id: 4, name: "   ", done: false },
  ];
  state.taskBin = [];
  assert.deepEqual(phoneSnapshot().tasks, [{ id: "1", name: "Ring the dentist" }]);
});

test("the bin goes newest first, without secret tasks", () => {
  state.tasks = [];
  state.taskBin = [{ id: 5, name: "Old" }, { id: 6, name: "Secret", secret: true }, { id: 7, name: "New" }];
  assert.deepEqual(phoneSnapshot().bin, [{ id: "7", name: "New" }, { id: "5", name: "Old" }]);
});

test("never more tasks than the helper takes", () => {
  state.tasks = Array.from({ length: MAX_PHONE_TASKS + 5 }, (_, i) => ({ id: i, name: "Task " + i, done: false }));
  assert.equal(phoneSnapshot().tasks.length, MAX_PHONE_TASKS);
});

test("Your minute: a birthday to act on, the active task (never a secret one) and today's LEARN question", async () => {
  const { addPerson } = await import("../public/core/people.js");
  const { logUrge } = await import("../public/core/scroll-check.js");
  const soon = new Date(Date.now() + 3 * 864e5);
  state.people = [];
  addPerson("Mamma", `${soon.getDate()}.${soon.getMonth() + 1}`, 3);
  state.tasks = [{ id: 1, name: "Ring the dentist", done: false }, { id: 2, name: "Gift for Mamma", done: false, secret: true }, { id: 3, name: "Vacuum", done: false }];
  state.activeId = 2; // secret: the phone gets the first open one instead
  state.trainerNext = { q: "What does git stash do?", a: "Git stash: puts changes aside" };
  state.urges = null;
  logUrge(true); logUrge(false);
  const { minute, urges } = phoneSnapshot();
  assert.deepEqual(minute.map(m => [m.kind, m.id ?? "", m.text.slice(0, 22)]), [["bday", String(state.people[0].id), "Mamma's birthday is in"], ["task", "1", "Ring the dentist"], ["learn", "", "What does git stash do"]]);
  assert.equal(minute[0].gift, true);
  assert.deepEqual(urges, { count: 2, swapped: 1 });
  state.people = []; state.trainerNext = null; state.activeId = null;
});

test("Your minute's task is the one thing you picked, before the active task", () => {
  state.people = []; state.trainerNext = null;
  state.tasks = [{ id: 1, name: "Get a hold of my debt", done: false }, { id: 2, name: "Søke på Skole", done: false }];
  state.activeId = 1;
  state.oneThing = { id: 2, at: Date.now() };
  assert.deepEqual(phoneSnapshot().minute.map(m => [m.kind, m.id]), [["task", "2"]]);
  state.tasks[1].subs = [{ id: 1, name: "Lage CV", done: true }, { id: 2, name: "Jobbreferanse?", done: false }];
  assert.deepEqual(phoneSnapshot().minute[0].step, { name: "Jobbreferanse?", done: 1, of: 2 }, "the next open step goes along");
  state.oneThing = null; state.activeId = null;
});

test("on the day: the number for CALL and the push flag for friends and family; never before, never with the radar OFF", async () => {
  const { addPerson, setPhone } = await import("../public/core/people.js");
  const now = new Date(), soon = new Date(Date.now() + 3 * 864e5);
  state.people = []; state.tasks = []; state.peopleMode = "ask";
  const p = addPerson("Mamma", `${now.getDate()}.${now.getMonth() + 1}`, 3);
  setPhone(p.id, "+47 400 00 000");
  assert.throws(() => setPhone(p.id, "call me"), /isn't a phone number/);
  assert.deepEqual([phoneSnapshot().minute[0].tel, phoneSnapshot().minute[0].ping], ["+4740000000", true]);
  state.people = []; addPerson("Kari", `${now.getDate()}.${now.getMonth() + 1}`, 1);
  assert.equal(phoneSnapshot().minute[0].ping, false); // a colleague: no push
  state.people = []; setPhone(addPerson("Ola", `${soon.getDate()}.${soon.getMonth() + 1}`, 3).id, "40000000");
  assert.equal(phoneSnapshot().minute[0].tel, undefined); // not the day yet
  state.peopleMode = "off";
  assert.equal(phoneSnapshot().minute.length, 0);
  state.people = []; state.peopleMode = null;
});

test("today's shift label goes along", () => {
  state.tasks = [];
  state.shiftWeeks = [];
  const { shift } = phoneSnapshot(new Date(2026, 10, 11, 14, 0));
  assert.equal(shift.label, "Off day");
  assert.equal(shift.phase, "DAY OFF");
});

test("secret tasks go in their own list, for the phone's hidden shelf only", () => {
  state.tasks = [
    { id: 1, name: "Ring the dentist", done: false },
    { id: 2, name: "Buy gift for Mum", done: false, secret: true },
    { id: 3, name: "Secret but done", done: true, secret: true },
  ];
  state.taskBin = [];
  const snap = phoneSnapshot();
  assert.deepEqual(snap.tasks, [{ id: "1", name: "Ring the dentist" }]);
  assert.deepEqual(snap.secret, [{ id: "2", name: "Buy gift for Mum" }]);
});

test("the week plan gets each open task's next step, oldest first, never a secret task", () => {
  state.tasks = [
    { id: 300, name: "Newer", done: false },
    { id: 100, name: "Update CV", done: false, subs: [{ name: "Work history", done: true }, { name: "Write the summary", done: false }] },
    { id: 200, name: "Gift for Mum", done: false, secret: true },
    { id: 50, name: "Done one", done: true },
  ];
  assert.deepEqual(phoneSnapshot().planSteps, [{ task: "Update CV", step: "Write the summary" }, { task: "Newer", step: "" }]);
});
