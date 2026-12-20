// Where the clipboard history is saved: its own localStorage key, not `state`, so copied text stays out of the
// backups. The history card (widgets/tasks-clipboard.js) owns it; Jarvis memory (core/memory-sync.js) only reads
// the pinned items, and only when that's switched on. No DOM here, so it can be tested under Node.
export const CLIPS_KEY = "jarvis-clips";

export function loadClips() {
  try {
    const d = JSON.parse(localStorage.getItem(CLIPS_KEY));
    if (d && Array.isArray(d.items)) return { items: d.items.filter(i => typeof i?.t === "string"), paused: !!d.paused };
  } catch { /* unreadable: start empty */ }
  return { items: [], paused: false };
}
