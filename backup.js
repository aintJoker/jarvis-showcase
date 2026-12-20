// Backups of the dashboard's saved data (tasks, subtasks, notes, links, the Claude chat and settings,
// which all live in the window's localStorage). The page sends a copy every 30 minutes; one file per
// day in %LOCALAPPDATA%\FocusTimer\backups (YYYY-MM-DD.json), the last 14 days are kept. Restoring
// is done from the tray menu or the settings panel.
const fs = require("fs");
const path = require("path");
const { DATA_DIR, localDay } = require("./paths");

const DIR = path.join(DATA_DIR, "backups");
const KEEP_DAYS = 14;
const NAME = /^\d{4}-\d{2}-\d{2}(-before-restore)?$/; // also guards against path tricks in /api/backups/<name>
const today = () => localDay();

// Whether saved data holds anything worth keeping (a reset profile has none of these)
function hasContent(state) {
  return !!(state && typeof state === "object" &&
    (state.tasks?.length || String(state.notes || "").trim() || state.links?.length || state.claude?.messages?.length));
}

function saveBackup(data, reason) {
  if (typeof data !== "string") return { error: "Nothing to back up" };
  let state;
  try { state = JSON.parse(data); } catch { return { error: "Not valid saved data" }; }
  if (!state || typeof state !== "object" || Array.isArray(state)) return { error: "Not valid saved data" };
  fs.mkdirSync(DIR, { recursive: true });
  const name = today() + (reason === "before-restore" ? "-before-restore" : "");
  const file = path.join(DIR, name + ".json");
  // Never save an empty state (e.g. after the window's storage was reset) while any backup still holds
  // real data: not over today's file, and not as new days' files either, which after 14 days would
  // have pushed every good backup out
  if (!hasContent(state) && listBackups().some(b => hasContent(readJson(b.name)))) return { ok: true, skipped: "empty state, kept the existing backups" };
  fs.writeFileSync(file + ".tmp", data); // write then rename, so a crash can't leave half a backup
  fs.renameSync(file + ".tmp", file);
  prune();
  return { ok: true, name };
}

// Newest first: [{ name, bytes, saved }]
function listBackups() {
  let files = [];
  try { files = fs.readdirSync(DIR).filter(f => NAME.test(f.replace(/\.json$/, ""))); } catch { return []; }
  return files.map(f => {
    const st = fs.statSync(path.join(DIR, f));
    return { name: f.replace(/\.json$/, ""), bytes: st.size, saved: st.mtime.toISOString() };
  }).sort((a, b) => b.name.localeCompare(a.name));
}

const readJson = name => { try { return JSON.parse(readBackup(name)); } catch { return null; } };

function readBackup(name) {
  if (!NAME.test(name)) return null;
  try { return fs.readFileSync(path.join(DIR, name + ".json"), "utf8"); } catch { return null; }
}

// Keep the newest KEEP_DAYS daily backups (and the newest "before restore" copy)
function prune() {
  const all = listBackups();
  const daily = all.filter(b => !b.name.endsWith("-before-restore")).slice(KEEP_DAYS);
  const safety = all.filter(b => b.name.endsWith("-before-restore")).slice(1);
  for (const b of [...daily, ...safety]) fs.rmSync(path.join(DIR, b.name + ".json"), { force: true });
}

module.exports = { saveBackup, listBackups, readBackup, BACKUP_DIR: DIR };
