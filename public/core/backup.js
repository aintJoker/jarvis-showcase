// Backs up everything the dashboard saves (core/store.js's localStorage entry) to the helper every
// 30 minutes; the helper keeps one file per day for 14 days (backup.js). The tray menu's
// "Restore a backup" sends "backup:restore|<name>": the current data is saved first, then replaced.
// The settings panel lists them too, for restoring without the tray.
import { onHostCommand } from "./host.js";
import { freezeSaves } from "./store.js";
import { postJson } from "./api.js";
import { el, hm } from "./dom.js";
import { addSetting, onSettingsOpen } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, miniButton, hint } from "./settings-ui.js";

const KEY = "focus-timer-v1"; // same key as core/store.js
const EVERY_MS = 30 * 60 * 1000;
const SHOW_BACKUPS = 3; // the newest; the rest behind SHOW ALL, so the settings page still fits the window

// Nothing worth keeping: no tasks, notes, links or Claude messages. A reset profile (or a fresh
// WebView2 folder) must not replace today's real backup, since the helper keeps one file per day.
function isEmpty(data) {
  try {
    const s = JSON.parse(data) || {};
    return !s.tasks?.length && !String(s.notes || "").trim() && !s.links?.length && !s.claude?.messages?.length;
  } catch { return false; } // unreadable: back it up as it is rather than guess
}

async function backUp(reason) {
  let data;
  try { data = localStorage.getItem(KEY); } catch { return false; }
  if (!data) return false;
  if (!reason && isEmpty(data)) return false; // routine backups only; "before-restore" always saves
  try { return (await postJson("/api/backup", { data, reason })).ok; } catch { return false; } // helper down: next round
}

export async function restore(name) { // exported so it can be tried from the browser console too
  try {
    const r = await fetch("/api/backups/" + encodeURIComponent(name));
    if (!r.ok) throw new Error("backup not found");
    const { data } = await r.json();
    JSON.parse(data); // only replace with something valid
    if (!await backUp("before-restore")) throw new Error("couldn't save the current data first");
    freezeSaves(); // nothing may write the old state back before the reload (e.g. notes on pagehide)
    localStorage.setItem(KEY, data);
    location.reload();
  } catch (e) {
    alert("Couldn't restore the backup: " + e.message);
  }
}

// "2026-11-01" or "2026-11-01-before-restore" as words. The date is split by hand: new Date("2026-11-01") is UTC midnight.
function backupLabel(name) {
  const [y, m, d] = name.slice(0, 10).split("-").map(Number);
  const day = new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return name.endsWith("-before-restore") ? `${day} (before the last restore)` : day;
}

function addBackupSetting() {
  let list = null, showAll = false, asking = null;
  const redraw = () => refreshSettings("backups");
  onSettingsOpen(async () => {
    asking = null;
    try { const r = await fetch("/api/backups"); list = r.ok ? await r.json() : []; } catch { list = []; }
    redraw();
  });
  addSetting("backups", () => {
    if (!list) return [hint("Looking for backups…")];
    if (asking) {
      const acts = el("div", "set-acts");
      acts.append(miniButton("RESTORE", () => restore(asking), true), miniButton("CANCEL", () => { asking = null; redraw(); }));
      return [hint(`Replace your tasks, notes, links, Claude chat and settings with the backup from ${backupLabel(asking)}? The current data is saved first, so you can undo this here.`), acts];
    }
    if (!list.length) return [hint("No backups yet. One is saved every 30 minutes.")];
    const shown = showAll ? list : list.slice(0, SHOW_BACKUPS);
    const rows = shown.map(b => row(`${backupLabel(b.name)} · ${Math.max(1, Math.round(b.bytes / 1024))} KB · ${hm(new Date(b.saved))}`, miniButton("RESTORE", () => { asking = b.name; redraw(); })));
    const more = list.length > SHOW_BACKUPS && !showAll ? [miniButton(`SHOW ALL ${list.length}`, () => { showAll = true; redraw(); })] : [];
    return [...rows, ...more, hint("Saved every 30 minutes on this PC. One a day, the last 14 days.")];
  });
}

export function setupBackup() {
  backUp();
  setInterval(() => backUp(), EVERY_MS);
  onHostCommand("backup:restore", restore);
  addBackupSetting();
}
