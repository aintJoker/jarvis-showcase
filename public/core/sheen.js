// Moves each card's specular highlight (.card::after in base.css) to follow the mouse across the metal.
export function setupSheen(main) {
  // At most once a frame, and all positions are read before any is written: alternating read/write per
  // card made the browser redo layout for every card on every mouse move
  let last = null, queued = false;
  main.addEventListener("pointermove", e => {
    last = e;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!last) return; // the mouse left before this frame
      const cards = [...main.querySelectorAll(".card")];
      const rects = cards.map(c => c.getBoundingClientRect());
      cards.forEach((card, i) => {
        card.style.setProperty("--mx", last.clientX - rects[i].left + "px");
        card.style.setProperty("--my", last.clientY - rects[i].top + "px");
      });
    });
  });
  main.addEventListener("pointerleave", () => {
    last = null;
    for (const card of main.querySelectorAll(".card")) { card.style.removeProperty("--mx"); card.style.removeProperty("--my"); }
  });
}
