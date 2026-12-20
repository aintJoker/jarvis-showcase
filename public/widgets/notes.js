// Notes: a small free-text pad, saved with the rest of the app state as you type.
import { state, save, onChange } from "../core/store.js";
import { setReadout } from "../core/dock.js";

const SAVE_DELAY_MS = 600; // wait for a pause in typing before saving

export function mount(card) {
  card.innerHTML = `
    <h2><span>Notes</span><span class="h-actions"><span class="saved">SAVED</span></span></h2>
    <textarea class="pad" placeholder="Anything you want to jot down…" spellcheck="false"></textarea>
    <div class="chars"></div>`;
  const pad = card.querySelector(".pad"), saved = card.querySelector(".saved"), chars = card.querySelector(".chars");
  pad.value = state.notes || "";
  const count = () => {
    chars.textContent = pad.value.length + " CHARS";
    const lines = pad.value.split("\n").filter(l => l.trim()).length; // shown on the dock key
    setReadout("notes", lines ? `${lines} line${lines > 1 ? "s" : ""}` : "empty");
  };

  let timer = null;
  function commit() {
    if (!timer) return;
    clearTimeout(timer); timer = null;
    state.notes = pad.value;
    save();
    saved.textContent = "SAVED";
    saved.classList.add("flash");
    setTimeout(() => saved.classList.remove("flash"), 900);
  }
  pad.addEventListener("input", () => {
    saved.textContent = "EDITING…";
    saved.classList.remove("flash");
    count();
    clearTimeout(timer);
    timer = setTimeout(commit, SAVE_DELAY_MS);
  });
  pad.addEventListener("blur", commit);
  window.addEventListener("pagehide", commit); // don't lose the last keystrokes when the window closes
  // Another card (Claude's "→ Notes") may add to the notes; show it unless you're typing here
  onChange(() => {
    if (document.activeElement === pad || timer || pad.value === (state.notes || "")) return;
    pad.value = state.notes || "";
    count();
  });
  count();
}
