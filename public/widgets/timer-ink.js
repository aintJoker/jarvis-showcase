// Invisible ink: a private reminder etched into the bottom of the timer card, fully invisible.
// Only the letters near the mouse light up, like the card's sheen catching them (drafts/secret-note-draft.html, option D).
// The wording is yours to change in ⚙ → PRIVATE (double-click SETTINGS); it's kept in saved state as `inkText`.
import { el } from "../core/dom.js";
import { state, save, onChange } from "../core/store.js";
import { addSetting } from "../core/settings-registry.js";
import { row, hint, lineForm, miniButton } from "../core/settings-ui.js";
import { refreshSettings } from "../core/settings.js";

const DEFAULT_TEXT = "Drink some water";
const MAX_LENGTH = 40; // one line across the card at this letter spacing

const inkText = () => state.inkText || DEFAULT_TEXT;

function setInkText(text) {
  state.inkText = text ? text.slice(0, MAX_LENGTH) : undefined; // undefined = back to the default
  save();
  refreshSettings("jarvis", { force: true }); // typing is done once SAVE is pressed, so redraw even with the box focused
}

// The note itself isn't shown in the panel either, so opening settings doesn't give it away
function inkSetting() {
  const custom = !!state.inkText;
  return [
    row("Hidden note", miniButton("RESET", () => setInkText(null), false)),
    lineForm({ placeholder: "Type a new hidden note", label: "SAVE", onSubmit: (text, input) => { input.value = ""; setInkText(text); } }),
    hint(`Etched invisibly at the bottom of the Jarvis card; it only lights up under the mouse. ${custom ? "Using your own text." : "Using the default text."} Up to ${MAX_LENGTH} characters.`),
  ];
}

export function mountInk(card) {
  const ink = el("div", "ink");
  ink.setAttribute("aria-hidden", "true"); // decoration for you, not something to read out
  const ghost = el("span", "ink-ghost"), lit = el("span", "ink-lit");
  const draw = () => { ghost.textContent = lit.textContent = inkText(); };
  draw();
  ink.append(ghost, lit);
  card.append(ink);
  onChange(draw);
  addSetting("jarvis", inkSetting, { private: true }); // the note itself is private, so its setting is too

  // The light is a mask on the bright copy, centred on the mouse; positions are relative to the ink line.
  // Same once-a-frame pattern as core/sheen.js, so moving the mouse never forces extra layouts
  let last = null, queued = false;
  card.addEventListener("pointermove", e => {
    last = e;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!last) return;
      const r = ink.getBoundingClientRect();
      ink.style.setProperty("--ix", last.clientX - r.left + "px");
      ink.style.setProperty("--iy", last.clientY - r.top + "px");
    });
  });
  card.addEventListener("pointerleave", () => {
    last = null;
    ink.style.removeProperty("--ix");
    ink.style.removeProperty("--iy");
  });
}
