// The page's side of the command layer: the dispatcher, the task and timer commands. No DOM, no helper.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const posts = [];
globalThis.fetch = async (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({}) }; };

const { state } = await import("../public/core/store.js");
const commands = await import("../public/core/commands.js");
const { registerTaskCommands, findTask, MAX_COMMAND_TASKS } = await import("../public/core/task-commands.js");
const { registerMusicCommands } = await import("../public/core/music-commands.js");
const { registerTimerCommands } = await import("../public/widgets/timer-commands.js");

const { receiveCommand, addRefused, approve, cancel, undo, getWaiting, getLog, expireWaiting, registerCommand, resetCommandsForTest, noteReplaced, MAX_WAITING, WAITING_MS, ARM_MS, LOG_KEY, MAX_LOG } = commands;

registerTaskCommands();
registerMusicCommands();

let nextId = 0;
const send = (name, args, extra = {}) => receiveCommand({ id: "c" + ++nextId, name, args, source: "CODE", ...extra });
const resultsFor = id => posts.filter(p => p.url === `/api/commands/${id}/result`).map(p => p.body);
const lastId = () => "c" + nextId;
const setTasks = (...names) => {
  state.tasks = names.map((name, i) => ({ id: i + 1, name, pomos: 0, done: false, subs: [] }));
  state.activeId = null;
};
const names = () => state.tasks.map(t => t.name);
const clickOk = id => approve(id, Date.now() + ARM_MS + 1);

beforeEach(() => {
  posts.length = 0;
  resetCommandsForTest();
  setTasks();
});

// ---- finding a task ----
test("a task is matched exactly first, then by one unique part of its name", () => {
  const tasks = [{ id: 1, name: "Read" }, { id: 2, name: "Read the README" }, { id: 3, name: "Ring legen" }];
  assert.equal(findTask("read", tasks).id, 1);
  assert.equal(findTask("LEGEN", tasks).id, 3);
  assert.equal(findTask("readme", tasks).id, 2);
});
test("no match or several matches is a clear failure, never a guess", () => {
  const tasks = [{ id: 1, name: "Call Anna" }, { id: 2, name: "Call Bo" }];
  assert.throws(() => findTask("call", tasks), /several/i);
  assert.throws(() => findTask("nothing", tasks), /no .*task/i);
});

// ---- safe commands ----
test("task.add runs at once, reports done and shows in the log with UNDO", async () => {
  await send("task.add", { name: "Write the tests" });
  assert.deepEqual(names(), ["Write the tests"]);
  assert.equal(state.activeId, state.tasks[0].id);
  assert.equal(resultsFor(lastId()).at(-1).status, "done");
  assert.equal(getLog()[0].source, "CODE");
  assert.equal(typeof getLog()[0].undo, "function");
});

test("two tasks added in the same moment get different ids", async () => {
  await Promise.all([send("task.add", { name: "One" }), send("task.add", { name: "Two" }), send("task.add", { name: "Three" })]);
  assert.equal(new Set(state.tasks.map(t => t.id)).size, 3);
});

test("UNDO takes the added task away, once", async () => {
  setTasks("Keep me");
  await send("task.add", { name: "Added" });
  const entry = getLog()[0];
  await undo(entry);
  assert.deepEqual(names(), ["Keep me"]);
  assert.equal(getLog()[0].undo, undefined);
  await undo(entry);
  assert.deepEqual(names(), ["Keep me"]);
});

test("undoing the active task's add clears the active task", async () => {
  await send("task.add", { name: "Only" });
  await undo(getLog()[0]);
  assert.equal(state.activeId, null);
});

test("task.sub adds steps in order under the matching task, with unique ids", async () => {
  setTasks("Get the business working", "Other");
  await Promise.all([send("task.sub", { text: "business > Register ENK" }), send("task.sub", { text: "business > List 40 businesses" })]);
  const subs = state.tasks[0].subs;
  assert.deepEqual(subs.map(s => s.name), ["Register ENK", "List 40 businesses"]);
  assert.notEqual(subs[0].id, subs[1].id);
  assert.deepEqual(state.tasks[1].subs, []);
});

test("UNDO of task.sub removes only that step", async () => {
  setTasks("Plan");
  await send("task.sub", { text: "Plan > One" });
  await send("task.sub", { text: "Plan > Two" });
  getLog()[1].undo();
  assert.deepEqual(state.tasks[0].subs.map(s => s.name), ["Two"]);
});

test("task.sub without a separator, or with no match, fails and changes nothing", async () => {
  setTasks("Plan");
  for (const text of ["Plan step", " > step", "Plan > ", "Nothing > step"]) {
    await send("task.sub", { text });
    assert.equal(resultsFor(lastId()).at(-1).status, "failed", text);
  }
  assert.deepEqual(state.tasks[0].subs, []);
});

test("task.done ticks the open match, and UNDO unticks it", async () => {
  setTasks("Finish README", "Other");
  await send("task.done", { name: "readme" });
  assert.equal(state.tasks[0].done, true);
  assert.equal(state.tasks[1].done, false);
  await undo(getLog()[0]);
  assert.equal(state.tasks[0].done, false);
});

test("UNDO of task.done still works after the ticked task has left the list", async () => {
  setTasks("Finish README", "Other");
  await send("task.done", { name: "readme" });
  state.tasks = state.tasks.filter(t => !t.done); // what the clearing does when the delay is up
  await undo(getLog()[0]);
  assert.deepEqual(state.tasks.map(t => [t.name, t.done]), [["Other", false], ["Finish README", false]]);
  assert.equal(state.doneToday.some(x => x.name === "Finish README"), false);
});

test("task.done ignores tasks already done when matching", async () => {
  setTasks("Call Anna", "Call Bo");
  state.tasks[0].done = true;
  await send("task.done", { name: "call" });
  assert.equal(state.tasks[1].done, true);
});

test("an ambiguous task fails and changes nothing", async () => {
  setTasks("Call Anna", "Call Bo");
  await send("task.done", { name: "call" });
  assert.equal(state.tasks.some(t => t.done), false);
  assert.equal(resultsFor(lastId()).at(-1).status, "failed");
  assert.equal(getLog()[0].no, true);
});

// ---- ask commands ----
test("task.remove waits for a click and does nothing until then", async () => {
  setTasks("Delete me");
  await send("task.remove", { name: "delete me" });
  assert.deepEqual(names(), ["Delete me"]);
  assert.equal(resultsFor(lastId()).at(-1).status, "waiting");
  assert.equal(getWaiting().length, 1);
  assert.match(getWaiting()[0].text, /Delete me/);
  assert.equal(getWaiting()[0].source, "CODE");
});

test("a tier in the message can't skip the click", async () => {
  setTasks("Delete me");
  await send("task.remove", { name: "Delete me" }, { tier: "safe" });
  assert.deepEqual(names(), ["Delete me"]);
  assert.equal(getWaiting().length, 1);
});

test("OK removes exactly the task the card showed, even if the list changed meanwhile", async () => {
  setTasks("Call Anna");
  await send("task.remove", { name: "call" });
  const [card] = getWaiting();
  state.tasks = [{ id: 99, name: "Call Bo", pomos: 0, done: false, subs: [] }, ...state.tasks]; // a new match appeared
  await clickOk(card.id);
  assert.deepEqual(names(), ["Call Bo"]);
});

test("if the shown task has gone, OK fails instead of deleting something else", async () => {
  setTasks("Call Anna");
  await send("task.remove", { name: "call" });
  const [card] = getWaiting();
  state.tasks = [{ id: 99, name: "Call Bo", pomos: 0, done: false, subs: [] }];
  await clickOk(card.id);
  assert.deepEqual(names(), ["Call Bo"]);
  assert.equal(resultsFor(card.id).at(-1).status, "failed");
});

test("a double click on OK only runs once", async () => {
  setTasks("Delete me", "Keep me");
  let runs = 0;
  registerCommand("task.remove", () => ({ text: "Delete", run: async () => { runs++; return { note: "Gone" }; } }));
  await send("task.remove", { name: "Delete me" });
  const [card] = getWaiting();
  await Promise.all([clickOk(card.id), clickOk(card.id)]);
  assert.equal(runs, 1);
  assert.equal(getWaiting().length, 0);
  registerTaskCommands();
});

test("Cancel changes nothing and reports cancelled", async () => {
  setTasks("Keep me");
  await send("task.remove", { name: "Keep me" });
  const [card] = getWaiting();
  await cancel(card.id);
  assert.deepEqual(names(), ["Keep me"]);
  assert.equal(getWaiting().length, 0);
  assert.equal(resultsFor(card.id).at(-1).status, "cancelled");
});

test("UNDO after a remove puts the task back in its place", async () => {
  setTasks("One", "Two", "Three");
  state.activeId = 2;
  await send("task.remove", { name: "Two" });
  await clickOk(getWaiting()[0].id);
  assert.deepEqual(names(), ["One", "Three"]);
  assert.equal(state.activeId, null);
  await undo(getLog()[0]);
  assert.deepEqual(names(), ["One", "Two", "Three"]);
  assert.equal(state.activeId, 2);
});

test("at most 5 asks wait, the rest are refused", async () => {
  setTasks("Delete me");
  for (let i = 0; i < MAX_WAITING; i++) await send("task.remove", { name: "Delete me" });
  assert.equal(getWaiting().length, MAX_WAITING);
  await send("task.remove", { name: "Delete me" });
  assert.equal(getWaiting().length, MAX_WAITING);
  assert.equal(resultsFor(lastId()).at(-1).status, "refused");
});

test("an unanswered ask expires after 10 minutes and can't be approved", async () => {
  setTasks("Keep me");
  await send("task.remove", { name: "Keep me" });
  const [card] = getWaiting();
  expireWaiting(Date.now() + WAITING_MS + 1);
  assert.equal(getWaiting().length, 0);
  await clickOk(card.id);
  assert.deepEqual(names(), ["Keep me"]);
});

test("approving an id nobody asked about does nothing", async () => {
  setTasks("Keep me");
  await clickOk("no-such-id");
  await cancel("no-such-id");
  assert.deepEqual(names(), ["Keep me"]);
});

test("OK does nothing for the first moment, so a click meant for something else can't confirm it", async () => {
  setTasks("Keep me");
  await send("task.remove", { name: "Keep me" });
  const [card] = getWaiting();
  await approve(card.id);
  assert.deepEqual(names(), ["Keep me"]);
  assert.equal(getWaiting().length, 1);
  assert.ok(card.readyAt > Date.now());
  await clickOk(card.id);
  assert.deepEqual(names(), []);
});

// ---- the page's own checks ----
test("the page refuses what isn't on its own list, whatever the helper sent", async () => {
  for (const name of ["open.file", "__proto__", "constructor"]) {
    await send(name, {});
    assert.equal(resultsFor(lastId()).at(-1).status, "refused", name);
  }
  await send("task.add", { name: "x", extra: 1 });
  assert.equal(resultsFor(lastId()).at(-1).status, "refused");
  assert.deepEqual(names(), []);
});

test("text is cleaned again in the page", async () => {
  await send("task.add", { name: "a\u202Eb\nc" });
  assert.deepEqual(names(), ["ab c"]);
});

test("HTML in a task name stays plain text in the data", async () => {
  await send("task.add", { name: "<img src=x onerror=alert(1)>" });
  assert.deepEqual(names(), ["<img src=x onerror=alert(1)>"]);
  assert.match(getLog()[0].text, /<img src=x/); // shown with textContent by the log card
});

test("a command with no handler fails cleanly", async () => {
  // timer.start has no handler until the timer card has mounted
  await send("timer.start", {});
  assert.equal(resultsFor(lastId()).at(-1).status, "failed");
});

test("a handler that crashes reports failed without its internals", async () => {
  registerCommand("music.next", () => ({ text: "x", run() { throw new TypeError("secret internals at C:/Users"); } }));
  await send("music.next");
  const result = resultsFor(lastId()).at(-1);
  assert.equal(result.status, "failed");
  assert.ok(!result.note.includes("internals"));
  registerMusicCommands();
});

test("command-added tasks stop at a limit, so a runaway program can't bury the list", async () => {
  state.tasks = Array.from({ length: MAX_COMMAND_TASKS }, (_, i) => ({ id: i + 1, name: "t" + i, pomos: 0, done: false, subs: [] }));
  await send("task.add", { name: "One too many" });
  assert.equal(state.tasks.length, MAX_COMMAND_TASKS);
  assert.equal(resultsFor(lastId()).at(-1).status, "failed");
});

test("losing the stream to something else is said out loud", () => {
  noteReplaced();
  assert.equal(getLog()[0].no, true);
  assert.match(getLog()[0].text, /took over/i);
});

// ---- the log ----
test("the log is capped, saved under its own key, and UNDO isn't saved", async () => {
  for (let i = 0; i < MAX_LOG + 5; i++) addRefused({ name: "n" + i, source: "CODE" });
  assert.equal(getLog().length, MAX_LOG);
  assert.match(getLog()[0].text, new RegExp(`n${MAX_LOG + 4}`));
  await send("task.add", { name: "Saved" });
  const saved = JSON.parse(localStorage.getItem(LOG_KEY));
  assert.equal(saved.length, MAX_LOG);
  assert.ok(saved.every(e => !("undo" in e)));
  assert.equal(state.commandLog, undefined, "kept out of state and so out of backups");
});

test("a refused command from the helper lands in the log", () => {
  addRefused({ name: "open.link", source: "CODE" });
  assert.equal(getLog()[0].no, true);
  assert.match(getLog()[0].text, /open\.link/);
});

test("the Jarvis log never uses the user's name", async () => {
  setTasks("A task");
  await send("task.done", { name: "A task" });
  await send("task.add", { name: "B" });
  await send("music.next");
  for (const entry of getLog()) assert.ok(!/ola nordmann/i.test(entry.text));
});

// ---- music ----
test("music only goes to /api/now-playing with a fixed command", async () => {
  await send("music.next");
  await send("music.prev");
  await send("music.toggle");
  const sent = posts.filter(p => p.url === "/api/now-playing").map(p => p.body);
  assert.deepEqual(sent, [{ command: "next" }, { command: "prev" }, { command: "toggle" }]);
  assert.equal(posts.some(p => p.url === "/api/open"), false);
});

// ---- the timer ----
function fakeTimer(start = {}) {
  const timer = { mode: "focus", running: false, underWay: false, clash: false, calls: [], ...start };
  registerTimerCommands({
    mode: () => timer.mode,
    isRunning: () => timer.running,
    isUnderWay: () => timer.running || timer.underWay,
    setMode: m => { timer.calls.push("setMode " + m); timer.mode = m; },
    start: () => { timer.calls.push("start"); if (!timer.clash) timer.running = true; },
    pause: () => { timer.calls.push("pause"); timer.running = false; timer.underWay = true; },
  });
  return timer;
}

test("timer.start starts the current mode, and UNDO pauses it", async () => {
  const timer = fakeTimer();
  await send("timer.start", {});
  assert.deepEqual(timer.calls, ["start"]);
  assert.equal(resultsFor(lastId()).at(-1).status, "done");
  await undo(getLog()[0]);
  assert.equal(timer.running, false);
});

test("timer.start can pick a mode when nothing is under way", async () => {
  const timer = fakeTimer();
  await send("timer.start", { mode: "short" });
  assert.deepEqual(timer.calls, ["setMode short", "start"]);
});

test("a different mode is refused while a session runs, so it can't wipe your progress", async () => {
  const timer = fakeTimer({ running: true });
  await send("timer.start", { mode: "long" });
  assert.deepEqual(timer.calls, []);
  assert.equal(resultsFor(lastId()).at(-1).status, "failed");
});

test("a different mode is refused for a paused session too", async () => {
  const timer = fakeTimer({ underWay: true });
  await send("timer.start", { mode: "long" });
  assert.deepEqual(timer.calls, []);
  assert.equal(resultsFor(lastId()).at(-1).status, "failed");
});

test("starting what's already running does nothing and says so", async () => {
  const timer = fakeTimer({ running: true });
  await send("timer.start", { mode: "focus" });
  assert.deepEqual(timer.calls, []);
  assert.equal(resultsFor(lastId()).at(-1).status, "done");
  assert.equal(getLog()[0].undo, undefined);
});

test("a meeting clash leaves the warning on screen and reports failed", async () => {
  const timer = fakeTimer({ clash: true });
  await send("timer.start", {});
  assert.equal(timer.running, false);
  const result = resultsFor(lastId()).at(-1);
  assert.equal(result.status, "failed");
  assert.match(result.note, /meeting/i);
});

test("timer.pause pauses a running session and says when nothing runs", async () => {
  const timer = fakeTimer({ running: true });
  await send("timer.pause");
  assert.equal(timer.running, false);
  assert.equal(resultsFor(lastId()).at(-1).status, "done");
  timer.calls.length = 0;
  await send("timer.pause");
  assert.deepEqual(timer.calls, []);
});

test("a phone-only command that didn't come from the phone is refused by the page too", async () => {
  await send("promise.answer", { choice: "done" });
  assert.equal(resultsFor(lastId()).at(-1).status, "refused");
});
