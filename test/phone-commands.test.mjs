// The phone's task commands in the page (public/core/task-commands.js): by exact id, secret tasks out of reach,
// and the recently-deleted bin. No DOM, no helper.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const posts = [];
globalThis.fetch = async (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({}) }; };

const { state, newDayCheck } = await import("../public/core/store.js");
const { receiveCommand, getWaiting, resetCommandsForTest, undo, getLog } = await import("../public/core/commands.js");
const { registerTaskCommands } = await import("../public/core/task-commands.js");
const { checkCommand, commandInfo, phoneCommands } = await import("../public/core/command-list.js");
registerTaskCommands();

let n = 0;
const send = (name, args, source = "PHONE") => receiveCommand({ id: "p" + ++n, name, args, source });
const result = () => posts.filter(p => p.url === `/api/commands/p${n}/result`).map(p => p.body).at(-1);
beforeEach(() => {
  posts.length = 0;
  resetCommandsForTest();
  state.tasks = [
    { id: 11, name: "Gym", pomos: 0, done: false, subs: [] },
    { id: 12, name: "Gym", pomos: 0, done: false, subs: [] },
    { id: 13, name: "Buy gift for Mum", pomos: 0, done: false, subs: [], secret: true },
  ];
  state.doneToday = [];
  state.taskBin = [];
  state.activeId = null;
});

test("the phone's commands are on the list with the right tiers", () => {
  assert.deepEqual(phoneCommands().map(c => c.name).filter(n => n.startsWith("task.")).sort(), ["task.add", "task.bin", "task.nag", "task.restore", "task.step", "task.tick", "task.unadd", "task.unnag", "task.untick"]);
  assert.equal(commandInfo("task.bin").tier, "ask", "binning still asks for everyone else");
  assert.equal(commandInfo("task.bin").phone, true);
  assert.equal(commandInfo("task.tick").tier, "safe");
  assert.equal(checkCommand("task.tick", { id: "12" }).ok, true);
  assert.equal(checkCommand("task.tick", { id: "12; drop" }).ok, false, "an id is digits only");
  assert.equal(checkCommand("task.tick", { id: "1".repeat(17) }).ok, false);
});

test("a tick hits exactly the task tapped, even with two of the same name", async () => {
  await send("task.tick", { id: "12" });
  assert.equal(result().status, "done");
  assert.deepEqual(state.tasks.map(t => !!t.done), [false, true, false]);
  assert.deepEqual(state.doneToday.map(t => t.id), [12]);
});

test("the phone's secret shelf can tick a secret task, and untick it, but never delete it", async () => {
  await send("task.tick", { id: "13" });
  assert.equal(result().status, "done");
  assert.equal(state.tasks.find(t => t.id === 13).done, true);
  assert.ok(state.doneToday.some(d => d.id === 13 && d.secret), "it stays secret in today's log");
  state.tasks = state.tasks.filter(t => t.id !== 13); // CLEAR_MS has passed
  await send("task.untick", { id: "13" });
  assert.equal(result().status, "done");
  assert.ok(state.tasks.some(t => t.id === 13 && t.secret && !t.done), "it comes back secret");
  await send("task.bin", { id: "13" });
  assert.equal(result().status, "failed");
  assert.equal(state.taskBin.length, 0);
});

test("untick brings a task back, also after it left the list", async () => {
  await send("task.tick", { id: "11" });
  state.tasks = state.tasks.filter(t => t.id !== 11); // CLEAR_MS has passed
  await send("task.untick", { id: "11" });
  assert.equal(result().status, "done");
  assert.ok(state.tasks.some(t => t.id === 11 && !t.done));
  assert.deepEqual(state.doneToday, []);
});

test("from the phone, bin runs at once; from anything else it waits for a click", async () => {
  await send("task.bin", { id: "11" });
  assert.equal(result().status, "done");
  assert.deepEqual(state.tasks.map(t => t.id), [12, 13]);
  assert.deepEqual(state.taskBin.map(t => t.id), [11]);
  await send("task.bin", { id: "12" }, "CODE");
  assert.equal(result().status, "waiting");
  assert.equal(getWaiting().length, 1);
  assert.ok(state.tasks.some(t => t.id === 12));
});

test("restore puts a binned task back, and a bad id changes nothing", async () => {
  await send("task.bin", { id: "12" });
  await send("task.restore", { id: "12" });
  assert.equal(result().status, "done");
  assert.ok(state.tasks.some(t => t.id === 12));
  assert.deepEqual(state.taskBin, []);
  await send("task.restore", { id: "999" });
  assert.equal(result().status, "failed");
});

test("UNDO of a bin puts the task back too", async () => {
  await send("task.bin", { id: "11" });
  await undo(getLog()[0]);
  assert.ok(state.tasks.some(t => t.id === 11));
  assert.deepEqual(state.taskBin, []);
});

test("the bin empties when the day changes", async () => {
  await send("task.bin", { id: "11" });
  state.day = "2000-01-01";
  newDayCheck();
  assert.deepEqual(state.taskBin, []);
});

test("an added task's id comes back with the answer, so the phone can undo it", async () => {
  await send("task.add", { name: "Kjøp melk" });
  const added = state.tasks.find(t => t.name === "Kjøp melk");
  assert.equal(result().ref, String(added.id));
});

test("the bin keeps at most MAX_BIN tasks, oldest out first", async () => {
  const { MAX_BIN } = await import("../public/core/task-commands.js");
  state.taskBin = Array.from({ length: MAX_BIN }, (_, i) => ({ id: 1000 + i, name: "old " + i }));
  await send("task.bin", { id: "11" });
  assert.equal(state.taskBin.length, MAX_BIN);
  assert.equal(state.taskBin.at(-1).id, 11);
  assert.equal(state.taskBin[0].id, 1001);
});

test("a wrong guess from the bar is taken back without a trace, but only while it's fresh", async () => {
  const fresh = Date.now();
  state.tasks = [...state.tasks, { id: fresh, name: "pizza", pomos: 0, done: false, subs: [] }];
  await send("task.unadd", { id: String(fresh) });
  assert.equal(result().status, "done");
  assert.ok(!state.tasks.some(t => t.id === fresh));
  assert.deepEqual(state.taskBin, [], "not left in the bin");
  await send("task.unadd", { id: "11" }); // an old task (id 11 is from 1970)
  assert.equal(result().status, "failed");
  assert.ok(state.tasks.some(t => t.id === 11));
});

// 🔔 from the phone (core/nags.js) and the check-ins' one thing (core/anchors.js)
const { registerNagCommands } = await import("../public/core/nags.js");
const { registerAnchorCommands, checkinWindows } = await import("../public/core/anchors.js");
registerNagCommands();
registerAnchorCommands();

test("the phone starts and stops a nag on the exact task, never on a secret one", async () => {
  await send("task.nag", { id: "12" });
  assert.equal(result().status, "done");
  assert.ok(state.tasks[1].nag?.since > 0 && !state.tasks[0].nag);
  await send("task.unnag", { id: "12" });
  assert.equal(state.tasks[1].nag, undefined);
  await send("task.nag", { id: "13" });
  assert.equal(result().status, "failed");
  assert.equal(state.tasks[2].nag, undefined);
});

test("the evening check-in picks tomorrow's one thing and is counted for the day", async () => {
  await send("day.one", { id: "11" });
  assert.equal(state.oneThing.id, 11);
  await send("day.checkin", { choice: "evening" });
  assert.equal(state.checkins.evening, true);
  await send("day.one", { id: "13" });
  assert.equal(result().status, "failed", "a secret task can't be the one thing: the Core line shows it");
});

test("DONE on the next step ticks the first open step of exactly that task, and UNDO opens it again", async () => {
  state.tasks[1].subs = [{ id: 1, name: "Lage CV", done: true }, { id: 2, name: "Jobbreferanse?", done: false }, { id: 3, name: "Realkompetanse", done: false }];
  await send("task.step", { id: "12" });
  assert.equal(result().status, "done");
  assert.deepEqual(state.tasks[1].subs.map(s => s.done), [true, true, false]);
  assert.match(result().note, /Jobbreferanse/);
  assert.equal(state.tasks[1].done, false, "the task itself stays open");
  await undo(getLog()[0]);
  assert.deepEqual(state.tasks[1].subs.map(s => s.done), [true, false, false]);
  await send("task.step", { id: "11" });
  assert.equal(result().status, "failed", "no steps to tick");
});

test("a check-in counts the day for the streak; a missed day starts it over", async () => {
  const { jarvisStreak } = await import("../public/core/anchors.js");
  state.jarvisDays = ["2026-12-14", "2026-12-15", "2026-12-16"];
  assert.equal(jarvisStreak("2026-12-17"), 3, "today not checked in yet: the streak still stands");
  assert.equal(jarvisStreak("2026-12-16"), 3);
  assert.equal(jarvisStreak("2026-12-19"), 0, "two days missed");
  await send("day.checkin", { choice: "morning" });
  assert.equal(state.jarvisDays.at(-1), checkinWindows().day);
  await send("day.checkin", { choice: "evening" });
  assert.equal(state.jarvisDays.filter(d => d === checkinWindows().day).length, 1, "once a day");
  state.jarvisDays = undefined;
});

test("check-in windows: off day after waking and before bed; a night day after the shift", () => {
  const off = checkinWindows(new Date("2026-12-14T12:00:00"), []);
  assert.equal(new Date(off.amFrom).toTimeString().slice(0, 5), "07:15");
  assert.equal(new Date(off.pmFrom).toTimeString().slice(0, 5), "21:00");
  const night = checkinWindows(new Date("2026-12-16T09:00:00"), [{ start: "2026-12-14", end: "2026-12-21" }]);
  assert.equal(new Date(night.amFrom).toTimeString().slice(0, 5), "07:15");
  assert.equal(new Date(night.pmTo).toTimeString().slice(0, 5), "13:30");
});
