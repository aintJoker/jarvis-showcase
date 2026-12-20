// Reads today's program out of the "🏃 Workout" event's description, which the morning routine writes:
//   Upper body · 30 min · 2 rounds · week 2
//   Warm-up 3 min: march on the spot, arm circles.
//   - Wall push-up: 8 reps [wall-pushup]
//   Rest: 45 s between rounds.
//   Cool-down 2 min: slow breathing, gentle stretch.
//   Bad day (10 min): 1 round of wall push-up and towel row.
// The [key] tag names one of the 30 moves in public/core/exercises.js; older descriptions without it are matched by
// name on the phone. The description is outside text, so everything is cleaned and capped, and it's only ever shown
// as plain text.
const { stripInvisible } = require("./public/core/command-list.js");

const MAX_MOVES = 12;
const MAX_TEXT = 200, MAX_NAME = 60, MAX_REPS = 40;
const KEY = /^[a-z]+(-[a-z]+)*$/;
const MAX_KEY = 30;
const MOVE = /^[-•*]\s*(.+?)\s*:\s*(.+?)\s*(?:\[([^\]]*)\])?\s*$/;

const clean = (s, max) => stripInvisible(String(s ?? "")).replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
// Google Calendar's editor stores HTML: line breaks become new lines, other tags and entities go
function plainLines(text) {
  return String(text)
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;|&gt;/g, "")
    .split(/\r?\n/).map(l => l.trim()).filter(Boolean);
}
const after = (line, word) => line.slice(word.length).replace(/^[\s:]+/, "");

function parseProgram(description) {
  if (!description) return null;
  const program = { title: "", warmup: "", moves: [], rest: "", cooldown: "", badDay: "" };
  for (const raw of plainLines(description)) {
    const line = stripInvisible(raw);
    const move = MOVE.exec(line);
    if (move) {
      if (program.moves.length >= MAX_MOVES) continue;
      const key = clean(move[3], MAX_KEY + 1);
      program.moves.push({ name: clean(move[1], MAX_NAME), reps: clean(move[2], MAX_REPS), key: key.length <= MAX_KEY && KEY.test(key) ? key : null });
    } else if (/^warm-?up\b/i.test(line)) program.warmup = clean(after(line, line.match(/^warm-?up/i)[0]), MAX_TEXT);
    else if (/^bad day\b/i.test(line)) program.badDay = clean(after(line, "bad day"), MAX_TEXT);
    else if (/^cool-?down\b/i.test(line)) program.cooldown = clean(after(line, line.match(/^cool-?down/i)[0]), MAX_TEXT);
    else if (/^rest\b/i.test(line)) {
      // Older descriptions put both on one line: "Rest 45 s between rounds. Cool-down 2 min: …"
      const [rest, cool] = line.split(/\bcool-?down\b/i);
      program.rest = clean(after(rest, "rest"), MAX_TEXT);
      if (cool) program.cooldown = clean(cool.replace(/^[\s:]+/, ""), MAX_TEXT);
    } else if (!program.title) program.title = clean(line, MAX_TEXT);
  }
  return program.moves.length ? program : null;
}

module.exports = { parseProgram };
