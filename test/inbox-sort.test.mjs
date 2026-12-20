// Inbox sorting (inbox-sort.js): what gets labelled and archived is decided here from Claude's sorting and checked
// after. Stand-ins replace Claude, so no test reaches Gmail.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createInboxSort, clean, checkWrites, readCalls, summary, argsFor } = require("../inbox-sort.js");

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-inbox-")), "inbox.json");
const G = "mcp__claude_ai_Gmail__";
const use = (id, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name: G + name, input }] } });
const result = (id, text, isError = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: isError }] } });
const searchLines = ids => [use("s", "search_threads", {}), result("s", JSON.stringify({ threads: ids.map(id => ({ id })) }))];

test("clean keeps only threads the search returned, with a known kind, not sorted before", () => {
  const calls = readCalls(searchLines(["aaaaaaa1", "bbbbbbb2", "ccccccc3"]));
  const answer = 'Here: [{"id":"aaaaaaa1","kind":"ad"},{"id":"zzzzzzz9","kind":"need"},{"id":"bbbbbbb2","kind":"delete"},{"id":"ccccccc3","kind":"news"}]';
  assert.deepEqual(clean(answer, calls), [{ id: "aaaaaaa1", kind: "ad" }, { id: "ccccccc3", kind: "news" }]);
  assert.deepEqual(clean(answer, calls, new Set(["aaaaaaa1"])), [{ id: "ccccccc3", kind: "news" }]);
  assert.deepEqual(clean("no json", calls), []);
});

test("checkWrites: our labels, listed threads, and INBOX off only the newsletters and ads", () => {
  const sorted = [{ id: "t1", kind: "need" }, { id: "t2", kind: "ad" }];
  const ok = readCalls([use("1", "list_labels", {}), use("2", "create_label", { displayName: "Jarvis/Ads" }),
    use("3", "label_thread", { threadId: "t2", labelIds: ["Label_9"] }), use("4", "unlabel_thread", { threadId: "t2", labelIds: ["INBOX"] }), result("4", "{}")]);
  assert.deepEqual(checkWrites(ok, sorted), { problems: [], archived: ["t2"] });
  const bad = readCalls([use("1", "unlabel_thread", { threadId: "t1", labelIds: ["INBOX"] }), use("2", "label_thread", { threadId: "t9", labelIds: ["Label_1"] }),
    use("3", "label_thread", { threadId: "t1", labelIds: ["TRASH"] }), use("4", "create_label", { displayName: "Mine" }), use("5", "trash_thread", { threadId: "t1" })]);
  const r = checkWrites(bad, sorted);
  assert.equal(r.archived.length, 0, "a mail that needs you never counts as archived");
  assert.equal(r.problems.length, 5);
});

test("the receipt carries counts only", () => {
  assert.equal(summary([{ id: "a", kind: "need" }, { id: "b", kind: "bill" }, { id: "c", kind: "ad" }, { id: "d", kind: "news" }]),
    "Inbox sorted: 4 mails · 1 needs you · 1 bill · 2 out of the inbox");
});

test("the runs never get delete, trash, send or spam", () => {
  const a = argsFor("p", "i", ["list_labels", "create_label", "label_thread", "unlabel_thread"], 9);
  const allowed = a[a.indexOf("--allowedTools") + 1], denied = a[a.indexOf("--disallowedTools") + 1];
  for (const t of ["trash_thread", "send_message", "mark_thread_spam", "delete_label", "forward"]) {
    assert.doesNotMatch(allowed, new RegExp(t));
    assert.match(denied, new RegExp(G + t));
  }
  assert.match(denied, /Google_Calendar/);
});

test("the routine runs once per slot (07:00, 17:00) and keeps sorted threads from coming back", async () => {
  const file = tmp(); let now = new Date("2026-12-18T06:30:00"), sorts = 0;
  const sorted = [{ id: "t1", kind: "ad" }, { id: "t2", kind: "other" }];
  const make = () => createInboxSort({ file, now: () => now, sort: async handled => { sorts++; return sorted.filter(s => !handled.has(s.id)); },
    label: async () => ({ ok: true, archived: ["t1"] }) });
  let box = make();
  assert.deepEqual(await box.routine.plan(), [], "before 07:00");
  now = new Date("2026-12-18T07:10:00");
  const [a] = await box.routine.plan();
  assert.deepEqual(a.data.sorted, [{ id: "t1", kind: "ad" }], "'other' is left alone");
  assert.deepEqual(await box.routine.apply(a.data), { ok: true, undo: { ids: ["t1"] } });
  assert.deepEqual(await box.routine.plan(), [], "once per slot");
  now = new Date("2026-12-18T17:01:00");
  box = make();
  assert.deepEqual(await box.routine.plan(), [], "t1 is handled, t2 is 'other': nothing new");
  assert.equal(sorts, 2);
});
