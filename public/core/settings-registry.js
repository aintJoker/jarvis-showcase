// Which settings exist. Each widget adds its own with addSetting(section, render), so a setting's code stays next
// to what it controls; core/settings.js draws them. No DOM in here, so it can be tested under Node.
export const SECTIONS = [
  ["jarvis", "JARVIS"], ["routines", "ROUTINES"], ["money", "MONEY"], ["voice", "VOICE"], ["brief", "MORNING BRIEF"], ["claude", "CLAUDE"], ["trainer", "INTERVIEW TRAINER"], ["memory", "MEMORY"], ["calendar", "CALENDAR"], ["phone", "PHONE"],
  ["weather", "WEATHER"], ["alerts", "ALERTS"], ["backups", "BACKUPS"], ["keys", "SHORTCUTS"],
];
// Private parts are drawn only in the hidden PRIVATE section at the top of the panel (double-click the word SETTINGS),
// so the panel can be shown to someone. These sections are private as a whole; others mark single parts.
// It hides things from someone watching, not from someone using the PC: the real secrets are never sent back to the page anyway.
const PRIVATE_SECTIONS = new Set(["memory", "calendar", "phone", "backups"]);
const parts = new Map(SECTIONS.map(([id]) => [id, []]));
const openHooks = [];

// render() returns the part's nodes; it runs each time the panel opens or the part is refreshed
export function addSetting(section, render, { private: isPrivate = false } = {}) {
  if (!parts.has(section)) throw new Error(`No settings section called "${section}"`);
  parts.get(section).push({ render, isPrivate: isPrivate || PRIVATE_SECTIONS.has(section) });
}
const pick = (section, test) => (parts.get(section) || []).filter(test).map(p => p.render);
export const partsOf = section => pick(section, () => true);
export const publicPartsOf = section => pick(section, p => !p.isPrivate);
export const privatePartsOf = section => pick(section, p => p.isPrivate);

// null if it failed: one broken setting mustn't blank the whole panel
export function renderPart(render) {
  try { return render(); } catch (e) { console.error("A setting failed to draw", e); return null; }
}

// For fresh data when the panel opens (e.g. the list of backups)
export const onSettingsOpen = fn => { openHooks.push(fn); };
export function runOpenHooks() {
  for (const fn of openHooks) { try { fn(); } catch (e) { console.error("A setting failed to refresh", e); } }
}
