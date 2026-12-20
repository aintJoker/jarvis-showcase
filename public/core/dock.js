// The dock: a row of drawer keys under Jarvis Core (option A of drafts/locked-sidebar-draft.html). Each drawer holds a few
// on-demand cards (TODAY: calendar, shopping, bills...). One drawer is open at a time; it fills the height left between
// Core and Tasks and scrolls inside, so the window itself never scrolls. A key shows its first card's readout and the
// badges of all its cards. Docked cards stay mounted (the calendar still syncs) while their drawer is shut.
// Which drawer is open is saved.
import { state, save } from "./store.js";
import { el } from "./dom.js";

const keys = new Map(), panes = new Map(), drawers = new Map(); // drawer id -> key / pane / its entry
const drawerOf = new Map(), cardOf = new Map();                 // card name -> drawer id / card
const readouts = new Map(), badges = new Map();                 // card name -> text / count

// entries: [{ id, label, color, cards: [names] }]; cards: Map name -> <section class="card ...">
export function buildDock(entries, cards) {
  const dockCard = el("section", "card dock"), row = el("div", "dock-keys well"), area = el("div", "drawer");
  dockCard.append(row);
  for (const entry of entries) {
    const key = el("button", "dock-key");
    key.type = "button";
    key.style.setProperty("--c", entry.color);
    key.append(el("span", "name", entry.label), el("small", "readout", ""));
    key.onclick = () => openDrawer(state.drawer === entry.id ? null : entry.id);
    row.append(key);

    const pane = el("div", "drawer-pane");
    for (const name of entry.cards) {
      pane.append(cards.get(name));
      drawerOf.set(name, entry.id);
      cardOf.set(name, cards.get(name));
    }
    area.append(pane);
    keys.set(entry.id, key);
    panes.set(entry.id, pane);
    drawers.set(entry.id, entry);
  }
  if (!drawers.has(state.drawer)) state.drawer = null;
  apply();
  return [dockCard, area];
}

export const isOpen = name => !!state.drawer && state.drawer === drawerOf.get(name);

// Open the drawer a card is in (and show that card), or shut it
export function setOpen(name, open) {
  const id = drawerOf.get(name);
  if (open) {
    if (state.drawer !== id) openDrawer(id);
    cardOf.get(name)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } else if (state.drawer === id) openDrawer(null);
}

function openDrawer(id) {
  state.drawer = id;
  save();
  apply();
  if (!id) return;
  for (const name of drawers.get(id).cards) {
    badges.set(name, 0); // seen
    cardOf.get(name).dispatchEvent(new Event("dockopen")); // e.g. Claude resets its "new reply" count
  }
  showKey(id);
}

function apply() {
  for (const [id, key] of keys) key.classList.toggle("on", id === state.drawer);
  for (const [id, pane] of panes) {
    pane.hidden = id !== state.drawer;
    pane.inert = pane.hidden; // nothing in a shut drawer can be tabbed into
  }
  document.body.classList.toggle("drawer-open", !!state.drawer); // Tasks fills the space while no drawer is open
}

// A widget's readout, e.g. "12:00", "2 lines"; badge > 0 adds a count to its drawer's key (cleared on open)
export function setReadout(name, text, { badge } = {}) {
  readouts.set(name, text ?? "");
  if (badge !== undefined) badges.set(name, isOpen(name) ? 0 : badge);
  showKey(drawerOf.get(name));
}

function showKey(id) {
  const key = keys.get(id);
  if (!key) return;
  const names = drawers.get(id).cards;
  key.querySelector(".readout").textContent = readouts.get(names[0]) ?? "";
  const total = names.reduce((sum, name) => sum + (badges.get(name) || 0), 0);
  key.querySelector(".badge")?.remove();
  if (total > 0) key.prepend(el("span", "badge", String(total)));
}
