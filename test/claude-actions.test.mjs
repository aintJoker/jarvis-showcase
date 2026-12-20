// What Claude proposes reaches the page as text it wrote, possibly steered by an email it read, so it's held to strict rules.
import "./browser-stubs.mjs";
import test from "node:test";
import assert from "node:assert/strict";

const { parseAnswer, plainText, readStream, runMusic } = await import("../public/widgets/claude-actions.js");

const block = json => "```focus-action\n" + json + "\n```";

test("parseAnswer separates text from actions, in order", () => {
  const parts = parseAnswer(`Before.\n${block('{"kind":"event","title":"Lunch"}')}\nAfter.`);
  assert.deepEqual(parts.map(p => p.type), ["md", "action", "md"]);
  assert.equal(parts[1].action.title, "Lunch");
});

test("parseAnswer drops a malformed action instead of failing the answer", () => {
  const parts = parseAnswer(`Text.\n${block("{not json")}`);
  assert.deepEqual(parts.map(p => p.type), ["md"]);
});

test("parseAnswer ignores a block with no kind", () => {
  assert.equal(parseAnswer(block('{"title":"No kind"}')).length, 0);
});

test("a block still streaming in stays hidden", () => {
  assert.equal(plainText('Working on it\n```focus-action\n{"kind":"ev'), "Working on it");
});

test("readStream delivers events split across chunks, and skips bad lines", async () => {
  const bytes = new TextEncoder().encode('{"type":"text","text":"blåbær"}\nnot json\n{"type":"done"}\n');
  const body = new ReadableStream({
    start(c) { // cut in the middle of the two-byte "å": decoding each chunk on its own would garble it
      const cut = bytes.indexOf(0xc3) + 1;
      c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close();
    },
  });
  const events = [];
  await readStream({ body }, e => events.push(e));
  assert.deepEqual(events, [{ type: "text", text: "blåbær" }, { type: "done" }]);
});

test("runMusic refuses anything that isn't a Spotify command, without calling the helper", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  for (const a of [
    { command: "open", uri: "https://evil.example/" },
    { command: "open", uri: "C:\\Windows\\System32\\calc.exe" },
    { command: "open", uri: "spotify:track:abc; calc" },
    { command: "delete-everything" },
  ]) assert.equal((await runMusic(a)).state, "failed", JSON.stringify(a));
  assert.equal(fetch.mock.callCount(), 0);
});

test("runMusic sends real Spotify commands to the right place", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  assert.equal((await runMusic({ command: "next" })).state, "done");
  assert.equal((await runMusic({ command: "open", uri: "spotify:track:abc123" })).state, "done");
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), ["/api/now-playing", "/api/open"]);
});
