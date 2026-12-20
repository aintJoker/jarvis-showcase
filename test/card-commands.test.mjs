// The Claude card's command tool: what a chat has read decides whether its commands need a click.
// The real command layer and the real tool server, with a stand-in for the helper's routes and no Claude.
import "./browser-stubs.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createCardGuard } = require("../claude-card-guard.js");
const { createCommandLayer } = require("../commands.js");
const MCP = fileURLToPath(new URL("../jarvis-mcp.js", import.meta.url));

const GMAIL = "mcp__claude_ai_Gmail__search_threads", SPOTIFY = "mcp__claude_ai_Spotify__search", JARVIS = "mcp__jarvis__command";
const bearer = entry => `Bearer ${entry.token}`;

// ---- what makes a chat tainted ----
test("a new chat is clean, and stays clean through its own commands", () => {
  const guard = createCardGuard(), entry = guard.open();
  guard.sawTool(entry, JARVIS);
  assert.equal(entry.tainted, false);
});

test("reading a connector taints the chat, and any connector added later too", () => {
  for (const tool of [GMAIL, "mcp__claude_ai_Google_Calendar__list_events", "mcp__claude_ai_Notion__notion-fetch", "mcp__claude_ai_Wispr_Flow__get_meeting", "mcp__claude_ai_Brand_New__read"]) {
    const guard = createCardGuard(), entry = guard.open();
    guard.sawTool(entry, tool);
    assert.equal(entry.tainted, true, tool);
  }
});

test("a chat stays tainted when it's resumed in a new session", () => {
  const guard = createCardGuard(), first = guard.open();
  guard.setChatId(first, "chat-1");
  guard.sawTool(first, GMAIL);
  guard.close(first);
  assert.equal(guard.open("chat-1").tainted, true);
});

test("a clean chat stays clean when it's resumed", () => {
  const guard = createCardGuard(), first = guard.open();
  guard.setChatId(first, "chat-1");
  assert.equal(guard.open("chat-1").tainted, false);
});

test("a resumed chat nobody remembers counts as tainted: the helper may have restarted", () => {
  assert.equal(createCardGuard().open("never-seen").tainted, true);
});

test("taint follows the chat when resuming gives it a new id", () => {
  const guard = createCardGuard(), first = guard.open();
  guard.setChatId(first, "chat-1");
  guard.sawTool(first, GMAIL);
  const second = guard.open("chat-1");
  guard.setChatId(second, "chat-2");
  assert.equal(guard.open("chat-2").tainted, true);
});

test("a recall that brought back outside text taints the chat and holds music, and it's remembered", () => {
  const guard = createCardGuard(), entry = guard.open();
  guard.setChatId(entry, "chat-m");
  guard.sawTool(entry, "mcp__jarvis__recall");
  assert.equal(entry.tainted, false, "the recall tool itself is ours");
  guard.sawOutsideText(entry);
  assert.equal(entry.tainted, true);
  assert.equal(entry.holdMusic, true);
  assert.equal(guard.open("chat-m").tainted, true);
});

// ---- the token ----
test("a token only works while its session is answering", () => {
  const guard = createCardGuard(), entry = guard.open();
  assert.equal(guard.forHeader(bearer(entry)), null, "not answering yet");
  guard.setAnswering(entry, true);
  assert.equal(guard.forHeader(bearer(entry)), entry);
  guard.setAnswering(entry, false);
  assert.equal(guard.forHeader(bearer(entry)), null, "answer finished");
});

test("a closed session's token, a wrong one and nonsense are all refused", () => {
  const guard = createCardGuard(), entry = guard.open();
  guard.setAnswering(entry, true);
  for (const header of [undefined, "", "Bearer nope", `Bearer ${"0".repeat(64)}`, entry.token, 42]) {
    assert.equal(guard.forHeader(header), null, String(header));
  }
  guard.close(entry);
  assert.equal(guard.forHeader(bearer(entry)), null, "closed");
});

// ---- the command layer ----
let layer, events;
function fakeStream() {
  events = [];
  const res = { writableEnded: false, destroyed: false, writeHead() {}, end() {}, write(text) {
    const type = /^event: (.+)$/m.exec(text)?.[1], data = /^data: (.+)$/m.exec(text)?.[1];
    if (type) events.push({ type, data: JSON.parse(data) });
  } };
  layer.attach({ on() {} }, res);
}
beforeEach(() => {
  layer = createCommandLayer({ keyFile: path.join(os.tmpdir(), "unused"), keepaliveMs: 0 });
  fakeStream();
});
const sent = () => events.filter(e => e.type === "command").at(-1).data;

test("a clean chat's command goes out as an ordinary one from CLAUDE", () => {
  assert.equal(layer.submit({ command: "task.add", args: { name: "x" } }, { tainted: false }).code, 202);
  assert.equal(sent().source, "CLAUDE");
  assert.equal(sent().confirm, undefined);
});

test("a tainted chat's command goes out needing a click", () => {
  layer.submit({ command: "task.add", args: { name: "x" } }, { tainted: true });
  assert.equal(sent().confirm, true);
});

test("a body can't talk its way out of the click or pose as another source", () => {
  layer.submit({ command: "task.add", args: { name: "x" }, confirm: false, source: "CODE" }, { tainted: true });
  assert.equal(sent().confirm, true);
  assert.equal(sent().source, "CLAUDE");
});

test("the key's programs aren't affected", () => {
  layer.submit({ command: "task.add", args: { name: "x" } });
  assert.equal(sent().source, "CODE");
  assert.equal(sent().confirm, undefined);
});

test("the card can't reach music through the tool, or anything off the list", () => {
  for (const command of ["music.next", "music.toggle", "open.file", "__proto__"]) {
    assert.equal(layer.submit({ command }, { tainted: false }).code, 400, command);
  }
  assert.equal(layer.submit({ command: "music.next" }).code, 202, "the key still can");
});

// ---- the page ----
const posts = [];
globalThis.fetch = async (url, options) => { posts.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({}) }; };
const page = await import("../public/core/commands.js");
const { state } = await import("../public/core/store.js");
const { registerTaskCommands } = await import("../public/core/task-commands.js");
registerTaskCommands();

test("in the page, confirm turns a safe command into a click", async () => {
  page.resetCommandsForTest();
  state.tasks = [];
  await page.receiveCommand({ id: "a", name: "task.add", args: { name: "From a mail" }, source: "CLAUDE", confirm: true });
  assert.equal(state.tasks.length, 0, "nothing ran yet");
  assert.equal(page.getWaiting().length, 1);
  assert.equal(page.getWaiting()[0].confirm, true);
  await page.approve("a", Date.now() + page.ARM_MS + 1);
  assert.deepEqual(state.tasks.map(t => t.name), ["From a mail"]);
});

test("a command started in the page runs without telling the helper", async () => {
  page.resetCommandsForTest();
  state.tasks = [];
  posts.length = 0;
  await page.receiveCommand({ name: "task.add", args: { name: "Spoken" }, source: "VOICE" });
  assert.deepEqual(state.tasks.map(t => t.name), ["Spoken"]);
  assert.equal(page.getLog()[0].source, "VOICE");
  assert.equal(posts.length, 0);
});

test("by voice, deleting still waits for a click", async () => {
  page.resetCommandsForTest();
  state.tasks = [{ id: 1, name: "Dentist", pomos: 0, done: false, subs: [] }];
  await page.receiveCommand({ name: "task.remove", args: { name: "Dentist" }, source: "VOICE" });
  assert.equal(state.tasks.length, 1);
  assert.equal(page.getWaiting().length, 1);
});

// ---- the tool server, as Claude Code talks to it ----
function toolServer(answers) {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", d => { body += d; });
    req.on("end", () => {
      answers.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) });
      const [code, reply] = req.method === "POST" ? answers.post : answers.status;
      res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function callTool(answers, args, { name = "command", tools = "command" } = {}) {
  answers.seen = [];
  const server = await toolServer(answers);
  const env = { ...process.env, FOCUS_TIMER_PORT: String(server.address().port), JARVIS_CARD_TOKEN: "tok" };
  if (tools === null) delete env.JARVIS_TOOLS; else env.JARVIS_TOOLS = tools;
  const child = spawn(process.execPath, [MCP], { env, stdio: ["pipe", "pipe", "ignore"] });
  const replies = [];
  const got = new Promise(resolve => {
    let buffer = "";
    child.stdout.on("data", d => {
      buffer += d;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        replies.push(JSON.parse(buffer.slice(0, end)));
        buffer = buffer.slice(end + 1);
        if (replies.length === 3) resolve();
      }
    });
  });
  const send = m => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  send({ id: 2, method: "tools/list" });
  send({ id: 3, method: "tools/call", params: { name, arguments: args } });
  await got;
  child.kill();
  server.close();
  return { list: replies.find(r => r.id === 2).result.tools, result: replies.find(r => r.id === 3).result, seen: answers.seen };
}

test("the tool lists tasks and the timer but not music, and sends with the session's token", async () => {
  const { list, result, seen } = await callTool({ post: [202, { id: "id1", status: "queued" }], status: [200, { status: "done", note: "Task added" }] }, { command: "task.add", text: "Ring" });
  const names = list[0].inputSchema.properties.command.enum;
  assert.ok(names.includes("task.add") && names.includes("timer.start"));
  assert.ok(!names.some(n => n.startsWith("music.")));
  assert.equal(seen[0].auth, "Bearer tok");
  assert.deepEqual(seen[0].body, { command: "task.add", args: { name: "Ring" } });
  assert.match(result.content[0].text, /Done: Task added/);
  assert.equal(result.isError, false);
});

test("Claude hears a failure, so it can ask you which one", async () => {
  const { result } = await callTool({ post: [202, { id: "id1", status: "queued" }], status: [200, { status: "failed", note: "Several tasks match “call”." }] }, { command: "task.done", text: "call" });
  assert.match(result.content[0].text, /Several tasks match/);
  assert.equal(result.isError, true);
});

test("Claude is told a waiting command isn't done", async () => {
  const { result } = await callTool({ post: [202, { id: "id1", status: "queued" }], status: [200, { status: "waiting", note: "" }] }, { command: "task.add", text: "x" });
  assert.match(result.content[0].text, /NOT DONE YET/);
});

test("a refusal from the helper reaches Claude", async () => {
  const { result } = await callTool({ post: [400, { error: "The Claude card can't use that command" }], status: [200, {}] }, { command: "music.next" });
  assert.match(result.content[0].text, /can't use that command/);
  assert.equal(result.isError, true);
});

test("recall is only listed when the session has it, and asks the recall route with the token", async () => {
  const { list, result, seen } = await callTool({ post: [200, { text: "<memory>\n1 found\n</memory>" }], status: [200, {}] }, { query: "mail", kind: "decision" }, { name: "recall", tools: "command,recall" });
  assert.deepEqual(list.map(t => t.name), ["command", "recall"]);
  assert.equal(seen[0].url, "/api/memory/recall");
  assert.equal(seen[0].auth, "Bearer tok");
  assert.deepEqual(seen[0].body, { query: "mail", kind: "decision" });
  assert.match(result.content[0].text, /^<memory>/);
  const only = await callTool({ post: [200, { text: "" }], status: [200, {}] }, {}, { name: "recall", tools: "command" });
  assert.deepEqual(only.list.map(t => t.name), ["command"]);
  assert.equal(only.result.isError, true, "a tool the session doesn't have can't be called");
  assert.equal(only.seen.length, 0);
});

test("without JARVIS_TOOLS the server offers no tools at all: it fails closed", async () => {
  const { list, result, seen } = await callTool({ post: [202, { id: "id1", status: "queued" }], status: [200, { status: "done", note: "ok" }] }, { command: "timer.pause" }, { tools: null });
  assert.deepEqual(list, []);
  assert.equal(result.isError, true);
  assert.equal(seen.length, 0, "nothing reached the helper");
});

test("the card never names a key file: the tool runs on its token alone", () => {
  assert.ok(!fs.readFileSync(MCP, "utf8").includes("command-key"));
});

// ---- found in the security review ----
test("two spoken deletes each keep their own OK: pressing one never deletes the other", async () => {
  page.resetCommandsForTest();
  state.tasks = ["Task A", "Task B"].map((name, i) => ({ id: i + 1, name, pomos: 0, done: false, subs: [] }));
  await page.receiveCommand({ name: "task.remove", args: { name: "Task A" }, source: "VOICE" });
  await page.receiveCommand({ name: "task.remove", args: { name: "Task B" }, source: "VOICE" });
  const [, cardB] = page.getWaiting();
  assert.notEqual(cardB.id, page.getWaiting()[0].id);
  await page.approve(cardB.id, Date.now() + page.ARM_MS + 1);
  assert.deepEqual(state.tasks.map(t => t.name), ["Task A"]);
  await page.cancel(page.getWaiting()[0].id);
  assert.deepEqual(state.tasks.map(t => t.name), ["Task A"]);
  assert.equal(page.getWaiting().length, 0);
});

test("Spotify's results make commands wait, because strangers name playlists, but music still plays", () => {
  const guard = createCardGuard(), entry = guard.open();
  guard.sawTool(entry, SPOTIFY);
  assert.equal(entry.tainted, true);
  assert.equal(entry.holdMusic, false);
});

test("reading a connector holds music as well as commands", () => {
  const guard = createCardGuard(), entry = guard.open();
  guard.sawTool(entry, GMAIL);
  assert.equal(entry.tainted, true);
  assert.equal(entry.holdMusic, true);
});

test("both rules survive resuming, and an unknown chat gets both", () => {
  const guard = createCardGuard(), first = guard.open();
  guard.setChatId(first, "chat-1");
  guard.sawTool(first, SPOTIFY);
  const resumed = guard.open("chat-1");
  assert.equal(resumed.tainted, true);
  assert.equal(resumed.holdMusic, false);
  const unknown = guard.open("never-seen");
  assert.equal(unknown.tainted, true);
  assert.equal(unknown.holdMusic, true);
});

// ---- outside the app ----
const { findLink, registerSystemCommands } = await import("../public/core/system-commands.js");
registerSystemCommands();
const LINKS = [{ name: "ClaudeProject", target: "C:\Users\me\ClaudeProject" }, { name: "Gmail", target: "https://mail.google.com" }, { name: "Google Drive", target: "https://drive.google.com" }, { name: "Google Maps", target: "https://maps.google.com" }];

test("a link is found by its name, a part of it, or without the word folder", () => {
  assert.equal(findLink("gmail", LINKS).name, "Gmail");
  assert.equal(findLink("project", LINKS).name, "ClaudeProject");
  assert.equal(findLink("project folder", LINKS).name, "ClaudeProject");
  assert.equal(findLink("google drive", LINKS).name, "Google Drive");
});

test("a stray word can't open a link by being part of its name", () => {
  const links = [{ name: "Backup", target: "C:\\backup.bat" }, { name: "Bedtime", target: "C:\\bedtime.exe" }];
  for (const said of ["up", "bed", "back", "bedtime story", "time"]) assert.equal(findLink(said, links), null, said);
  assert.equal(findLink("BACKUP", links).name, "Backup");
  assert.equal(findLink("ClaudeProject", LINKS).name, "ClaudeProject");
  assert.equal(findLink("claude project", LINKS).name, "ClaudeProject");
});

test("no link or several is never a guess", () => {
  assert.equal(findLink("google", LINKS), null);
  assert.equal(findLink("steam", LINKS), null);
  assert.equal(findLink("", []), null);
});

test("opening goes to the link's own target, whatever the words said", async () => {
  page.resetCommandsForTest();
  state.links = LINKS;
  posts.length = 0;
  await page.receiveCommand({ name: "link.open", args: { name: "gmail" }, source: "VOICE" });
  assert.deepEqual(posts.map(p => [p.url, p.body.target]), [["/api/open", "https://mail.google.com"]]);
  assert.deepEqual(page.getLog()[0].command, { name: "link.open", args: { name: "gmail" } });
});

test("a path or a web address can't be opened: it's only a name to look up", async () => {
  page.resetCommandsForTest();
  state.links = LINKS;
  posts.length = 0;
  for (const name of ["C:\Windows\System32\cmd.exe", "https://evil.example"]) await page.receiveCommand({ name: "link.open", args: { name }, source: "CODE" });
  assert.equal(posts.length, 0);
  assert.equal(page.getLog()[0].no, true);
});

test("after reading outside text, opening a link waits for a click too", async () => {
  page.resetCommandsForTest();
  state.links = LINKS;
  posts.length = 0;
  await page.receiveCommand({ id: "x", name: "link.open", args: { name: "gmail" }, source: "CLAUDE", confirm: true });
  assert.deepEqual(posts.filter(p => p.url === "/api/open"), []);
  assert.equal(page.getWaiting().length, 1);
});

test("locking only runs after the click", async () => {
  page.resetCommandsForTest();
  posts.length = 0;
  await page.receiveCommand({ name: "pc.lock", args: {}, source: "VOICE" });
  assert.equal(posts.length, 0);
  await page.approve(page.getWaiting()[0].id, Date.now() + page.ARM_MS + 1);
  assert.deepEqual(posts.map(p => p.url), ["/api/lock-pc"]);
});

test("the volume presses only the volume", async () => {
  page.resetCommandsForTest();
  posts.length = 0;
  for (const name of ["volume.up", "volume.down", "volume.mute"]) await page.receiveCommand({ name, args: {}, source: "VOICE" });
  assert.deepEqual(posts.map(p => [p.url, p.body.command]), [["/api/now-playing", "volumeup"], ["/api/now-playing", "volumedown"], ["/api/now-playing", "mute"]]);
});
