#!/usr/bin/env node
// The Claude card's own tools: a small MCP server (newline JSON-RPC over stdin and stdout) that Claude Code starts next
// to the card's session. "command" runs one dashboard command; "recall" searches Jarvis memory (memory.js), read-only.
// JARVIS_TOOLS says which of them this session may have. It holds no key, only that session's token from the helper,
// and what may run or must wait for a click is still decided by the helper and the page. Claude hears the answer,
// so it can ask you back.
const readline = require("readline");
const { cardCommands, commandInfo } = require("./public/core/command-list.js");
const { KINDS, DAY_PATTERN } = require("./public/core/memory-kinds.js");

const BASE = `http://127.0.0.1:${Number(process.env.FOCUS_TIMER_PORT) || 47321}`;
const TOKEN = process.env.JARVIS_CARD_TOKEN || "";
const POLL_MS = 150, POLL_TRIES = 33; // about 5 seconds
const STILL_GOING = new Set(["queued", "delivered"]);
const ANSWERS = {
  waiting: "NOT DONE YET: it's waiting for the user to press OK in the LOG card. Say so; don't say it's done.",
  cancelled: "The user cancelled it. Nothing happened.",
  expired: "Nothing happened: the dashboard didn't take it in time.",
};

const COMMAND = {
  name: "command",
  description: "Run one Jarvis Dashboard command. task.add, task.done and task.remove take the task's name as text; task.sub takes 'Main task > step'; timer.start takes focus, short or long as text; link.open takes a Quick link's name. Read the answer: it says whether it worked.",
  inputSchema: {
    type: "object",
    properties: { command: { type: "string", enum: cardCommands().map(c => c.name) }, text: { type: "string" } },
    required: ["command"],
  },
};
const RECALL = {
  name: "recall",
  description: "Search the user's own saved history on this PC: finished tasks, notes, morning briefs, wrap-ups, pinned clipboard items, learning notes and decisions. Give a few words as query (every word must match the start of a word). kind keeps one kind; since (YYYY-MM-DD) keeps that day and later. No query lists the newest entries. Read-only.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string" },
      kind: { type: "string", enum: KINDS },
      since: { type: "string", pattern: DAY_PATTERN },
    },
  },
};
const WANTED = new Set(String(process.env.JARVIS_TOOLS || "").split(",")); // set by claude-chat.js; unset means no tools at all
const TOOLS = [COMMAND, RECALL].filter(t => WANTED.has(t.name));

const send = message => process.stdout.write(JSON.stringify(message) + "\n");
const say = (id, text, isError = false) => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } });

async function recall({ query, kind, since } = {}) {
  const sent = await fetch(`${BASE}/api/memory/recall`, {
    method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: typeof query === "string" ? query : "", kind, since }),
  });
  const answer = await sent.json().catch(() => ({}));
  return sent.ok ? { text: String(answer.text || "") } : { failed: true, text: `Refused: ${answer.error || sent.status}` };
}

async function runCommand({ command, text } = {}) {
  const arg = commandInfo(command)?.arg;
  const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
  const sent = await fetch(`${BASE}/api/commands`, { method: "POST", headers, body: JSON.stringify({ command, args: arg && text ? { [arg]: text } : {} }) });
  const answer = await sent.json().catch(() => ({}));
  if (sent.status !== 202) return { failed: true, text: `Refused: ${answer.error || sent.status}` };

  let last = { status: answer.status, note: "" };
  for (let i = 0; i < POLL_TRIES && STILL_GOING.has(last.status); i++) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    const reply = await fetch(`${BASE}/api/commands/${answer.id}`, { headers: { Authorization: headers.Authorization } }).catch(() => null);
    if (reply?.ok) last = await reply.json();
  }
  if (STILL_GOING.has(last.status)) return { failed: true, text: "The dashboard didn't answer. It may still run." };
  if (last.status === "done") return { text: `Done: ${last.note}` };
  return { failed: last.status !== "waiting", text: ANSWERS[last.status] || `Failed: ${last.note || last.status}` };
}

readline.createInterface({ input: process.stdin }).on("line", async line => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === "initialize") {
    send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "jarvis", version: "1.0.0" } } });
  } else if (m.method === "tools/list") {
    send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
  } else if (m.method === "tools/call") {
    const tool = TOOLS.find(t => t.name === m.params?.name);
    if (!tool) return say(m.id, "No such tool.", true);
    const run = tool === RECALL ? recall : runCommand;
    const result = await run(m.params.arguments).catch(() => ({ failed: true, text: "Couldn't reach the dashboard." }));
    say(m.id, result.text, !!result.failed);
  } else if (m.id !== undefined) {
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Unknown method" } });
  }
});
