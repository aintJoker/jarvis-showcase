// Where the helper keeps things, shared by its modules: the data folder (%LOCALAPPDATA%\FocusTimer) and how to
// start Claude Code (its working folder is empty on purpose: no project files or CLAUDE.md get read).
const fs = require("fs");
const os = require("os");
const path = require("path");

const DATA_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "FocusTimer");
const CLAUDE_WORK_DIR = path.join(DATA_DIR, "claude");
// The override is for tests: they point it at nothing, so no test can ever start the real Claude on the user's accounts
const CLAUDE_EXE = process.env.FOCUS_TIMER_CLAUDE_EXE || [path.join(os.homedir(), ".local", "bin", "claude.exe")].find(p => fs.existsSync(p)) || "claude.exe";
// Each run brings its own prompt, so your global rules and memory (about 9k tokens) stay out of it
const QUIET_ENV = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
// Claude Code's own folder of projects: transcripts (the trainer's learning notes) and memory files (Jarvis memory).
// Read-only. Tests point it at a temp folder.
const CLAUDE_PROJECTS_DIR = process.env.FOCUS_TIMER_TRANSCRIPTS || path.join(os.homedir(), ".claude", "projects");

// A test copy (FOCUS_TIMER_PORT set) shares the data folder with the real helper. It must not write the user's backups
// or memory, unless FOCUS_TIMER_TEST_BACKUPS=1 says LOCALAPPDATA points at a temp folder; and it never locks the PC.
const TEST_COPY = !!process.env.FOCUS_TIMER_PORT;
const WRITES_BLOCKED = TEST_COPY && process.env.FOCUS_TIMER_TEST_BACKUPS !== "1";

// Saves JSON whole or not at all: written to a .tmp file, then renamed over the old one, so a crash mid-write can't
// leave half a file (an unpaired phone, lost bills)
function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2));
  fs.renameSync(file + ".tmp", file);
}

// A date's local day as YYYY-MM-DD (sv-SE writes it that way); the page's twin is dayKey in public/core/dom.js
const localDay = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE");

module.exports = { DATA_DIR, CLAUDE_WORK_DIR, CLAUDE_EXE, QUIET_ENV, CLAUDE_PROJECTS_DIR, TEST_COPY, WRITES_BLOCKED, localDay, writeJsonAtomic };
