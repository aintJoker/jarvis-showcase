// The one box (drafts/one-input-draft.html, option A): where a typed or spoken line goes (public/core/one-input.js).
// No DOM, no helper, no Claude.
import test from "node:test";
import assert from "node:assert/strict";
import { routeLine, nextKind, KINDS } from "../public/core/one-input.js";

const kindOf = (line, opts) => routeLine(line, opts)?.kind;

test("an empty line, or a bare @, goes nowhere", () => {
  assert.equal(routeLine("   "), null);
  assert.equal(routeLine("@ "), null);
});
test("@ always asks Claude, without the @", () => {
  assert.deepEqual(routeLine("@ put the dentist on Friday at 10"), { kind: "ask", text: "put the dentist on Friday at 10", why: "starts with @" });
  assert.equal(kindOf("@melk", { learned: { "@melk": "task" } }), "ask");
});
test("questions go to Claude, in English and Norwegian", () => {
  for (const q of ["when is my next shift?", "What's on tomorrow", "can you move the gym to six", "hva skjer i morgen", "Når er neste vakt", "is it raining"])
    assert.equal(kindOf(q), "ask", q);
});
test("groceries, buy …, kjøp … and note … sort like the phone's bar", () => {
  assert.deepEqual(routeLine("melk"), { kind: "shop", text: "melk", why: "word list" });
  assert.deepEqual(routeLine("kjøp egg"), { kind: "shop", text: "egg", why: "word list" });
  assert.deepEqual(routeLine("note bins out on Thursday"), { kind: "note", text: "bins out on Thursday", why: "note" });
});
test("a sentence Jarvis knows is a command, and runs without Claude", () => {
  const r = routeLine("next song");
  assert.equal(r.kind, "cmd");
  assert.equal(r.command.name, "music.next");
});
test("a phrase you taught Jarvis by voice works when typed too", () => {
  const phrases = [{ say: "Make it louder please", key: "make it louder please", name: "volume.up", args: {} }];
  assert.equal(routeLine("Make it louder please", { phrases }).command.name, "volume.up");
});
test("opening a Quick link that doesn't exist is a question for Claude, not a guess", () => {
  const open = "open the project folder";
  assert.equal(routeLine(open, { hasLink: () => true }).command.name, "link.open");
  assert.equal(kindOf(open, { hasLink: () => false }), "ask");
});
test("anything else is a task, even with Norwegian letters", () => {
  assert.deepEqual(routeLine("Ring the dentist"), { kind: "task", text: "Ring the dentist", why: "" });
  assert.equal(kindOf("Rydde på badet"), "task");
});
test("what you taught it wins over the word list and the question check", () => {
  assert.equal(kindOf("melk", { learned: { melk: "task" } }), "task");
  assert.equal(kindOf("is it done", { learned: { "is it done": "note" } }), "note");
});
test("a line is capped, so a pasted essay can't become a huge task", () => {
  assert.equal(routeLine("x".repeat(5000)).text.length, 400);
});
test("Tab goes round the kinds, through COMMAND only when there was one", () => {
  assert.deepEqual(KINDS.map(k => nextKind(k, false)), ["shop", "note", "ask", "task"]);
  assert.equal(nextKind("ask", true), "cmd");
  assert.equal(nextKind("cmd", true), "task");
});
