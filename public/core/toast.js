// The toast over other windows (host/presence.ps1): Jarvis's line with up to two buttons and, if asked, SHUT UP 2H.
// One at a time: a new one replaces the last, and only the current one's buttons do anything.
// The window shows it only while the dashboard can't be seen, and closes it by itself after 2 minutes.
import { host, onHostCommand } from "./host.js";
import { stripEmoji } from "./brief-text.js";

let current = null; // { acts: [{ label, run }], onShut }

// What goes to the window: the text without emoji (the toast's font can't draw most of them) and the button labels
export const toastMessage = (text, acts = [], shut = false) =>
  ({ text: stripEmoji(text), acts: acts.slice(0, 2).map(a => a.label), shut });

export function showToast(text, { acts = [], onShut = null } = {}) {
  current = { acts: acts.slice(0, 2), onShut };
  host?.postMessage("say|" + JSON.stringify(toastMessage(text, acts, !!onShut)));
}
export function closeToast() {
  if (!current) return;
  current = null;
  host?.postMessage("say:close");
}

onHostCommand("say:act", i => {
  const act = current?.acts[Number(i)];
  current = null; // the window has already hidden it
  act?.run();
});
onHostCommand("say:shut", () => {
  const shut = current?.onShut;
  current = null;
  shut?.();
});
