// The settings panel: the ⚙ at the bottom of the rail opens one page with every setting in the app, over the
// cards and with the rail still in view. Widgets add their own with addSetting (core/settings-registry.js).
// Actions stay on their cards (sync, new chat, make a new brief); only things that change how the app behaves live here.
import { el } from "./dom.js";
import { host, onHostCommand } from "./host.js";
import { SECTIONS, addSetting, publicPartsOf, privatePartsOf, renderPart, runOpenHooks, onSettingsOpen } from "./settings-registry.js";
import { row, toggle, sub, miniButton } from "./settings-ui.js";

const OPEN_CLASS = "settings-open"; // core/dom.js's onKey checks it: keys like Alt+1–9 mustn't reach the cards behind the panel
const SHORTCUTS = [
  ["Ctrl+Alt+F", "Show or hide Jarvis, from any program"],
  ["Ctrl+Alt+N", "The one box: a task, shopping, a note, a command or a question"],
  ["Ctrl+Alt+N ×2", "Talk to Jarvis (again to stop)"],
  ["Tab", "In the box: change where the line goes"],
  ["Alt+1–9", "Open a quick link"],
];

let panel, scroller, gear;
let unlocked = false; // the PRIVATE section: opened by double-clicking SETTINGS, locked again whenever the panel closes
const boxes = new Map(); // section -> [{ render, box }] while the panel is drawn, its private parts included when unlocked

const isOpen = () => !!panel && !panel.hidden;

function drawPart(render, box) {
  const nodes = renderPart(render);
  box.replaceChildren(...(nodes ?? [el("p", "set-hint set-error", "This setting failed to load.")]));
}

// Draws each part into its own box under `parent` and remembers it, so refreshSettings(section) can redraw it
function drawParts(section, renders, parent) {
  const list = boxes.get(section) || [];
  for (const render of renders) {
    const box = el("div");
    parent.append(box);
    drawPart(render, box);
    list.push({ render, box });
  }
  boxes.set(section, list);
}

// One amber section on top, each part under the name of the section it belongs to
function privateSection() {
  const sec = el("section", "set-sec set-private"), head = el("h3");
  head.append(el("span", null, "PRIVATE"), miniButton("LOCK", lock));
  const well = el("div", "set-private-box");
  sec.append(head, well);
  for (const [id, title] of SECTIONS) {
    const renders = privatePartsOf(id);
    if (!renders.length) continue;
    const group = el("div");
    group.dataset.section = id; // openSettings("calendar") scrolls here
    group.append(sub(title));
    well.append(group);
    drawParts(id, renders, group);
  }
  return sec;
}

function drawAll() {
  boxes.clear();
  const sections = SECTIONS.filter(([id]) => publicPartsOf(id).length).map(([id, title]) => {
    const sec = el("section", "set-sec");
    sec.dataset.section = id;
    sec.append(el("h3", null, title));
    drawParts(id, publicPartsOf(id), sec);
    return sec;
  });
  scroller.replaceChildren(...(unlocked ? [privateSection()] : []), ...sections);
}

function unlock() {
  if (unlocked) return;
  unlocked = true;
  drawAll();
  scroller.scrollTop = 0;
}
function lock() {
  unlocked = false;
  drawAll();
  panel.focus(); // the LOCK button the focus was on is gone
}

// Redraws a section after its data changed. A box being typed in is left alone (a background refresh would wipe
// what you've typed) unless force says the typing is finished.
export function refreshSettings(section, { force } = {}) {
  if (!isOpen()) return;
  for (const { render, box } of boxes.get(section) || []) {
    const typing = document.activeElement?.tagName === "INPUT" && box.contains(document.activeElement);
    if (force || !typing) drawPart(render, box);
  }
}

export function openSettings(section) {
  if (!panel) return;
  // A card asking for a setting that only lives in PRIVATE (the calendar's "Connect it in settings") is your own click
  if (section && !unlocked && privatePartsOf(section).length && !publicPartsOf(section).length) {
    unlocked = true;
    if (isOpen()) drawAll();
  }
  if (!isOpen()) {
    panel.hidden = false;
    gear.classList.add("on");
    document.documentElement.classList.add(OPEN_CLASS);
    document.getElementById("widgets").inert = true; // Tab mustn't wander into the cards behind the panel
    drawAll();
    scroller.scrollTop = 0;
    runOpenHooks();
    panel.focus();
  }
  if (section) panel.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "start" });
}

// Without moving the focus: something else (the Claude box, quick capture) is about to take it. Whatever does must
// call this first, because the cards can't take the focus while the panel has them switched off.
export function hideSettings() {
  if (!isOpen()) return;
  panel.hidden = true;
  gear.classList.remove("on");
  document.documentElement.classList.remove(OPEN_CLASS);
  document.getElementById("widgets").inert = false;
  boxes.clear();
  unlocked = false; // so it can't be left open for the next person who opens the panel
}

function closeSettings() {
  hideSettings();
  gear.focus();
}

// Start with Windows lives with the window (host/tray.ps1), so the page asks it. In a plain browser there's no window.
function addStartupSetting() {
  if (!host) return;
  let startup = null; // not known until the window answers
  addSetting("jarvis", () => [row("Start with Windows", toggle(!!startup, on => host.postMessage(`startup:set|${on ? 1 : 0}`), startup === null))]);
  onHostCommand("startup", value => { startup = value === "1"; refreshSettings("jarvis"); });
  onSettingsOpen(() => host.postMessage("startup:get"));
}

function addShortcuts() {
  addSetting("keys", () => {
    const dl = el("dl", "set-keys");
    for (const [keys, what] of SHORTCUTS) dl.append(el("dt", null, keys), el("dd", null, what));
    return [dl];
  });
}

// Builds the panel and returns the ⚙ for the rail
export function setupSettings() {
  gear = el("button", "rail-gear", "⚙");
  gear.type = "button";
  gear.title = "Settings";
  gear.setAttribute("aria-label", "Settings");
  gear.onclick = () => (isOpen() ? closeSettings() : openSettings());

  panel = el("div", "settings-panel");
  panel.hidden = true;
  panel.tabIndex = -1; // takes the focus on opening, so the keyboard is inside the panel
  const top = el("div", "set-top"), close = el("button", "set-mini", "CLOSE");
  close.type = "button";
  close.title = "Close (Esc)";
  close.onclick = closeSettings;
  const title = el("span", "set-title", "SETTINGS");
  title.ondblclick = unlock; // no sign that there's more: someone watching sees a plain settings page
  top.append(title, close);
  scroller = el("div", "set-scroll");
  panel.append(top, scroller);
  document.body.append(panel);

  addStartupSetting();
  addShortcuts();
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) closeSettings(); });
  onHostCommand("capture:open", hideSettings); // its box takes the focus, and Esc there mustn't also close the panel
  return gear;
}
