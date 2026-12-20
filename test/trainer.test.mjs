// Interview trainer: reading the learning notes out of transcripts (trainer.js), Claude's replies, and when a
// question comes back (core/srs.js). Transcripts and data live in a temp folder; Claude is pointed at nothing.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { review, queue, nextDue, addDays, MIN_EASE } from "../public/core/srs.js";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-trainer-test-"));
const transcripts = path.join(tempDir, "projects");
process.env.LOCALAPPDATA = tempDir;
process.env.FOCUS_TIMER_TRANSCRIPTS = transcripts;
process.env.FOCUS_TIMER_CLAUDE_EXE = "jarvis-test-no-such-claude";
const require = createRequire(import.meta.url);
const trainer = require("../trainer.js");
after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const NOTE = "> 💡 **Learning: single source of truth**: Each piece of data should have one home.\n> Read it from [store.js](public/core/store.js), never `copy` it.";
const line = (type, text, timestamp) => JSON.stringify({ type, timestamp, message: { content: [{ type: "text", text }] } });

// ---- reading notes ----
test("a note's title and body come out, with links turned into their text", () => {
  const [n] = trainer.notesInText("Done.\n\n" + NOTE + "\n\nMore text after.");
  assert.equal(n.title, "single source of truth");
  assert.equal(n.body, "Each piece of data should have one home. Read it from store.js, never `copy` it.");
  assert.equal(n.id, trainer.idOf("Single Source  of truth"), "the id ignores case and spacing");
});

test("only Claude's own messages count, and broken lines are skipped", () => {
  const content = [line("user", NOTE, "2026-11-01T10:00:00Z"), "{not json Learning:", line("assistant", NOTE, "2026-11-02T10:00:00Z")].join("\n");
  const found = trainer.notesInTranscript(content);
  assert.equal(found.length, 1);
  assert.equal(found[0].at, "2026-11-02T10:00:00Z");
});

test("listNotes reads every project, keeps the first time a note was written and adds no question yet", async () => {
  fs.mkdirSync(path.join(transcripts, "proj-a"), { recursive: true });
  fs.mkdirSync(path.join(transcripts, "proj-b"), { recursive: true });
  fs.writeFileSync(path.join(transcripts, "proj-a", "one.jsonl"), line("assistant", NOTE, "2026-11-04T10:00:00Z"));
  fs.writeFileSync(path.join(transcripts, "proj-b", "two.jsonl"), [line("assistant", NOTE, "2026-11-01T10:00:00Z"),
    line("assistant", "> 💡 **Learning: orphan processes**: A child keeps running after its parent.", "2026-11-05T10:00:00Z")].join("\n"));
  const notes = await trainer.listNotes();
  assert.deepEqual(notes.map(n => n.title), ["single source of truth", "orphan processes"]);
  assert.equal(notes[0].at, "2026-11-01T10:00:00Z");
  assert.equal(notes[0].question, null);
});

test("a changed transcript is read again", async () => {
  fs.appendFileSync(path.join(transcripts, "proj-a", "one.jsonl"), "\n" + line("assistant", "> 💡 **Learning: least privilege**: Give only the access needed.", "2026-11-06T10:00:00Z"));
  assert.ok((await trainer.listNotes()).some(n => n.title === "least privilege"));
});

// ---- Claude's replies ----
test("questions are read from a fenced reply, and only for the notes asked about", () => {
  const reply = 'Here you go:\n```json\n[{"id":"a","question":" What is  it? "},{"id":"x","question":"Sneaky"},{"id":"b","question":""}]\n```';
  assert.deepEqual(trainer.parseQuestions(reply, ["a", "b"]), { a: "What is it?" });
  assert.deepEqual(trainer.parseQuestions("no json at all", ["a"]), {});
});

test("a grade is clamped to 0-5 and rounded, and nonsense is refused", () => {
  assert.deepEqual(trainer.parseGrade('{"score": 7, "got": "the gist", "missed": "the term"}'), { score: 5, got: "the gist", missed: "the term" });
  assert.equal(trainer.parseGrade('{"score": 2.6}').score, 3);
  assert.equal(trainer.parseGrade('{"score": "lots"}'), null);
  assert.equal(trainer.parseGrade("sorry"), null);
});

test("grading refuses an empty answer or an unknown note before starting Claude", async () => {
  assert.equal((await trainer.gradeAnswer({ id: trainer.idOf("orphan processes"), answer: "  " })).bad, true);
  assert.equal((await trainer.gradeAnswer({ id: "nope", answer: "Something" })).error, "No such note");
});

test("with no Claude to start, grading and questions fail cleanly and say why", async () => {
  const id = trainer.idOf("orphan processes");
  const { REASONS } = require("../claude-runner.js");
  assert.equal((await trainer.gradeAnswer({ id, answer: "It keeps running." })).error, REASONS.start);
  assert.ok((await trainer.writeQuestions({ ids: [id] })).error);
  assert.equal(fs.existsSync(path.join(tempDir, "FocusTimer", "trainer-questions.json")), false, "nothing is saved for a failed run");
});

// ---- spaced repetition ----
const DAY = "2026-11-06";

test("good answers come back after 1 day, then 3, then further out", () => {
  const first = review(undefined, 4, DAY);
  assert.equal(first.interval, 1);
  assert.equal(first.due, "2026-11-07");
  const second = review(first, 4, first.due);
  assert.equal(second.interval, 3);
  const third = review(second, 5, second.due);
  assert.ok(third.interval > 3, "the gap grows with the ease");
});

test("a weak answer starts the question over tomorrow and lowers the ease, never below the floor", () => {
  let card = review(review(review(undefined, 5, DAY), 5, DAY), 5, DAY);
  card = review(card, 1, DAY);
  assert.equal(card.reps, 0);
  assert.equal(card.due, "2026-11-07");
  for (let i = 0; i < 20; i++) card = review(card, 0, DAY);
  assert.equal(card.ease, MIN_EASE);
});

test("review leaves the old card as it was", () => {
  const card = Object.freeze({ reps: 2, interval: 3, ease: 2.5, due: DAY });
  assert.doesNotThrow(() => review(card, 4, DAY));
});

test("addDays survives the end of the month and clock changes", () => {
  assert.equal(addDays("2026-10-31", 1), "2026-11-01");
  assert.equal(addDays("2026-10-24", 2), "2026-10-26"); // Norway's clocks go back on 25 Oct 2026
});

test("the queue is due cards first (oldest first), then new notes, newest first, up to the day's limit", () => {
  const notes = [{ id: "old", at: "1" }, { id: "due2", at: "2" }, { id: "due1", at: "3" }, { id: "later", at: "4" }, { id: "n1", at: "5" }, { id: "n2", at: "6" }];
  const cards = { old: { due: "2026-11-05" }, due2: { due: DAY }, due1: { due: "2026-11-01" }, later: { due: "2026-11-09" } };
  assert.deepEqual(queue(notes, cards, DAY, 0, 1).map(n => n.id), ["due1", "old", "due2", "n2"]);
  assert.deepEqual(queue(notes, cards, DAY, 1, 1).map(n => n.id), ["due1", "old", "due2"], "today's new one was already started");
  assert.equal(nextDue(cards, DAY), "2026-11-09");
  assert.equal(nextDue({}, DAY), null);
});
