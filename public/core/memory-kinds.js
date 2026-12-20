// Every kind of thing Jarvis memory keeps, in one list shared by the helper (memory-store.js, memory.js, which
// require() it) and the page (settings, the RECALL hits), the same way core/command-list.js is shared.
//   from: "page" = the page sends it (core/memory-sync.js); "helper" = the helper reads it itself (memory.js)
//   on: kept by default. tag/color: how a hit is labelled in the Claude card.
//   outside: someone else could have written it (a pin is copied from anywhere; a brief, a decision or a learning note was
//   written by Claude after reading mail, calendars or web pages). A recall that returns one taints the chat (memory.js),
//   so its commands wait for a click, like after a connector. Tasks, notes, wrap-ups and questions are like <dashboard>.
export const MEMORY_KINDS = [
  { kind: "task", from: "page", on: true, tag: "TASK", color: "#39f27a", label: "Finished tasks", keeps: "Name and day, from the ✓ TODAY log." },
  { kind: "note", from: "page", on: true, tag: "NOTE", color: "#39f27a", label: "Notes", keeps: "One copy of the pad per day, the last one that day." },
  { kind: "brief", from: "page", on: true, tag: "BRIEF", color: "#ffb52e", label: "Morning brief", keeps: "The lines Jarvis spoke, per day.", outside: true },
  { kind: "wrapup", from: "page", on: true, tag: "WRAP", color: "#ffb52e", label: "Wrap-up", keeps: "The day's tally, done and still open, when you press FINISH DAY." },
  { kind: "decision", from: "helper", on: true, tag: "DECIDED", color: "#e5835f", label: "Decisions", keeps: "Claude Code's memory files (~/.claude/projects/*/memory), read-only.", outside: true },
  { kind: "learning", from: "helper", on: true, tag: "LEARN", color: "#c79bff", label: "Learning notes", keeps: "The 💡 notes the interview trainer reads.", outside: true },
  { kind: "pin", from: "page", on: false, tag: "PIN", color: "#38b6ff", label: "Pinned clipboard items", keeps: "Only the 📌 ones. They can come from anywhere. Never pin a password: what Claude recalls goes to Claude.", outside: true },
  { kind: "question", from: "page", on: false, tag: "ASKED", color: "#e5835f", label: "Your Claude card questions", keeps: "Your words only, never Claude's answers." },
];

export const KINDS = MEMORY_KINDS.map(k => k.kind);
export const DAY_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$"; // a day as YYYY-MM-DD; a string so it can go in the tool's JSON schema too
export const kindInfo = kind => MEMORY_KINDS.find(k => k.kind === kind);
