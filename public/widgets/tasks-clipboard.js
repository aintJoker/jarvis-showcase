// Clipboard history on the task card: a key next to Add rolls open the last things you copied.
// The window (host/tray.ps1) sends every text copy as "clip|<text>", skipping what password managers mark
// as secret. Click an item to copy it again, 📌 keeps it at the top (never pushed out), ＋ makes it a task.
// Kept in its own localStorage key, not in `state`, so copied text stays out of the backups (core/clips-store.js).
import { addTask } from "../core/store.js";
import { CLIPS_KEY as KEY, loadClips as load } from "../core/clips-store.js";
import { el } from "../core/dom.js";
import { onHostCommand } from "../core/host.js";

const KEEP = 25;             // unpinned items kept; pinned ones come on top of that
const TASK_NAME_MAX = 120;
const LONG_TEXT = 60;        // show the length for texts longer than this
const COPIED_SHOW_MS = 1500;
const AGE_TICK_MS = 60 * 1000;
const CLIP_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2.5" width="10" height="12" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="5.5" y="1.2" width="5" height="2.8" rx="1" fill="currentColor"/><path d="M5.5 7.5h5M5.5 10h3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;

function age(at) {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : h < 48 ? "yesterday" : `${Math.round(h / 24)} days`;
}
function site(t) {
  if (!/^https?:\/\/\S+$/.test(t)) return null;
  try { return new URL(t).hostname.replace(/^www\./, ""); } catch { return null; }
}

export function mountClipboard(form) {
  let data = load(), open = false, copiedAt = null;
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full: the list still works this session */ } };

  const key = el("button", "btn ghost clip-key");
  key.type = "button";
  key.title = "Clipboard history";
  key.innerHTML = CLIP_ICON;
  form.append(key);
  const roll = el("div", "clips");
  roll.hidden = true;
  form.after(roll);

  key.onclick = () => { open = !open; render(); };

  function add(text) {
    if (data.paused) return;
    const old = data.items.find(i => i.t === text);
    const rest = data.items.filter(i => i !== old);
    const pinned = rest.filter(i => i.pinned), loose = rest.filter(i => !i.pinned).slice(0, KEEP - 1);
    data = { ...data, items: [{ t: text, at: Date.now(), pinned: !!old?.pinned }, ...pinned, ...loose] };
    persist();
    if (open) render();
  }
  onHostCommand("clip", add);

  function update(item, change) {
    data = { ...data, items: data.items.map(i => (i === item ? { ...i, ...change } : i)) };
    persist();
    render();
  }

  async function copy(item) {
    try {
      await navigator.clipboard.writeText(item.t); // comes back as a "clip" message and moves to the top
      copiedAt = item.t;
    } catch {
      copiedAt = null;
      alertRow(item, "COULDN'T COPY");
      return;
    }
    render();
    setTimeout(() => { if (copiedAt === item.t) { copiedAt = null; render(); } }, COPIED_SHOW_MS);
  }
  function alertRow(item, message) {
    const row = [...roll.querySelectorAll("li")].find(li => li.dataset.t === item.t);
    if (row) row.querySelector(".meta").textContent = message;
  }

  function makeTask(item) {
    addTask(item.t.replace(/\s+/g, " ").trim().slice(0, TASK_NAME_MAX));
  }

  function row(item) {
    const li = el("li", item.pinned ? "pinned" : ""), host = site(item.t);
    li.dataset.t = item.t;
    const meta = el("span", "meta" + (host ? " link" : ""), (host ? host + " · " : "") + age(item.at) + (item.t.length > LONG_TEXT && !host ? ` · ${item.t.length} chars` : ""));
    if (copiedAt === item.t) li.classList.add("copied");
    const acts = el("span", "acts"), pin = el("button", "pin", "📌"), mk = el("button", "mk", "＋");
    pin.type = mk.type = "button";
    pin.title = item.pinned ? "Unpin" : "Keep at the top";
    mk.title = "Make it a task";
    pin.onclick = e => { e.stopPropagation(); update(item, { pinned: !item.pinned }); };
    mk.onclick = e => { e.stopPropagation(); makeTask(item); };
    acts.append(pin, mk);
    li.append(el("span", "txt", item.t), meta, acts);
    li.title = item.t.length > LONG_TEXT ? item.t.slice(0, 400) : "";
    li.onclick = () => copy(item);
    return li;
  }

  function render() {
    roll.hidden = !open;
    key.classList.toggle("on", open);
    if (!open) return;
    const pause = el("button", null, data.paused ? "PAUSED" : "PAUSE"), clear = el("button", null, "CLEAR");
    pause.type = clear.type = "button";
    pause.title = data.paused ? "Start remembering copies again" : "Stop remembering copies for now";
    clear.title = "Remove everything except pinned items";
    pause.onclick = () => { data = { ...data, paused: !data.paused }; persist(); render(); };
    clear.onclick = () => { data = { ...data, items: data.items.filter(i => i.pinned) }; persist(); render(); };
    const top = el("div", "top"), tools = el("span");
    tools.append(pause, " · ", clear);
    top.append(el("span", null, `CLIPBOARD · LAST ${KEEP}`), tools);
    const sorted = [...data.items.filter(i => i.pinned), ...data.items.filter(i => !i.pinned)];
    const list = sorted.length ? el("ul") : el("div", "empty", data.paused ? "Paused: copies aren't remembered." : "Nothing copied yet. Copy some text anywhere and it shows up here.");
    for (const item of sorted) list.append(row(item));
    roll.replaceChildren(top, list, el("div", "foot", "Click to copy · 📌 keep at top · ＋ make it a task"));
  }
  setInterval(() => { if (open && !roll.matches(":hover")) render(); }, AGE_TICK_MS);
  render();
}
