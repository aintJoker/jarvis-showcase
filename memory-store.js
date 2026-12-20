// Jarvis memory's database: one SQLite file (%LOCALAPPDATA%\FocusTimer\memory.db) with a full-text index, through
// Node's built-in node:sqlite (no packages, nothing native for Smart App Control to block). No HTTP in here, so the
// tests can open a store in a temp folder and poke it directly. memory.js puts the helper's routes on top.
//
// One table, `entries`: one row per thing worth remembering (a finished task, a day's notes, a brief...).
// `UNIQUE (kind, ref)` is what makes syncing safe to repeat: sending the same task twice updates its row (an
// "upsert") instead of adding a second one. `entries_fts` is an FTS5 index over the title and body; it keeps no
// copy of the text ("external content") and three triggers keep it in step with every insert, update and delete.
const { DatabaseSync } = require("node:sqlite");
const { KINDS, DAY_PATTERN } = require("./public/core/memory-kinds.js"); // the one list of kinds, shared with the page
const { stripInvisible } = require("./public/core/command-list.js");
const MAX_TITLE = 300;
const MAX_BODY = 8000;
const MAX_REF = 200;
const MAX_WORDS = 8;          // a search uses at most this many words
const MAX_LIMIT = 50;
const DAY = new RegExp(DAY_PATTERN);
// snippet() puts these around the matched words. Control characters can't be typed and are stripped from stored text
// so they never clash with real brackets (Claude Code's memory files are full of [[links]]).
const HIT_OPEN = "\u0001", HIT_CLOSE = "\u0002";

// Each migration runs once, in order, in its own transaction. PRAGMA user_version (a number SQLite keeps in the
// file's header) says how many have run. Never edit one that has shipped: add the next one instead.
const MIGRATIONS = [
  // 1: the entries table, its day index and the search index
  `CREATE TABLE entries (
     id    INTEGER PRIMARY KEY,
     kind  TEXT NOT NULL CHECK (kind IN (${KINDS.map(k => `'${k}'`).join(", ")})),
     ref   TEXT NOT NULL,
     day   TEXT NOT NULL,
     at    INTEGER NOT NULL,
     title TEXT NOT NULL DEFAULT '',
     body  TEXT NOT NULL DEFAULT '',
     UNIQUE (kind, ref)
   );
   CREATE INDEX entries_day ON entries (day);
   CREATE VIRTUAL TABLE entries_fts USING fts5 (
     title, body, content = 'entries', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
   );
   CREATE TRIGGER entries_ai AFTER INSERT ON entries BEGIN
     INSERT INTO entries_fts (rowid, title, body) VALUES (new.id, new.title, new.body);
   END;
   CREATE TRIGGER entries_ad AFTER DELETE ON entries BEGIN
     INSERT INTO entries_fts (entries_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
   END;
   CREATE TRIGGER entries_au AFTER UPDATE ON entries BEGIN
     INSERT INTO entries_fts (entries_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
     INSERT INTO entries_fts (rowid, title, body) VALUES (new.id, new.title, new.body);
   END;`,
];

function migrate(db) {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (version > MIGRATIONS.length) throw new Error(`memory.db is from a newer version (${version}); not touching it`);
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`); // inside the transaction: a failed migration leaves the old number
    });
  }
}

function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = fn(); db.exec("COMMIT"); return result; }
  catch (e) { db.exec("ROLLBACK"); throw e; }
}

// (with every other invisible character: Unicode tag letters would hide words from you in RECALL that Claude still reads)
const clip = (value, max) => stripInvisible(value ?? "").slice(0, max);

// A clean entry, or null for anything that doesn't fit (unknown kind, no ref, a day that isn't YYYY-MM-DD)
function cleanEntry(e, now = Date.now()) {
  if (!e || !KINDS.includes(e.kind) || !DAY.test(String(e.day))) return null;
  const ref = clip(e.ref, MAX_REF).trim();
  const title = clip(e.title, MAX_TITLE).trim(), body = clip(e.body, MAX_BODY).trim();
  if (!ref || (!title && !body)) return null;
  const at = Number.isFinite(Number(e.at)) && Number(e.at) > 0 ? Math.round(Number(e.at)) : now;
  return { kind: e.kind, ref, day: e.day, at, title, body };
}

// What you type, turned into an FTS5 query that can't be misread: each word becomes a quoted prefix term
// ("tv remo" → "tv"* "remo"*), all of which must match. Quotes, OR, NEAR, * and brackets are just text then.
function toMatch(text) {
  const words = String(text ?? "").normalize("NFC").match(/[\p{L}\p{N}]+/gu) || [];
  return words.slice(0, MAX_WORDS).map(w => `"${w}"*`).join(" ");
}

const WAL_LIMIT = 1024 * 1024, CHECKPOINT_MS = 60 * 60 * 1000;

function openStore(file) {
  const db = new DatabaseSync(file);
  // WAL: the real helper and a test copy may share it. The size limit and the hourly checkpoint keep the -wal file from
  // growing all day (it had reached 8× the database)
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA journal_size_limit = ${WAL_LIMIT};`);
  try { migrate(db); } catch (e) { db.close(); throw e; } // an open file can't be moved or deleted on Windows

  // On a conflict only a real change is written: an unchanged re-send doesn't touch the row (or the index), and
  // `at` stays when it was first seen
  const upsert = db.prepare(`INSERT INTO entries (kind, ref, day, at, title, body) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (kind, ref) DO UPDATE SET day = excluded.day, title = excluded.title, body = excluded.body
    WHERE day IS NOT excluded.day OR title IS NOT excluded.title OR body IS NOT excluded.body`);

  function put(entries) {
    const clean = (entries || []).map(e => cleanEntry(e)).filter(Boolean);
    transaction(db, () => { for (const e of clean) upsert.run(e.kind, e.ref, e.day, e.at, e.title, e.body); });
    return clean;
  }

  // Makes one kind (optionally one day of it) exactly `entries`: what's no longer there is deleted. For things
  // whose whole set the page knows, like today's finished tasks (an UNDO takes one back) or the pinned items.
  function replace({ kind, day }, entries) {
    if (!KINDS.includes(kind) || (day != null && !DAY.test(String(day)))) return 0;
    const clean = (entries || []).map(e => cleanEntry(e)).filter(e => e && e.kind === kind && (day == null || e.day === day));
    const keep = new Set(clean.map(e => e.ref));
    return transaction(db, () => {
      const rows = day == null ? db.prepare("SELECT id, ref FROM entries WHERE kind = ?").all(kind)
        : db.prepare("SELECT id, ref FROM entries WHERE kind = ? AND day = ?").all(kind, day);
      const drop = db.prepare("DELETE FROM entries WHERE id = ?");
      let gone = 0;
      for (const r of rows) if (!keep.has(r.ref)) { drop.run(r.id); gone++; }
      for (const e of clean) upsert.run(e.kind, e.ref, e.day, e.at, e.title, e.body);
      return gone;
    });
  }

  // Best matches first (bm25), or with no words the newest entries. kinds: a list to keep; since: a YYYY-MM-DD.
  function search({ query, kinds, since, limit = 20 } = {}) {
    const n = Math.max(1, Math.min(MAX_LIMIT, Math.round(Number(limit)) || 20));
    const where = [], args = [];
    const wanted = (kinds || []).filter(k => KINDS.includes(k));
    if (wanted.length) { where.push(`e.kind IN (${wanted.map(() => "?").join(", ")})`); args.push(...wanted); }
    if (since && DAY.test(String(since))) { where.push("e.day >= ?"); args.push(since); }
    const match = toMatch(query);
    if (!match) {
      const sql = `SELECT e.id, e.kind, e.ref, e.day, e.at, e.title, e.body, '' AS snippet FROM entries e
        ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY e.day DESC, e.at DESC LIMIT ?`;
      return db.prepare(sql).all(...args, n).map(plain);
    }
    // snippet(): the matching stretch of the body, the matched words between HIT_OPEN and HIT_CLOSE. Column 1 is the body.
    const sql = `SELECT e.id, e.kind, e.ref, e.day, e.at, e.title, e.body, snippet(entries_fts, 1, char(1), char(2), '…', 16) AS snippet
      FROM entries_fts JOIN entries e ON e.id = entries_fts.rowid
      WHERE entries_fts MATCH ? ${where.length ? "AND " + where.join(" AND ") : ""}
      ORDER BY bm25(entries_fts), e.day DESC LIMIT ?`;
    return db.prepare(sql).all(match, ...args, n).map(plain);
  }

  function forgetDay(day) {
    if (!DAY.test(String(day))) return 0;
    return Number(db.prepare("DELETE FROM entries WHERE day = ?").run(day).changes);
  }
  const forgetKind = kind => (KINDS.includes(kind) ? Number(db.prepare("DELETE FROM entries WHERE kind = ?").run(kind).changes) : 0);
  const forgetAll = () => Number(db.prepare("DELETE FROM entries").run().changes);

  function stats() {
    const byKind = Object.fromEntries(KINDS.map(k => [k, 0]));
    for (const r of db.prepare("SELECT kind, COUNT(*) AS n FROM entries GROUP BY kind").all()) byKind[r.kind] = Number(r.n);
    const { total, days, first } = db.prepare("SELECT COUNT(*) AS total, COUNT(DISTINCT day) AS days, MIN(day) AS first FROM entries").get();
    return { total: Number(total), days: Number(days), first: first || null, byKind };
  }

  const checkpoint = () => { try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* busy: the next hour */ } };
  const timer = setInterval(checkpoint, CHECKPOINT_MS);
  timer.unref();
  const close = () => { clearInterval(timer); checkpoint(); db.close(); };
  return { put, replace, search, forgetDay, forgetKind, forgetAll, stats, close, db };
}

const plain = row => ({ ...row, id: Number(row.id), at: Number(row.at) }); // node:sqlite rows have a null prototype

module.exports = { openStore, toMatch, cleanEntry, KINDS, MIGRATIONS, HIT_OPEN, HIT_CLOSE };
