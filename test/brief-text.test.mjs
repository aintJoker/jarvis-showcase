import test from "node:test";
import assert from "node:assert/strict";
import { sentences, charCount, fitLength, stripEmoji, spokenTime, templateBrief, isBriefDue } from "../public/core/brief-text.js";

const DUE = { hour: 9, atPC: true, briefDay: "2026-11-01", today: "2026-11-02" };

test("a new day's brief is due once you're at the PC after 06:00", () => {
  assert.equal(isBriefDue(DUE), true);
  assert.equal(isBriefDue({ ...DUE, hour: 6 }), true);
});

test("no brief is written while nobody's at the PC, even long past 06:00", () => {
  assert.equal(isBriefDue({ ...DUE, atPC: false }), false);
});

test("no brief before 06:00, even if you're up", () => {
  assert.equal(isBriefDue({ ...DUE, hour: 5 }), false);
});

test("today's brief is only written once", () => {
  assert.equal(isBriefDue({ ...DUE, briefDay: DUE.today }), false);
});

test("the very first brief ever is due too", () => {
  assert.equal(isBriefDue({ ...DUE, briefDay: undefined }), true);
});

test("sentences keeps a last line without a full stop", () => {
  assert.deepEqual(sentences("Good morning. Off you go"), ["Good morning.", "Off you go"]);
});

test("sentences splits on . ! ? and keeps closing quotes with their sentence", () => {
  assert.deepEqual(sentences('Hi. Is it? "Yes!" Done.'), ["Hi.", "Is it?", '"Yes!"', "Done."]);
});

test("sentences returns one line for text with no punctuation", () => {
  assert.deepEqual(sentences("Hello there"), ["Hello there"]);
});

test("fitLength leaves a brief under the limit alone", () => {
  const lines = ["One.", "Two.", "Three."];
  assert.deepEqual(fitLength(lines, 100), { lines, trimmed: 0 });
});

test("fitLength keeps the opening and closing lines and drops what's just before the closing", () => {
  const { lines, trimmed } = fitLength(["Open.", "Keep this.", "Drop this one please.", "Close."], 25);
  assert.deepEqual(lines, ["Open.", "Keep this.", "Close."]);
  assert.equal(trimmed, 1);
  assert.ok(charCount(lines) <= 25);
});

test("fitLength never drops below the opening and closing lines", () => {
  const { lines } = fitLength(["A very long opening line.", "Middle.", "A very long closing line."], 5);
  assert.deepEqual(lines, ["A very long opening line.", "A very long closing line."]);
});

test("stripEmoji removes emoji and tidies the spaces left behind", () => {
  assert.equal(stripEmoji("🏋️ Workout  💊 Medicine"), "Workout Medicine");
});

test("spokenTime reads the way people say it", () => {
  assert.equal(spokenTime(new Date(2026, 10, 2, 16, 0)), "4 PM");
  assert.equal(spokenTime(new Date(2026, 10, 2, 16, 30)), "4:30 PM");
  assert.equal(spokenTime(new Date(2026, 10, 2, 0, 5)), "12:05 AM");
  assert.equal(spokenTime(new Date(2026, 10, 2, 12, 0)), "12 PM");
});

const FACTS = ["Today: Monday, 2 November 2026", "Time now: 8 AM"];

test("templateBrief opens and closes with the nicknames and leaves out what the facts don't have", () => {
  const lines = templateBrief(FACTS, ["Meatbag", "Sir"]);
  assert.equal(lines[0], "Good morning, Meatbag.");
  assert.match(lines.at(-1), /^That's all, Sir\./);
  assert.ok(!lines.some(l => /Main task|degrees/.test(l)));
});

test("templateBrief lists events, weather and the main task from the facts", () => {
  const text = templateBrief([...FACTS,
    "Weather outside: 3 degrees, clear sky, high 6, low 0",
    "Calendar today: 9 AM Standup; 4:30 PM Dentist",
    "Main task: Write tests"], ["Meatbag", "Meatbag"]).join(" ");
  assert.match(text, /3 degrees outside and clear sky/);
  assert.match(text, /Standup at 9 AM, then Dentist at 4:30 PM/);
  assert.match(text, /Main task: Write tests\./);
});

test("templateBrief says 1 degree, not 1 degrees", () => {
  for (const [temp, said] of [["1", "1 degree outside"], ["-1", "-1 degree outside"], ["0", "0 degrees outside"], ["2", "2 degrees outside"]]) {
    assert.match(templateBrief([...FACTS, `Weather outside: ${temp} degrees, clear sky`], ["Bro", "Bro"]).join(" "), new RegExp(said));
  }
});

test("templateBrief never says a place name in the weather line", () => {
  const text = templateBrief([...FACTS, "Weather outside: 3 degrees, clear sky"], ["Bro", "Bro"]).join(" ");
  assert.match(text, /outside/);
  assert.doesNotMatch(text, /Oslo/);
});
