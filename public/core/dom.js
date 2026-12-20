// Small DOM and formatting helpers used across widgets.
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
// 24-hour "HH:MM" whatever the locale (a <input type="time"> needs exactly that)
export const hhmm = ms => new Date(ms).toTimeString().slice(0, 5);
export const hm = d => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// A date's local day as YYYY-MM-DD (sv-SE writes it that way); the UTC date would start a new day at 01:00/02:00 here
export const dayKey = (d = new Date()) => d.toLocaleDateString("sv-SE");
// "2026-11-06" + n days, at noon so a clock change can't land on the wrong date
export const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};

// Keyboard shortcuts, ignored while typing in a text box or the notes, for Ctrl/Win combos (Ctrl+R is reload,
// not "reset the timer") and for held-down keys (holding Space would flip pause/start many times a second).
// Alt still gets through: the quick links use Alt+1–9. All of them rest while the settings panel covers the cards.
export function onKey(handler) {
  document.addEventListener("keydown", e => {
    if (document.documentElement.classList.contains("settings-open")) return;
    if (e.target instanceof Element && e.target.matches("input, textarea, select, [contenteditable]")) return; // typing (key events can also target the document itself)
    if (e.ctrlKey || e.metaKey || e.repeat) return;
    handler(e);
  });
}
