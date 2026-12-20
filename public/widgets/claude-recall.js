// The Claude card's ⌕ RECALL switch: while it's on, typing searches Jarvis memory straight away (no Claude, no
// tokens) and the hits show under the chat, grouped by day. Sending turns it off and asks Claude as usual, which can
// then use its own recall tool. Stored text is shown with textContent only: a pinned item or a task name is never HTML.
import { el, addDays } from "../core/dom.js";
import { tallyDay } from "../core/store.js";
import { searchMemory } from "../core/memory-sync.js";
import { kindInfo } from "../core/memory-kinds.js";

const DEBOUNCE_MS = 150;
const SHOW_HITS = 12;
const BODY_CHARS = 160; // a hit with no snippet (an entry without the words in its body) shows this much

// Tasks and notes are kept under your waking day (core/shift.js), so "today" is that day, also after midnight on a night shift
function dayLabel(day) {
  const today = tallyDay();
  if (day === today) return "TODAY";
  if (day === addDays(today, -1)) return "YESTERDAY";
  const d = new Date(day + "T12:00");
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }).toUpperCase();
}

// The helper's snippet has the matched words between \u0001 and \u0002 (memory-store.js): those become <mark>,
// built from text nodes
function marked(text) {
  const span = el("span", "s");
  for (const part of String(text).split(/(\u0001[^\u0002]*\u0002)/)) {
    if (part.startsWith("\u0001")) span.append(el("mark", null, part.slice(1, -1)));
    else if (part) span.append(part);
  }
  return span;
}

function drawHit(r) {
  const { tag, color } = kindInfo(r.kind) || { tag: String(r.kind).toUpperCase(), color: "#7d8189" };
  const hit = el("div", "hit");
  hit.style.setProperty("--k", color);
  const text = el("span", "t", r.title);
  const body = r.snippet || (r.body.length > BODY_CHARS ? r.body.slice(0, BODY_CHARS) + "…" : r.body);
  if (body && body !== r.title) text.append(marked(body));
  hit.append(el("span", "k", tag), text);
  return hit;
}

export function mountRecall({ form, input, sendBtn, after }) {
  let on = false, timer = null, controller = null;
  const key = el("button", "recall", "⌕ RECALL");
  key.type = "button";
  key.title = "Search your memory as you type, without Claude. Send asks Claude instead";
  form.insertBefore(key, sendBtn);
  const hits = el("div", "recall-hits well");
  hits.hidden = true;
  after.after(hits);

  const show = nodes => { hits.replaceChildren(...nodes); hits.hidden = false; };
  const say = text => show([el("div", "none", text)]);

  function setOn(next) {
    on = next;
    key.classList.toggle("on", on);
    input.placeholder = on ? "Search memory…" : "Ask Claude…";
    clearTimeout(timer);
    controller?.abort();
    if (on) run(); else hits.hidden = true;
    input.focus();
  }

  async function run() {
    const query = input.value.trim();
    controller?.abort();
    if (!query) return say("Type to search your days: tasks, notes, briefs, decisions.");
    controller = new AbortController();
    try {
      const { results } = await searchMemory(query, controller.signal);
      if (!on) return;
      if (!results.length) return say(`Nothing on “${query}”, Sir. Either it never happened or you never wrote it down.`);
      const nodes = [];
      let last = null;
      for (const r of results.slice(0, SHOW_HITS).sort((a, b) => b.day.localeCompare(a.day))) {
        if (r.day !== last) { nodes.push(el("div", "day", dayLabel(r.day))); last = r.day; }
        nodes.push(drawHit(r));
      }
      show(nodes);
    } catch (e) {
      if (e.name !== "AbortError" && on) say("Can't reach memory. The helper should be back within a minute.");
    }
  }

  key.onclick = () => setOn(!on);
  input.addEventListener("input", () => { if (on) { clearTimeout(timer); timer = setTimeout(run, DEBOUNCE_MS); } });
  return { isOn: () => on, off: () => { if (on) setOn(false); } };
}
