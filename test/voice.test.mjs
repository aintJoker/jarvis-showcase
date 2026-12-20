// Hearing's logic that needs no microphone or model: which sentences run by themselves, and when you've stopped talking.
import test from "node:test";
import assert from "node:assert/strict";
import { matchPhrase, shortened } from "../public/core/voice-phrases.js";
import { createSilenceGate, isRealSpeech, CALIBRATE_MS, END_SILENCE_MS, NO_SPEECH_MS, MAX_MS } from "../public/core/mic-gate.js";
import { checkCommand } from "../public/core/command-list.js";

const CASES = [
  ["Skip this song.", "music.next", {}],
  ["Next song", "music.next", {}],
  ["Hopp over denne sangen.", "music.next", {}],
  ["Neste låt", "music.next", {}],
  ["Previous song", "music.prev", {}],
  ["Forrige sang", "music.prev", {}],
  ["Play Spotify.", "music.play", {}],
  ["Play song", "music.play", {}],
  ["Spill Spotify", "music.play", {}],
  ["Fortsett musikken", "music.play", {}],
  ["Pause the music", "music.pause", {}],
  ["Stopp musikken", "music.pause", {}],
  ["Pause the timer", "timer.pause", {}],
  ["Stopp timeren.", "timer.pause", {}],
  ["Start the timer", "timer.start", { mode: "focus" }],
  ["Start fokus", "timer.start", { mode: "focus" }],
  ["Start a short break", "timer.start", { mode: "short" }],
  ["Start en kort pause.", "timer.start", { mode: "short" }],
  ["Ta en lang pause", "timer.start", { mode: "long" }],
  ["Add ring the dentist to my tasks.", "task.add", { name: "Ring the dentist" }],
  ["New task: buy milk", "task.add", { name: "Buy milk" }],
  ["Legg til ring tannlegen på oppgavene mine.", "task.add", { name: "Ring tannlegen" }],
  ["Ny oppgave rydd på kontoret", "task.add", { name: "Rydd på kontoret" }],
  ["Tick off the dentist task", "task.done", { name: "dentist" }],
  ["Mark the dentist as done", "task.done", { name: "dentist" }],
  ["Kryss av tannlegen", "task.done", { name: "tannlegen" }],
  ["Tannlegen er ferdig", "task.done", { name: "Tannlegen" }],
  ["Delete the dentist task", "task.remove", { name: "dentist" }],
  ["Slett oppgaven tannlegen", "task.remove", { name: "tannlegen" }],
  ["Hey Jarvis, skip this song", "music.next", {}],
];

for (const [said, name, args] of CASES) {
  test(`"${said}" runs ${name}`, () => {
    assert.deepEqual(matchPhrase(said), { name, args });
    assert.ok(checkCommand(name, args).ok, "and the command list accepts it");
  });
}

test("a sentence that only contains a phrase goes to Claude", () => {
  for (const said of ["Should I skip this song?", "What should I work on first today?", "Hva bør jeg jobbe med først i dag?", "Don't skip this song", "Can you delete the mail about the dentist task and add a meeting", ""]) {
    assert.equal(matchPhrase(said), null, said);
  }
});

test("deleting by voice keeps its click: the phrase can't change the tier", () => {
  const { name, args } = matchPhrase("Delete the dentist task");
  assert.equal(checkCommand(name, args).tier, "ask");
});

test("what Whisper makes up in silence doesn't count as speech", () => {
  for (const text of ["", "...", "[Music]", "(applause)", "Takk for at du så på!", "Teksting av Nicolai Winther", "Thank you.", "Thanks for watching!"]) {
    assert.equal(isRealSpeech(text), false, text);
  }
  for (const text of ["Skip this song.", "Takk for hjelpen med tannlegen", "Thank you for adding that task"]) {
    assert.equal(isRealSpeech(text), true, text);
  }
});

test("a long answer is cut at the end of a sentence", () => {
  assert.equal(shortened("One. Two. Three is long", 12), "One. Two.");
  assert.equal(shortened("  Short\n one ", 50), "Short one");
  assert.equal(shortened("No stops in this at all", 8), "No stops");
});

// ---- when you've stopped talking ----
const QUIET = 0.001, LOUD = 0.2, STEP = 100;
function run(levelAt) {
  const gate = createSilenceGate();
  for (let at = STEP; at <= MAX_MS + STEP; at += STEP) {
    const verdict = gate.push(levelAt(at), at);
    if (verdict !== "listening") return { verdict, at };
  }
  return { verdict: "listening" };
}

test("it stops after you stop talking", () => {
  const { verdict, at } = run(at => (at > 500 && at < 2000 ? LOUD : QUIET));
  assert.equal(verdict, "finished");
  assert.equal(at, 1900 + END_SILENCE_MS);
});

test("a short pause mid-sentence doesn't end it", () => {
  const { at } = run(at => (at > 500 && at < 4000 && !(at > 1500 && at < 2000) ? LOUD : QUIET));
  assert.ok(at > 4000);
});

test("tapped and said nothing: it gives up and says so", () => {
  assert.deepEqual(run(() => QUIET), { verdict: "nothing", at: NO_SPEECH_MS });
});

test("it can't stay open for ever, however loud the room is", () => {
  const { at, verdict } = run(at => (at > CALIBRATE_MS ? LOUD : QUIET));
  assert.equal(at, MAX_MS);
  assert.equal(verdict, "finished");
});

test("a steady fan isn't speech", () => {
  assert.equal(run(() => 0.05).verdict, "nothing");
});

test("a small action that worked isn't read back, but a real answer is", async () => {
  await import("./browser-stubs.mjs");
  const { spokenAnswer } = await import("../public/widgets/claude-actions.js");
  const block = '```focus-action\n{"kind":"music","command":"play"}\n```';
  for (const text of ["Done", "Done.", "**Done!**", "", block, `Done.\n${block}`]) assert.equal(spokenAnswer(text), "", text);
  assert.equal(spokenAnswer("Two tasks match, Meatbag. Which one?"), "Two tasks match, Meatbag. Which one?");
  assert.equal(spokenAnswer("Done with the mail: nothing urgent."), "Done with the mail: nothing urgent.");
});

// ---- the phrase book ----
const { phraseKey, findLearned, learnableCommand, addPhrase, MAX_PHRASES } = await import("../public/core/voice-phrases.js");
const SKIP = { name: "music.next", args: {} };

test("a learned sentence matches whatever Whisper does with capitals and punctuation, and only as a whole", () => {
  const book = addPhrase([], "Kast denne låten.", SKIP);
  for (const said of ["Kast denne låten", "kast denne låten!", "  KAST DENNE LÅTEN ", "Jarvis, kast denne låten."]) assert.deepEqual(findLearned(said, book), SKIP, said);
  for (const said of ["Ikke kast denne låten", "Kast denne", ""]) assert.equal(findLearned(said, book), null, said);
  assert.equal(findLearned("anything", undefined), null);
});

test("only one known command from a clean chat can be learned", () => {
  assert.deepEqual(learnableCommand([SKIP], false), SKIP);
  assert.equal(learnableCommand([SKIP], true), null, "the chat read outside text");
  assert.equal(learnableCommand([], false), null, "nothing ran: it was a question");
  assert.equal(learnableCommand([SKIP, SKIP], false), null, "more than one");
  assert.equal(learnableCommand([{ name: "music.open", args: {} }], false), null, "not a command");
  assert.equal(learnableCommand([{ name: "open.file", args: {} }], false), null, "not on the list");
  assert.equal(learnableCommand([{ name: "task.add", args: { name: "Milk" } }], false), null, "its name changes each time");
});

test("a learned delete keeps its click: the book only points at the command", () => {
  const command = { name: "task.remove", args: { name: "dentist" } };
  assert.deepEqual(learnableCommand([command], false), command);
  assert.equal(checkCommand(command.name, command.args).tier, "ask");
});

test("the book makes a new list, replaces a sentence it knows and has a limit", () => {
  const first = addPhrase(undefined, "Put on some tunes", SKIP);
  const second = addPhrase(first, "PUT ON SOME TUNES!", { name: "music.play", args: {} });
  assert.equal(first[0].name, "music.next", "the old list is left alone");
  assert.equal(second.length, 1);
  assert.equal(second[0].name, "music.play");
  assert.equal(addPhrase(second, "x".repeat(500), SKIP), second, "too long is refused");
  let many = [];
  for (let i = 0; i < MAX_PHRASES + 5; i++) many = addPhrase(many, `sentence ${i}`, SKIP);
  assert.equal(many.length, MAX_PHRASES);
  assert.equal(many.at(-1).say, `sentence ${MAX_PHRASES + 4}`);
});

test("a sentence too short to be sure of can't be learned", () => {
  for (const said of ["okay", "go", "go on", "yes!", "a b c"]) assert.equal(addPhrase([], said, SKIP).length, 0, said);
  assert.equal(addPhrase([], "Kast låten", SKIP).length, 1);
});

test("outside-the-app sentences", () => {
  for (const [said, name, args] of [
    ["Open my project folder.", "link.open", { name: "project folder" }],
    ["Åpne mappen min", "link.open", { name: "mappen min" }],
    ["Go to Gmail", "link.open", { name: "Gmail" }],
    ["Volume up", "volume.up", {}], ["Skru ned lyden", "volume.down", {}], ["Mute", "volume.mute", {}],
    ["Lock the PC", "pc.lock", {}], ["Lås PC-en", "pc.lock", {}],
  ]) assert.deepEqual(matchPhrase(said), { name, args }, said);
  assert.equal(checkCommand("pc.lock").tier, "ask", "locking takes a click");
});
