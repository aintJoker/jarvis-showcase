// Minimize: adds a chevron to a card's heading that folds away everything below the heading.
// Which cards are folded is saved in state.collapsed, so it survives restarts.
import { state, save } from "./store.js";
import { el } from "./dom.js";

export const CHEVRON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function makeCollapsible(card, name) {
  const head = card.querySelector(":scope > h2");
  if (!head) return;

  // Move everything after the heading into a body that can animate its height to 0
  const body = el("div", "card-body"), inner = el("div", "card-inner");
  while (head.nextSibling) inner.append(head.nextSibling);
  body.append(inner);
  card.append(body);

  // The chevron is the heading's last child, outside .h-actions, which some widgets rewrite
  const button = el("button", "fold");
  button.innerHTML = CHEVRON;
  head.append(button);

  const isCollapsed = () => !!state.collapsed?.[name];
  const apply = () => {
    const collapsed = isCollapsed();
    card.classList.toggle("collapsed", collapsed);
    body.inert = collapsed; // no tabbing into hidden content
    button.title = collapsed ? "Expand" : "Minimize";
    button.setAttribute("aria-expanded", String(!collapsed));
  };
  const toggle = () => {
    state.collapsed = { ...state.collapsed, [name]: !isCollapsed() };
    save();
    card.classList.remove("folding");
    void card.offsetWidth; // restart the pulse animation
    card.classList.add("folding");
    apply();
  };
  button.onclick = toggle;
  head.firstElementChild.onclick = toggle; // clicking the title works too
  card.addEventListener("animationend", e => { if (e.animationName === "led-blink") card.classList.remove("folding"); }); // the heading LED's blink, not another animation inside the card (they bubble up too)
  apply();
}
