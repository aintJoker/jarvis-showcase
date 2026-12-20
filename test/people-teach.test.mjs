// The People radar (public/core/people.js), the phone words for it (core/sorter.js) and Teach Jarvis's habit finder
// (core/habits.js), from drafts/jarvis-next-draft.html. No DOM, no helper.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const { state } = await import("../public/core/store.js");
const { parseDate, nextBirthday, upcoming, addPerson, addIdea, giftTask, ideaFrom, addPersonFrom } = await import("../public/core/people.js");
const fs = await import("node:fs");
const { sortInput } = await import("../public/core/sorter.js");
const { findHabits } = await import("../public/core/habits.js");

const DAY = 864e5;
beforeEach(() => { state.people = []; state.tasks = []; state.doneToday = []; state.activeId = null; });

test("dates are day.month, real ones only", () => {
  assert.deepEqual(parseDate("14.01"), { day: 14, month: 1 });
  assert.deepEqual(parseDate("3/7"), { day: 3, month: 7 });
  assert.deepEqual(parseDate("29.02"), { day: 29, month: 2 });
  for (const bad of ["31.04", "00.01", "12.13", "14-01", "jan 14"]) assert.equal(parseDate(bad), null, bad);
});

test("the next birthday counts today, wraps to next year, and puts 29.02 on 28.02", () => {
  const now = new Date(2026, 11, 3, 15, 0);
  assert.deepEqual(nextBirthday({ day: 3, month: 12 }, now), { days: 0, year: 2026 });
  assert.deepEqual(nextBirthday({ day: 22, month: 12 }, now), { days: 19, year: 2026 });
  assert.deepEqual(nextBirthday({ day: 2, month: 12 }, now), { days: 364, year: 2027 });
  assert.equal(nextBirthday({ day: 29, month: 2 }, now).days, 87); // 28.02.2027
});

test("closer people are warned about earlier", () => {
  const now = new Date(2026, 11, 3);
  addPerson("Kari", "06.12", 1);   // 3 days, colleague: warned 2 days ahead
  addPerson("Mamma", "22.12", 3);  // 19 days, family: warned 21 days ahead
  addPerson("Ola", "08.12", 2);    // 5 days, friend: warned 7 days ahead
  assert.deepEqual(upcoming(now).map(p => [p.name, p.due]), [["Kari", false], ["Ola", true], ["Mamma", true]]);
});

test("names are unique, dates must be real, ideas find a person by the start of the name", () => {
  addPerson("Mamma", "22.12", 3);
  assert.throws(() => addPerson("mamma", "01.01"), /already/);
  assert.throws(() => addPerson("Ola", "31.02"), /isn't a date/);
  addIdea("mam", "blåbær jam");
  assert.deepEqual(state.people[0].ideas, ["blåbær jam"]);
  assert.throws(() => addIdea("Petter", "socks"), /don't know/);
});

test("an idea for someone not on the list becomes a task; a name that fits two is refused", () => {
  addPersonFrom("Alice Berg 02.05");
  addPerson("Alan", "03.06");
  assert.equal(ideaFrom("board redesign").task.name, "Idea board redesign");
  assert.equal(ideaFrom("alice a book").person.name, "Alice Berg");
  assert.throws(() => ideaFrom("al socks"), /fits Alice Berg and Alan/);
});

test("every phone bar action is one the phone door accepts", () => {
  const phone = fs.readFileSync(new URL("../public/phone/phone.js", import.meta.url), "utf8");
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const doors = server.slice(server.indexOf("const PHONE_ACTIONS"), server.indexOf("async function phoneAct"));
  const places = phone.slice(phone.indexOf("const PLACES"), phone.indexOf("async function put"));
  for (const [, action] of places.matchAll(/action: "([\w.]+)"/g)) assert.ok(doors.includes(`"${action}"`) || doors.includes(`${action}:`), action);
});

test("GIFT TASK adds one secret task per birthday", () => {
  const now = new Date(2026, 11, 3);
  const p = addPerson("Mamma", "22.12", 3);
  giftTask(p.id, now);
  giftTask(p.id, now);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].secret, true);
  assert.match(state.tasks[0].name, /Gift for Mamma/);
  assert.equal(upcoming(now)[0].gifted, true);
});

test("the phone bar knows birthdays and gift ideas", () => {
  assert.deepEqual(sortInput("bday Ola 14.01"), { kind: "bday", text: "Ola 14.01", why: "birthday" });
  assert.deepEqual(sortInput("bursdag Kari Anne 6.12"), { kind: "bday", text: "Kari Anne 6.12", why: "birthday" });
  assert.deepEqual(sortInput("idea mamma blåbær jam"), { kind: "idea", text: "mamma blåbær jam", why: "gift idea" });
  assert.equal(sortInput("bday party").kind, "task"); // no date: just a task
});

test("a task added on the same weekday in 3 of the last 4 weeks is a habit", () => {
  const now = new Date(2026, 11, 3, 20).getTime(); // a Thursday
  const tuesday = now - 2 * DAY;
  const log = [3, 1, 0].map(w => ({ kind: "task", name: w ? "Vacuum" : "vacuum ", at: tuesday - w * 7 * DAY })); // oldest first, like the log
  assert.deepEqual(findHabits(log, now), [{ id: "task:vacuum:2", kind: "task", name: "vacuum ", weekday: 2 }]);
  assert.deepEqual(findHabits(log.slice(1), now), []);
});

test("a shopping item bought steadily is a habit, an odd one isn't", () => {
  const now = Date.now();
  const melk = [16, 12, 8, 4].map(d => ({ kind: "shop", name: "Melk", at: now - d * DAY }));
  assert.deepEqual(findHabits(melk, now), [{ id: "shop:melk", kind: "shop", name: "Melk", every: 4 }]);
  const once = [50, 49, 48, 47].map(d => ({ kind: "shop", name: "Brus", at: now - d * DAY })); // a party, a day apart
  assert.deepEqual(findHabits(once, now), []);
});
