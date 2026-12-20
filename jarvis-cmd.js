#!/usr/bin/env node
// Sends one command to the running dashboard:   node jarvis-cmd.js task.add "Ring the dentist"
// It reads the key from the data folder and never prints it. What may run, and what needs your OK in the LOG card,
// is decided by the dashboard (public/core/command-list.js), not here.
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./paths");
const { commandInfo, listCommands } = require("./public/core/command-list.js");

const PORT = Number(process.env.FOCUS_TIMER_PORT) || 47321;
const BASE = `http://127.0.0.1:${PORT}`;
const KEY_FILE = path.join(DATA_DIR, "command-key.txt");
const POLL_MS = 200, POLL_TRIES = 25; // about 5 seconds
const STILL_GOING = new Set(["queued", "delivered"]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function usage() {
  const lines = listCommands().map(c => `  ${c.name}${c.arg ? ` <${c.arg}>` : ""}${c.tier === "ask" ? "  (needs your OK in the LOG card)" : ""}`);
  fail(`Usage: node jarvis-cmd.js <command> [text]\n${lines.join("\n")}`);
}

function readKey() {
  try { return fs.readFileSync(KEY_FILE, "utf8").trim(); }
  catch { return fail("No command key yet. Restart Jarvis Dashboard from the tray, then try again."); }
}

async function main() {
  const [command, ...words] = process.argv.slice(2);
  if (!command) return usage();
  const arg = commandInfo(command)?.arg;
  const args = arg && words.length ? { [arg]: words.join(" ") } : {};
  const key = readKey();

  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  let sent;
  try {
    sent = await fetch(`${BASE}/api/commands`, { method: "POST", headers, body: JSON.stringify({ command, args }) });
  } catch { return fail(`The dashboard's helper isn't running on port ${PORT}.`); }
  const answer = await sent.json().catch(() => ({}));
  if (sent.status !== 202) return fail(`Refused (${sent.status}): ${answer.error || "no reason given"}`);

  let last = { status: answer.status, note: "" };
  for (let i = 0; i < POLL_TRIES && STILL_GOING.has(last.status); i++) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    const reply = await fetch(`${BASE}/api/commands/${answer.id}`, { headers: { Authorization: headers.Authorization } }).catch(() => null);
    if (reply?.ok) last = await reply.json();
  }
  console.log(`${last.status}${last.note ? `: ${last.note}` : ""}`);
  if (STILL_GOING.has(last.status)) return fail("The dashboard hasn't answered. Is its window open?");
  if (last.status !== "done" && last.status !== "waiting") process.exit(1);
}

main();
