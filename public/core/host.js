// In the Jarvis Dashboard window (host/FocusTimer.ps1) the page can talk to the window:
// "minimize", "close" (hides to the tray), "attention" (pop to the front when a timer ends) and
// "timer:{json}" (state for the tray icon). The window sends commands back from its tray menu and
// hotkeys ("timer:toggle", "capture:open|back", "backup:restore|<name>"); widgets handle
// them with onHostCommand. Anything after "|" is passed to the handler.
export const host = window.chrome?.webview;
// A plain browser tab on the real port has its own, separate localStorage: it must not take commands away from the
// window (core/commands.js) or write its empty day into memory (core/memory-sync.js). Test copies run on another port.
const REAL_PORT = "47321";
export const isStrayTab = () => !host && location.port === REAL_PORT;
if (host) document.documentElement.classList.add("in-host");

const handlers = new Map(); // name -> Set of handlers: several widgets can listen ("back" pauses the timer and starts the brief)
host?.addEventListener("message", e => {
  const [name, ...arg] = String(e.data).split("|");
  handlers.get(name)?.forEach(fn => { try { fn(arg.join("|")); } catch (err) { console.error(err); } });
});
export const onHostCommand = (name, fn) => {
  if (!handlers.has(name)) handlers.set(name, new Set());
  handlers.get(name).add(fn);
};
