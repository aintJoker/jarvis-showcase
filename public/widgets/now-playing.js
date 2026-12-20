// Now playing: a slim bar with the song Spotify is playing, ⏮ ⏯ ⏭ keys and a progress line.
// Data comes from Windows' media controls via the helper (/api/now-playing); rolls up when Spotify isn't running.
import { el } from "../core/dom.js";
import { postJson } from "../core/api.js";

const POLL_MS = 1500;

export function mount(card) {
  card.classList.add("gone"); // until we know Spotify is running
  card.innerHTML = `
    <span class="eq"><i></i><i></i><i></i><i></i></span>
    <span class="song"></span>
    <span class="keys"><button class="prev" title="Previous">⏮</button><button class="play" title="Play / pause">⏸</button><button class="next" title="Next">⏭</button></span>
    <span class="prog"><b></b></span>`;
  const q = sel => card.querySelector(sel);
  const song = q(".song"), play = q(".play"), prog = q(".prog b");
  let np = { running: false }, shown = "";

  function render() {
    card.classList.toggle("gone", !np.running || !np.title);
    if (!np.running) return;
    card.classList.toggle("paused", !np.playing);
    play.textContent = np.playing ? "⏸" : "▶";
    const label = np.title + (np.artist ? " — " + np.artist : "");
    if (label !== shown) {
      shown = label;
      song.replaceChildren(np.title, ...(np.artist ? [el("i", null, " — " + np.artist)] : []));
      song.title = label;
    }
    renderProgress();
  }
  // Spotify only reports its position now and then; count on from the last report while playing
  function renderProgress() {
    if (!np.running || !np.duration) return prog.style.width = "0";
    const pos = np.position + (np.playing ? Date.now() - np.at : 0);
    prog.style.width = Math.min(100, Math.max(0, pos / np.duration * 100)) + "%";
  }

  async function poll() {
    if (document.hidden) return;
    try {
      const r = await fetch("/api/now-playing");
      np = r.ok ? await r.json() : { running: false };
    } catch {
      np = { running: false };
    }
    render();
  }

  async function send(command) {
    if (command === "toggle" && np.running) { np.playing = !np.playing; render(); } // feels instant; the next poll confirms
    try {
      await postJson("/api/now-playing", { command });
    } catch { /* helper not running: the bar is hidden anyway */ }
    setTimeout(poll, 1200);
  }
  q(".prev").onclick = () => send("prev");
  play.onclick = () => send("toggle");
  q(".next").onclick = () => send("next");

  setInterval(poll, POLL_MS);
  setInterval(() => { if (np.playing && !document.hidden) renderProgress(); }, 1000); // a paused bar doesn't move
  document.addEventListener("visibilitychange", poll);
  poll();
}
