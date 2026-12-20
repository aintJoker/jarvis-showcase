// Step 2b (drafts/phone-shopping-draft.html, option A): the phone's bar sorts what you type into a task, the shopping
// list or the notes pad (public/core/sorter.js), learns from your corrections, and the PC keeps the lists
// (public/core/shopping.js, the shop.* / note.* / learn.* commands). No DOM, no helper.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

const posts = [];
globalThis.fetch = async (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({}) }; };

const { state, newDayCheck } = await import("../public/core/store.js");
const { receiveCommand, resetCommandsForTest } = await import("../public/core/commands.js");
const { registerShoppingCommands, MAX_SHOP, MAX_LEARNED } = await import("../public/core/shopping.js");
const { sortInput, LEARN_MAX_CHARS } = await import("../public/core/sorter.js");
const { commandInfo, cardCommands, phoneCommands } = await import("../public/core/command-list.js");
const { phoneSnapshot } = await import("../public/core/phone-snapshot.js");
registerShoppingCommands();

let n = 0;
const send = (name, args, source = "PHONE") => receiveCommand({ id: "s" + ++n, name, args, source });
const result = () => posts.filter(p => p.url === `/api/commands/s${n}/result`).map(p => p.body).at(-1);
beforeEach(() => {
  posts.length = 0;
  resetCommandsForTest();
  state.tasks = [];
  state.shopping = [];
  state.notes = "Bike tyres before winter";
  state.learnedWords = {};
  state.phoneNotes = [];
});

// ---- sorting ----
test("groceries go to shopping, in Norwegian and English", () => {
  for (const word of ["melk", "Brød", "kaffe", "eggs", "milk", "bananer"]) assert.equal(sortInput(word).kind, "shop", word);
});

test("buy / kjøp in front means shopping, and is taken off", () => {
  assert.deepEqual(sortInput("kjøp vaskemiddel"), { kind: "shop", text: "vaskemiddel", why: "word list" });
  assert.deepEqual(sortInput("Buy batteries"), { kind: "shop", text: "batteries", why: "word list" });
});

test("note / notat in front goes to the notes pad, without the word", () => {
  assert.deepEqual(sortInput("note: bike tyres"), { kind: "note", text: "bike tyres", why: "note" });
  assert.deepEqual(sortInput("notat ring Ola"), { kind: "note", text: "ring Ola", why: "note" });
});

test("task / oppgave / todo in front is taken off; the word alone or inside a name stays", () => {
  assert.deepEqual(sortInput("Task lage matbudsjett"), { kind: "task", text: "lage matbudsjett", why: "task" });
  assert.deepEqual(sortInput("oppgave: ring banken"), { kind: "task", text: "ring banken", why: "task" });
  assert.deepEqual(sortInput("todo vaske bilen"), { kind: "task", text: "vaske bilen", why: "task" });
  assert.equal(sortInput("Task").text, "Task");
  assert.equal(sortInput("Taskbar icons").text, "Taskbar icons");
});

test("everything else is a task", () => {
  assert.deepEqual(sortInput("Ring the dentist"), { kind: "task", text: "Ring the dentist", why: "" });
  assert.equal(sortInput("Notebook shopping").kind, "task", "only the word note on its own counts");
});

test("what you taught it wins over the word list, whatever the case", () => {
  assert.deepEqual(sortInput("Pizza", { pizza: "shop" }), { kind: "shop", text: "Pizza", why: "you taught me" });
  assert.equal(sortInput("melk", { melk: "task" }).kind, "task");
  assert.equal(sortInput("x".repeat(LEARN_MAX_CHARS + 1), { ["x".repeat(LEARN_MAX_CHARS + 1)]: "shop" }).kind, "task", "long text is never looked up");
  assert.equal(sortInput("pizza", { pizza: "evil" }).kind, "task", "only real kinds count");
  assert.equal(sortInput("constructor", {}).kind, "task", "no prototype tricks");
});

// ---- the commands ----
test("the new commands are the phone's alone", () => {
  for (const name of ["shop.add", "shop.tick", "shop.untick", "shop.remove", "note.add", "note.remove", "learn.task", "learn.shop", "learn.note"]) {
    assert.ok(commandInfo(name)?.phoneOnly, name);
    assert.ok(phoneCommands().some(c => c.name === name), name);
    assert.ok(!cardCommands().some(c => c.name === name), name);
  }
});

test("shop.add puts it on the list and hands back its id; tick, untick and remove work by id", async () => {
  await send("shop.add", { name: "Melk" });
  const [item] = state.shopping;
  assert.equal(item.name, "Melk");
  assert.equal(result().ref, String(item.id));
  await send("shop.tick", { id: String(item.id) });
  assert.equal(state.shopping[0].done, true);
  await send("shop.untick", { id: String(item.id) });
  assert.equal(state.shopping[0].done, false);
  await send("shop.remove", { id: String(item.id) });
  assert.equal(result().status, "done", "the phone's tap is the click");
  assert.deepEqual(state.shopping, []);
});

test("the shopping list has a cap", async () => {
  state.shopping = Array.from({ length: MAX_SHOP }, (_, i) => ({ id: i + 1, name: "x" + i, done: false }));
  await send("shop.add", { name: "one too many" });
  assert.equal(result().status, "failed");
});

test("a note goes to the bottom of the notes pad with the time, and can be taken back", async () => {
  await send("note.add", { text: "Call Ola back" });
  assert.match(state.notes, /^Bike tyres before winter\n[0-9]{2}:[0-9]{2} {2}Call Ola back$/);
  await send("note.remove", { id: result().ref });
  assert.equal(state.notes, "Bike tyres before winter");
});

test("taking a note back leaves the pad alone if you've edited that line since", async () => {
  await send("note.add", { text: "Call Ola back" });
  const ref = result().ref;
  state.notes = state.notes.replace("Call Ola back", "Called Ola");
  await send("note.remove", { id: ref });
  assert.equal(result().status, "failed");
  assert.match(state.notes, /Called Ola/);
});

test("a correction is learned, lower-case, and the list of learned words has a cap", async () => {
  await send("learn.shop", { name: "Pizza" });
  assert.deepEqual(state.learnedWords, { pizza: "shop" });
  await send("learn.task", { name: "pizza" });
  assert.deepEqual(state.learnedWords, { pizza: "task" });
  state.learnedWords = Object.fromEntries(Array.from({ length: MAX_LEARNED }, (_, i) => ["w" + i, "shop"]));
  await send("learn.note", { name: "new word" });
  assert.equal(Object.keys(state.learnedWords).length, MAX_LEARNED);
  assert.equal(state.learnedWords["new word"], "note");
  assert.equal(state.learnedWords.w0, undefined, "the oldest goes");
});

test("the phone gets the open shopping list and what it has learned", () => {
  state.shopping = [{ id: 1, name: "Melk", done: false }, { id: 2, name: "Bought", done: true }];
  state.learnedWords = { pizza: "shop" };
  const snap = phoneSnapshot();
  assert.deepEqual(snap.shopping, [{ id: "1", name: "Melk" }]);
  assert.deepEqual(snap.learned, { pizza: "shop" });
});

test("the shopping list doesn't empty itself at a new day: groceries wait", async () => {
  state.shopping = [{ id: 1, name: "Melk", done: false }];
  state.day = "2000-01-01";
  newDayCheck();
  assert.equal(state.shopping.length, 1);
});

test("the same thing twice isn't added twice, whatever the case", async () => {
  await send("shop.add", { name: "Melk" });
  await send("shop.add", { name: "melk" });
  assert.equal(result().status, "failed");
  assert.equal(state.shopping.length, 1);
});
