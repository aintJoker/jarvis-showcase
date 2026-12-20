// Away = pause: the window (host/presence.ps1) sends "away|<ms>" after 5 minutes without mouse or keyboard,
// with the moment you left, and "back|<ms>" on your next input. A running focus session pauses and winds back
// to when you left. While it's paused like this the dial turns amber with an AWAY counter under the clock, and
// an amber chip sits in the heading; click it for RESUME (the away time is dropped) or I WAS WORKING (it counts).
import { el, hm } from "../core/dom.js";
import { onHostCommand } from "../core/host.js";

const TICK_MS = 1000;

const mmss = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// timer: { pauseAt(at) → true if a running focus session was paused, resume(), count(ms), refresh() }
export function mountAway(card, timer) {
  let away = null; // { since, back } while a session is paused because you left
  let tick = null;

  const chip = el("button", "aw-chip");
  chip.type = "button";
  chip.title = "You were away: the timer paused";
  chip.hidden = true;
  card.querySelector(".h-actions").prepend(chip);
  const tag = card.querySelector(".away-tag");
  const pop = el("div", "aw-pop");
  pop.hidden = true;
  card.querySelector("h2").append(pop); // in the heading, so it still works with the card minimized
  pop.onclick = e => e.stopPropagation();
  chip.onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; delete pop.dataset.min; render(); };

  const gone = () => (away.back ?? Date.now()) - away.since;

  onHostCommand("away", at => {
    const since = Number(at);
    if (away || !Number.isFinite(since) || !timer.pauseAt(since)) return;
    away = { since, back: null };
    tick = setInterval(render, TICK_MS);
    render();
    timer.refresh();
  });
  onHostCommand("back", at => {
    const back = Number(at);
    if (!away || away.back || !Number.isFinite(back)) return;
    away = { ...away, back };
    render();
  });

  function clear() {
    if (!away) return;
    away = null;
    clearInterval(tick);
    pop.hidden = true;
    render();
  }

  function render() {
    card.classList.toggle("away", !!away);
    chip.hidden = tag.hidden = !away;
    if (!away) { pop.hidden = true; return; }
    const ms = gone(), min = Math.max(1, Math.round(ms / 60000));
    chip.replaceChildren(el("i"), `AWAY ${min} MIN`);
    tag.textContent = `AWAY ${mmss(ms)}`;
    // Rebuilt only when the minutes change: rebuilding every tick would swallow clicks on its buttons
    if (pop.hidden || pop.dataset.min === String(min)) return;
    pop.dataset.min = min;
    const resume = el("button", "btn", "Resume"), count = el("button", "btn ghost", "I was working");
    resume.type = count.type = "button";
    resume.title = "Carry on from where you left; the away time isn't counted";
    count.title = "Count the away time as focus (on the phone, reading on paper…)";
    resume.onclick = () => { clear(); timer.resume(); };
    count.onclick = () => { const ms = gone(); clear(); timer.count(ms); };
    const row = el("div", "row");
    row.append(resume, count);
    pop.replaceChildren(`Away ${min} min. `, el("span", null, `Paused at ${hm(new Date(away.since))}.`), row);
  }

  return { clear, isAway: () => !!away };
}
