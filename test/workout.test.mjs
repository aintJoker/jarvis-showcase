// Today's workout on the phone: the program read from the "🏃 Workout" event's description (workout-program.js), and
// the library of the 30 moves it points into (public/core/exercises.js, exercise-poses.js). No network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const { parseProgram } = createRequire(import.meta.url)("../workout-program.js");
const { EXERCISES, FRONT, findExercise } = await import("../public/core/exercises.js");
const { SIDE } = await import("../public/core/exercise-poses.js");

// Real descriptions the routine wrote before it tagged the moves (2026-11-08, -10, -11)
const OLD_WED = "Upper body, 30 min, 2 rounds (Week 2)\nWarm-up 3 min: march on the spot, arm circles, shoulder rolls.\n- Wall push-up: 8 reps\n- Chair dip: 6 reps\n- Towel row: 10 reps\n- Wall angel: 8 reps\nRest 45 s between rounds. Cool-down 2 min: slow breathing, gentle arm and chest stretch.\nBad day (10 min): 1 round of wall push-up, towel row and wall angel.";
const OLD_TUE = "Legs and glutes, 30 min, 2 rounds (Week 2)\nWarm-up 3 min: march on the spot, arm circles, gentle hip circles.\n- Chair squat: 8 reps\n- Glute bridge: 10 reps\n- Calf raise: 10 reps\n- Side leg raise: 8 per side\n- Standing leg curl: 8 per side\nRest 45 s between rounds. Cool-down 2 min: slow breathing, gentle stretching.\nBad day (10 min): 1 round of chair squat, glute bridge and calf raise.";
const OLD_SUN = "Low-impact cardio, week 1, 2 rounds, rest 45 s between rounds.\nWarm-up 3 min: gentle march on the spot, arm circles, shoulder rolls.\n- March on the spot: 40 s\n- Step touch: 40 s\n- Shadow boxing: 30 s\n- Calf raise: 10 reps\n- Wall angel: 8 reps\nCool-down 2 min: slow breathing, gentle stretching.\nBad day (10 min): 1 round of march, step touch and wall angel, then 2 min of easy stretching.";
// The format the routine writes from now on: the same, plus each move's key in brackets
// The home split from 7 Dec 2026: 60 min, a finisher as the last move, and the 6 moves added then
const SPLIT = `Lower body B · 60 min · 3 rounds · week 6
Warm-up 7 min: march on the spot, step touch, hip circles.
- Wall sit: 20–40 s [wall-sit]
- Good morning: 12 reps [good-morning]
- Single-leg bridge: 10 per side [single-leg-bridge]
- Reverse lunge: 8 per side [reverse-lunge]
- Superman: 10 reps [superman]
- Incline shoulder tap: 10 per side [shoulder-tap]
- Step touch: 8 × 30 s quick / 30 s easy [step-touch]
Rest: 60 s between moves, 2 min between rounds.
Cool-down 5 min: hamstring and hip flexor stretch.
Bad day (10 min): 1 round of wall sit, good morning and single-leg bridge.`;
const NEW = "Upper body · 30 min · 2 rounds · week 2\nWarm-up 3 min: march on the spot, arm circles, shoulder rolls.\n- Wall push-up: 8 reps [wall-pushup]\n- Chair dip: 6 reps [chair-dip]\nRest: 45 s between rounds.\nCool-down 2 min: slow breathing, gentle arm and chest stretch.\nBad day (10 min): 1 round of wall push-up and chair dip.";

test("the tagged format is read exactly", () => {
  assert.deepEqual(parseProgram(NEW), {
    title: "Upper body · 30 min · 2 rounds · week 2",
    warmup: "3 min: march on the spot, arm circles, shoulder rolls.",
    moves: [{ name: "Wall push-up", reps: "8 reps", key: "wall-pushup" }, { name: "Chair dip", reps: "6 reps", key: "chair-dip" }],
    rest: "45 s between rounds.",
    cooldown: "2 min: slow breathing, gentle arm and chest stretch.",
    badDay: "(10 min): 1 round of wall push-up and chair dip.",
  });
});

test("the older untagged descriptions still give the moves, and rest and cool-down come apart", () => {
  const wed = parseProgram(OLD_WED);
  assert.equal(wed.title, "Upper body, 30 min, 2 rounds (Week 2)");
  assert.deepEqual(wed.moves.map(m => [m.name, m.reps, m.key]), [["Wall push-up", "8 reps", null], ["Chair dip", "6 reps", null], ["Towel row", "10 reps", null], ["Wall angel", "8 reps", null]]);
  assert.equal(wed.rest, "45 s between rounds.");
  assert.equal(wed.cooldown, "2 min: slow breathing, gentle arm and chest stretch.");
  assert.equal(parseProgram(OLD_TUE).moves.length, 5);
  assert.equal(parseProgram(OLD_SUN).moves[0].reps, "40 s");
});

test("every move the routine has written maps to one of the 30, by tag or by name", () => {
  for (const text of [OLD_WED, OLD_TUE, OLD_SUN, NEW, SPLIT]) {
    for (const m of parseProgram(text).moves) assert.ok(findExercise(m), `${m.name} has no match`);
  }
  assert.equal(findExercise({ name: "Shadow boxing" }), "shadow-box");
  assert.equal(findExercise({ name: "Child's pose" }), "child-pose");
  assert.equal(findExercise({ name: "Shoulder tap" }), "shoulder-tap");
  assert.equal(findExercise({ name: "Reverse lunge" }), "reverse-lunge");
  assert.equal(parseProgram(SPLIT).moves.length, 7);
  assert.equal(findExercise({ name: "Juggling" }), null);
  assert.equal(findExercise({ key: "__proto__", name: "x" }), null);
});

test("no description, an empty one, or one with no moves gives no program", () => {
  assert.equal(parseProgram(undefined), null);
  assert.equal(parseProgram(""), null);
  assert.equal(parseProgram("Just go for a walk today"), null);
});

test("outside text is cleaned and capped: HTML from the calendar's editor, invisible characters, long lines, too many moves", () => {
  const html = "Core<br>- Dead bug: 8 per side [dead-bug]<br>- <b>Bird dog</b>: 6 per side‮";
  const p = parseProgram(html);
  assert.deepEqual(p.moves.map(m => m.name), ["Dead bug", "Bird dog"]);
  assert.ok(!/[<>‮]/.test(JSON.stringify(p)));
  const many = "X\n" + Array.from({ length: 30 }, (_, i) => `- Move ${i}: ${"9".repeat(80)} [${"a".repeat(40)}]`).join("\n");
  const q = parseProgram(many);
  assert.equal(q.moves.length, 12);
  assert.ok(q.moves[0].reps.length <= 40);
  assert.equal(q.moves[0].key, null, "a key that can't be one is dropped");
});

// ---- the library ----
const MAIL_KEYS = [...fs.readFileSync(new URL("../mail/exercise_figures.py", import.meta.url), "utf8").matchAll(/^ "([a-z-]+)": \(/gm)].map(m => m[1]);

test("the library has exactly the mail's 30 moves, each fully written", () => {
  assert.equal(MAIL_KEYS.length, 30);
  assert.deepEqual(Object.keys(EXERCISES).sort(), [...MAIL_KEYS].sort());
  for (const [key, e] of Object.entries(EXERCISES)) {
    assert.ok(e.name && e.why && e.easy, key);
    assert.equal(e.how.length, 3, key);
  }
});

test("the figures cover every move, and front views only exist for real moves with two poses", () => {
  assert.deepEqual(Object.keys(SIDE.moves).sort(), [...MAIL_KEYS].sort(), "run python -I build/export-poses.py if this fails");
  for (const [key, f] of Object.entries(FRONT)) {
    assert.ok(EXERCISES[key], key);
    assert.equal(f.poses.length, 2, key);
    assert.ok(f.note, key);
  }
});

test("the library never gives medical advice", () => {
  const text = JSON.stringify(EXERCISES).toLowerCase();
  for (const word of ["medicine", "medication", "diagnos", "injury", "pain", "doctor", "cure", "treat"]) assert.ok(!text.includes(word), word);
});

test("the calendar reader adds the program to the 🏃 event only; other descriptions stay in the calendar", async () => {
  const { eventsBetween } = createRequire(import.meta.url)("../server.js");
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test",
    "BEGIN:VEVENT", "UID:w", "DTSTART:20261111T090000Z", "DTEND:20261111T093000Z", "SUMMARY:🏃 Workout",
    "DESCRIPTION:Upper body\\n- Wall push-up: 8 reps [wall-pushup]", "END:VEVENT", // \\n: iCal's own escaped line break
    "BEGIN:VEVENT", "UID:m", "DTSTART:20261111T120000Z", "DTEND:20261111T130000Z", "SUMMARY:Meeting",
    "DESCRIPTION:Secret plans\\n- Do a thing: now", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const events = await eventsBetween(ics, new Date("2026-11-11T00:00:00Z"), new Date("2026-11-12T00:00:00Z"));
  const workout = events.find(e => e.title === "🏃 Workout"), meeting = events.find(e => e.title === "Meeting");
  assert.deepEqual(workout.program.moves, [{ name: "Wall push-up", reps: "8 reps", key: "wall-pushup" }]);
  assert.equal(meeting.program, undefined);
  assert.ok(!JSON.stringify(meeting).includes("Secret plans"));
});
