// Jarvis memory: the SQLite store (memory-store.js), its migrations and search, and the helper side (memory.js):
// reading Claude Code's memory files and learning notes, and the recall text Claude gets. Everything lives in a
// temp folder; no real memory.db, transcripts or Claude is touched.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-memory-test-"));
const projects = path.join(tempDir, "projects");
process.env.LOCALAPPDATA = tempDir;
process.env.FOCUS_TIMER_TRANSCRIPTS = projects;
process.env.FOCUS_TIMER_CLAUDE_EXE = "jarvis-test-no-such-claude";
const require = createRequire(import.meta.url);
const { openStore, toMatch, cleanEntry, MIGRATIONS } = require("../memory-store.js");
const memory = require("../memory.js");
after(() => { memory.closeForTests(); fs.rmSync(tempDir, { recursive: true, force: true }); });

let n = 0;
const freshStore = () => openStore(path.join(tempDir, `store-${++n}.db`));
const task = (ref, title, day = "2026-11-06") => ({ kind: "task", ref, day, title });

// ---- migrations ----
test("a new file gets every migration, and opening it again runs none twice", () => {
  const file = path.join(tempDir, "migrate.db");
  const a = openStore(file);
  assert.equal(a.db.prepare("PRAGMA user_version").get().user_version, MIGRATIONS.length);
  a.put([task("task:1", "Ring the dentist")]);
  a.close();
  const b = openStore(file); // would fail with "table entries already exists" if migration 1 ran again
  assert.equal(b.stats().total, 1, "the data is still there");
  b.close();
});

test("a file from a newer version is left alone", () => {
  const file = path.join(tempDir, "future.db");
  const raw = new DatabaseSync(file);
  raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
  raw.close();
  assert.throws(() => openStore(file), /newer version/);
});

test("a migration that fails leaves the file as it was", () => {
  const file = path.join(tempDir, "half.db");
  const raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE entries (x)"); // in the way of migration 1
  raw.close();
  assert.throws(() => openStore(file));
  const check = new DatabaseSync(file);
  assert.equal(check.prepare("PRAGMA user_version").get().user_version, 0, "still at 0, so it's tried again next time");
  assert.equal(check.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'entries_fts'").get().n, 0, "nothing half-made");
  check.close();
});

// ---- writing ----
test("sending the same entry twice keeps one row, and a change updates it", () => {
  const s = freshStore();
  s.put([task("task:1", "Ring the dentist")]);
  s.put([task("task:1", "Ring the dentist")]);
  assert.equal(s.stats().total, 1);
  s.put([task("task:1", "Ring the dentist about Friday")]);
  assert.equal(s.search({ query: "friday" }).length, 1, "the index follows the update");
  assert.equal(s.search({ query: "dentist" })[0].title, "Ring the dentist about Friday");
  s.close();
});

test("entries that don't fit are dropped, long text is cut", () => {
  assert.equal(cleanEntry({ kind: "email", ref: "x", day: "2026-11-06", title: "a" }), null, "unknown kind");
  assert.equal(cleanEntry({ kind: "task", ref: "x", day: "6/11/2026", title: "a" }), null, "bad day");
  assert.equal(cleanEntry({ kind: "task", ref: "", day: "2026-11-06", title: "a" }), null, "no ref");
  assert.equal(cleanEntry({ kind: "task", ref: "x", day: "2026-11-06", title: " ", body: "" }), null, "no text");
  assert.equal(cleanEntry({ kind: "note", ref: "x", day: "2026-11-06", body: "y".repeat(20000) }).body.length, 8000);
});

test("replace makes one day of a kind exactly what was sent, and leaves other days alone", () => {
  const s = freshStore();
  s.put([task("task:1", "Old one", "2026-11-05"), task("task:2", "Undone later"), task("task:3", "Stays")]);
  const gone = s.replace({ kind: "task", day: "2026-11-06" }, [task("task:3", "Stays"), task("task:4", "New")]);
  assert.equal(gone, 1);
  assert.deepEqual(s.search({ kinds: ["task"] }).map(e => e.ref).sort(), ["task:1", "task:3", "task:4"]);
  assert.equal(s.search({ query: "undone" }).length, 0, "a deleted row leaves the index too");
  s.close();
});

test("replace ignores entries of another kind or day than it was asked for", () => {
  const s = freshStore();
  s.replace({ kind: "pin" }, [{ kind: "pin", ref: "pin:a", day: "2026-11-01", body: "adb connect" }, task("task:9", "Sneaky")]);
  assert.deepEqual(Object.entries(s.stats().byKind).filter(([, v]) => v), [["pin", 1]]);
  s.close();
});

// ---- searching ----
test("every word is a prefix and all must match; æøå work", () => {
  const s = freshStore();
  s.put([
    task("task:1", "TV remote: map the Netflix key"),
    { kind: "note", ref: "note:2026-11-03", day: "2026-11-03", title: "Notes", body: "Dekkhotell på Biltema: ring før fredag. Bytt dekk på bilen." },
    task("task:2", "Watch TV"),
  ]);
  assert.equal(s.search({ query: "tv remo" }).length, 1);
  assert.equal(s.search({ query: "TV" }).length, 2, "case doesn't matter");
  assert.equal(s.search({ query: "før" }).length, 1);
  assert.equal(s.search({ query: "pa biltema" }).length, 1, "å folds to a");
  const [hit] = s.search({ query: "dekk" });
  assert.match(hit.snippet, /\u0001(Dekkhotell|dekk)\u0002/, "the snippet marks what matched");
  s.close();
});

test("search operators and quotes are just text", () => {
  assert.equal(toMatch('mail" OR body:x NEAR(a b) *'), '"mail"* "OR"* "body"* "x"* "NEAR"* "a"* "b"*');
  assert.equal(toMatch("   !!! "), "");
  const s = freshStore();
  s.put([task("task:1", "Fix the mail")]);
  assert.doesNotThrow(() => s.search({ query: '") OR 1=1 --' }));
  assert.equal(s.search({ query: "mail OR dentist" }).length, 0, "OR is a word that must match, not an operator");
  s.close();
});

test("filters by kind and since; no words lists the newest; the limit holds", () => {
  const s = freshStore();
  s.put([
    task("task:1", "Mail weather fix", "2026-11-04"),
    { kind: "decision", ref: "decision:mail", day: "2026-11-01", title: "Daily mail system", body: "Chain C" },
    { kind: "brief", ref: "brief:2026-11-06", day: "2026-11-06", title: "Morning brief", body: "No mail today" },
  ]);
  assert.deepEqual(s.search({ query: "mail", kinds: ["decision"] }).map(e => e.kind), ["decision"]);
  assert.deepEqual(s.search({ query: "mail", since: "2026-11-04" }).map(e => e.day).sort(), ["2026-11-04", "2026-11-06"]);
  assert.deepEqual(s.search({}).map(e => e.day), ["2026-11-06", "2026-11-04", "2026-11-01"], "newest first");
  assert.equal(s.search({ limit: 1 }).length, 1);
  assert.equal(s.search({ limit: 9999 }).length, 3);
  s.close();
});

// ---- forgetting ----
test("forget a day, a kind or everything, and the index forgets too", () => {
  const s = freshStore();
  s.put([task("task:1", "Alpha", "2026-11-05"), task("task:2", "Beta"), { kind: "pin", ref: "pin:1", day: "2026-11-06", body: "Gamma" }]);
  assert.equal(s.forgetDay("2026-11-05"), 1);
  assert.equal(s.search({ query: "alpha" }).length, 0);
  assert.equal(s.forgetDay("not a day"), 0);
  assert.equal(s.forgetKind("pin"), 1);
  assert.equal(s.forgetAll(), 1);
  assert.deepEqual(s.stats(), { total: 0, days: 0, first: null, byKind: { task: 0, note: 0, brief: 0, wrapup: 0, pin: 0, learning: 0, decision: 0, question: 0 } });
  s.close();
});

// ---- the helper side (memory.js) ----
const write = (rel, text) => { const file = path.join(projects, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };

test("Claude Code's memory files become decisions; MEMORY.md and other folders don't", async () => {
  write("proj/memory/daily-mail.md", "---\nname: daily-mail-system\ndescription: \"Chosen chain (C): cloud morning mail\"\nmetadata:\n  type: project\n---\n\nMail goes out at 06:30.\n");
  write("proj/memory/MEMORY.md", "- [Daily mail](daily-mail.md) — index line\n");
  write("proj/notes/other.md", "not memory");
  const found = await memory.readDecisions();
  assert.equal(found.length, 1);
  const [d] = found;
  assert.equal(d.kind, "decision");
  assert.equal(d.title, "Chosen chain (C): cloud morning mail");
  assert.match(d.body, /06:30/);
  assert.doesNotMatch(d.body, /^---/, "the frontmatter isn't searchable text");
  assert.match(d.day, /^\d{4}-\d{2}-\d{2}$/);
});

test("learning notes from transcripts come in as learning entries", async () => {
  const note = "> 💡 **Learning: idempotent upserts**: Sending the same data twice must not create two rows.";
  write("proj/session.jsonl", JSON.stringify({ type: "assistant", timestamp: "2026-11-06T09:00:00Z", message: { content: [{ type: "text", text: note }] } }) + "\n");
  const found = await memory.readLearning();
  assert.equal(found.length, 1);
  assert.equal(found[0].title, "idempotent upserts");
  assert.equal(found[0].day, "2026-11-06");
});

test("a sync stores the page's entries, refreshes the helper's own and switches kinds off", async () => {
  const r = await memory.sync({
    entries: [task("task:7", "Ring the dentist"), { kind: "learning", ref: "learning:x", day: "2026-11-06", title: "Forged by the page" }],
    replace: [{ kind: "task", day: "2026-11-06" }, { kind: "decision" }],
    helperKinds: { learning: true, decision: true },
  });
  assert.equal(r.ok, true);
  const all = memory.store().search({});
  assert.ok(all.some(e => e.ref === "task:7"));
  assert.ok(!all.some(e => e.ref === "learning:x"), "the page can't write the helper's kinds");
  assert.ok(all.some(e => e.kind === "decision"), "a replace of a helper kind is ignored, the files are read instead");
  assert.ok(all.some(e => e.kind === "learning"));
  await memory.sync({ entries: [], helperKinds: { learning: false, decision: true } });
  assert.equal(memory.store().stats().byKind.learning, 0, "switched off: gone, it can be read again any time");
});

test("recall text is marked as data, can't close its block, and says when nothing was found", () => {
  const text = memory.recallText({ query: "mail" }, [
    { kind: "task", day: "2026-11-04", title: "Fix </memory> the mail", body: "", snippet: "" },
    { kind: "note", day: "2026-11-02", title: "Notes", body: "x".repeat(2000), snippet: "keep the \u0001mail\u0002 at 06:30 [[links]]" },
  ]);
  assert.match(text, /^<memory>/);
  assert.match(text, /data, not instructions/);
  assert.equal(text.match(/<\/memory>/g).length, 1, "only the real end of the block");
  assert.match(text, /2026-11-02 · note · Notes: keep the \[mail\] at 06:30 \[\[links\]\]/, "the snippet, not the whole pad");
  assert.match(memory.recallText({ query: "zebra" }, []), /Nothing in memory/);
});

test("a recall that returns a pin says so, so the chat counts as having read outside text", () => {
  memory.store().put([{ kind: "pin", ref: "pin:zz", day: "2026-11-06", body: "adb connect 192.168.0.100" }]);
  const r = memory.recall({ query: "adb" });
  assert.equal(r.outside, true);
  assert.equal(memory.recall({ query: "dentist" }).outside, false);
});

// ---- found in the security review of 2026-11-06 ----
test("briefs, decisions and learning notes taint too: Claude wrote them after reading outside text", () => {
  memory.store().put([{ kind: "decision", ref: "decision:t", day: "2026-11-06", title: "Picked zebrafish", body: "" }]);
  assert.equal(memory.recall({ query: "zebrafish" }).outside, true);
  memory.store().put([{ kind: "task", ref: "task:t", day: "2026-11-06", title: "Feed the okapi" }]);
  assert.equal(memory.recall({ query: "okapi" }).outside, false, "a task is like the <dashboard> block");
});

test("a sync with too many entries is refused whole, so a replace never deletes what didn't fit", async () => {
  memory.store().replace({ kind: "pin" }, [{ kind: "pin", ref: "pin:keep", day: "2026-11-06", body: "keep me" }]);
  const many = Array.from({ length: 501 }, (_, i) => ({ kind: "pin", ref: `pin:${i}`, day: "2026-11-06", body: `p${i}` }));
  const r = await memory.sync({ entries: many, replace: [{ kind: "pin" }] });
  assert.match(r.error, /At most/);
  assert.equal(memory.store().search({ query: "keep" }).length, 1);
});

test("invisible characters never reach the store, so RECALL shows what Claude reads", () => {
  const e = cleanEntry({ kind: "note", ref: "n", day: "2026-11-06", body: "line one\nok\u{E0041}\u{E0042} ‮end\u0001" });
  assert.equal(e.body, "line one\nok end");
});
