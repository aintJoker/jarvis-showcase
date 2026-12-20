// Task list: pick the active task, tick it off, see how many sessions each took.
// Each task can have subtasks (+ on the task), shown on a trace under it with a progress bar.
// Today's all-day calendar events sit above the list (tasks-calendar.js); the key next to Add opens the
// clipboard history (tasks-clipboard.js). A ticked task drains a green line and leaves (core/task-done.js);
// the heading keeps today's count. Secret tasks (🔒) sit on a hidden shelf: double-click the word TASKS to open it
// (core/secret-tasks.js keeps them away from Claude, the brief, the wrap-up and memory).
import { state, save, onChange, addTask } from "../core/store.js";
import { el, hhmm } from "../core/dom.js";
import { CHEVRON } from "../core/collapse.js";
import { CLEAR_MS, setTaskDone, watchDoneTasks } from "../core/task-done.js";
import { mountCalendarTasks } from "./tasks-calendar.js";
import { mountClipboard } from "./tasks-clipboard.js";
import { mountBin } from "./tasks-bin.js";
import { shownTasks, shownDone, secretTasks, setSecret } from "../core/secret-tasks.js";
import { setNag, todayAt, nagView, ICONS } from "../core/nags.js";
import { rotDays, rotTier, ROT_LABELS, touchTask } from "../core/task-rot.js";

const SHELF_OPEN_MS = 2 * 60 * 1000; // the shelf shuts by itself, so it isn't left open for the next person


const iconButton = (cls, title, html) => {
  const b = el("button", "icon " + cls);
  b.type = "button"; b.title = title; b.innerHTML = html;
  return b;
};

export function mount(card) {
  card.innerHTML = `
    <h2><span class="title" title="">Tasks</span><span class="h-actions"><span class="done-chip" title="Tasks finished today. ☾ WRAP UP lists them."></span></span></h2>
    <form class="add"><input type="text" placeholder="What are you working on?" autocomplete="off"><button type="button" class="lockkey" title="Add it as a secret task">🔒</button><button class="btn">Add</button></form>
    <div class="from-cal" hidden></div>
    <div class="shelf" hidden><div class="lbl"><span></span><button type="button" class="undo">LOCK</button></div><ul class="list"></ul></div>
    <ul class="list main"></ul>
    <div class="bin" hidden></div>`;
  const input = card.querySelector(".add input"), list = card.querySelector(".list.main"), doneChip = card.querySelector(".done-chip");
  card.style.setProperty("--clear", CLEAR_MS + "ms");
  watchDoneTasks();
  mountCalendarTasks(card.querySelector(".from-cal"));
  mountClipboard(card.querySelector(".add"));
  mountBin(card.querySelector(".bin"));
  const shelf = card.querySelector(".shelf"), shelfList = shelf.querySelector(".list"), lockKey = card.querySelector(".lockkey");
  let shelfOpen = false, shelfTimer = null, addSecret = false;
  let openFormId = null;   // task whose "add subtask" box is open
  let nagEditId = null;    // task whose nag start time / icon is being changed
  let focusSubInput = false; // only grab focus right after the user opened or used that box
  let subDraft = { id: null, value: "", sel: null }; // what's typed in that box, kept across re-renders

  function renderTask(t) {
    const subs = t.subs || [];
    const li = el("li", "task" + (t.id === state.activeId ? " active" : "") + (t.done ? " done leaving" : "") + (t.folded ? " folded" : ""));
    if (t.done) li.style.setProperty("--left", t.doneAt + CLEAR_MS - Date.now() + "ms"); // any save rebuilds the list: carry on where the line was

    const row = el("div", "row");
    const check = el("input");
    check.type = "checkbox"; check.checked = t.done;
    check.onchange = () => setTaskDone(t.id, check.checked);
    const nameBox = el("div", "namebox");
    nameBox.append(el("div", "name", t.name));
    if (subs.length) {
      const bar = el("div", "progress");
      for (const s of subs) bar.append(el("i", s.done ? "on" : null));
      nameBox.append(bar);
    }
    row.append(check, nameBox);
    const days = rotDays(t), tier = rotTier(days);
    if (tier && !t.done && !t.secret) { // how long since it was added or a step was ticked (core/task-rot.js)
      const rot = el("span", `rot r${tier}`, `${days}D`);
      rot.title = `${ROT_LABELS[tier]}: ${days} days since it was added or a step was ticked`;
      row.append(rot);
    }
    if (subs.length) row.append(el("span", "count", `${subs.filter(s => s.done).length}/${subs.length}`));
    row.append(el("span", "count", "🍅".repeat(Math.min(t.pomos, 5)) + (t.pomos > 5 ? "×" + t.pomos : "")));
    if (subs.length) {
      const chev = iconButton("chev", t.folded ? "Show subtasks" : "Hide subtasks", CHEVRON);
      chev.onclick = () => { t.folded = !t.folded; save(); };
      row.append(chev);
    }
    const plus = iconButton("plus" + (openFormId === t.id ? " open" : ""), "Add a subtask", "+");
    plus.onclick = () => {
      openFormId = openFormId === t.id ? null : t.id;
      t.folded = false; focusSubInput = true; save();
    };
    const lock = iconButton("lock", t.secret ? "Make it a normal task" : "Make it secret: only on the hidden shelf", "🔒");
    lock.onclick = () => {
      if (!t.secret) openShelf(); // so it doesn't just vanish: you see where it went
      setSecret(t.id, !t.secret);
    };
    const del = iconButton("del", "Delete task", "×");
    del.onclick = () => {
      state.tasks = state.tasks.filter(x => x !== t);
      if (state.activeId === t.id) state.activeId = null;
      save();
    };
    if (t.done) {
      const undo = el("button", "undo", "UNDO");
      undo.type = "button"; undo.title = "Not done after all";
      undo.onclick = () => setTaskDone(t.id, false);
      row.append(undo);
    } else {
      // The buttons you only need on hover float over the end of the row, so the name gets the whole width.
      // A running nag stays in the row: its time chip and 🔔 are worth seeing.
      const tools = el("span", "tools" + (openFormId === t.id ? " open" : ""));
      if (!t.secret) {
        const keys = nagKeys(t);
        if (t.nag) row.append(...keys); else tools.append(...keys);
      }
      tools.append(lock, plus, del);
      row.append(tools);
    }
    row.onclick = e => { if (e.target === row || e.target.closest(".namebox, .count")) { state.activeId = t.id; save(); } };
    // Drag a task onto the calendar's roll to block time for it (see calendar.js)
    row.draggable = !t.secret; // blocking time would put its name in your Google Calendar
    row.ondragstart = e => {
      e.dataTransfer.setData("text/x-task-id", String(t.id));
      e.dataTransfer.effectAllowed = "copy";
      li.classList.add("dragging");
    };
    row.ondragend = () => li.classList.remove("dragging");

    const ul = el("ul");
    for (const s of subs) {
      const sub = el("li", "sub" + (s.done ? " done" : ""));
      const sc = el("input");
      sc.type = "checkbox"; sc.checked = s.done;
      sc.onchange = () => { s.done = sc.checked; if (s.done) touchTask(t); save(); };
      const sd = iconButton("del", "Delete subtask", "×");
      sd.onclick = () => { t.subs = subs.filter(x => x !== s); save(); };
      sub.append(sc, el("span", "name", s.name), sd);
      ul.append(sub);
    }
    if (openFormId === t.id) {
      const formLi = el("li", "subform"), form = el("form"), subInput = el("input");
      subInput.type = "text"; subInput.placeholder = "Subtask…"; subInput.autocomplete = "off";
      subInput.dataset.task = t.id; // whose draft it is, read back in render()
      if (subDraft.id === String(t.id)) subInput.value = subDraft.value;
      form.append(subInput, Object.assign(el("button", "mini-btn", "Add"), { type: "submit" }));
      form.onsubmit = e => {
        e.preventDefault();
        const name = subInput.value.trim();
        if (!name) return;
        subInput.value = ""; // so the re-render below doesn't keep it as a draft
        t.subs = [...subs, { id: Date.now(), name, done: false }];
        focusSubInput = true; // the box stays open for adding several in a row
        save();
      };
      subInput.onkeydown = e => { if (e.key === "Escape") { openFormId = null; render(); } };
      formLi.append(form);
      ul.append(formLi);
      if (focusSubInput) queueMicrotask(() => {
        subInput.focus();
        if (subDraft.id === String(t.id) && subDraft.sel) subInput.setSelectionRange(...subDraft.sel);
      });
    }
    const wrap = el("div", "subs"), inner = el("div");
    inner.append(ul);
    wrap.append(inner);
    li.append(row, wrap);
    if (t.done) li.append(el("div", "drain"));
    return li;
  }

  // 🔔 starts the nag ladder now (core/nags.js); the time chip next to it changes the start time and, with ⚙ → private
  // → icons ON, the icon the lock screen shows. 🔔 again stops it.
  function nagKeys(t) {
    const bell = iconButton("bell" + (t.nag ? " on" : ""), t.nag ? "Stop nagging me about this" : "Nag me on the phone until it's done", "🔔");
    bell.onclick = () => { nagEditId = null; setNag(t.id, t.nag ? null : Date.now()); };
    if (!t.nag) return [bell];
    if (nagEditId !== t.id) {
      const chip = el("button", "nag-chip", (t.nag.icon && nagView().icons ? ICONS[t.nag.icon] + " " : "") + hhmm(t.nag.since));
      chip.type = "button"; chip.title = "Change when it starts";
      chip.onclick = () => { nagEditId = t.id; render(); };
      return [chip, bell];
    }
    const time = el("input", "nag-time");
    time.type = "time"; time.value = hhmm(t.nag.since);
    time.onchange = () => { if (time.value) setNag(t.id, todayAt(time.value)); };
    time.onkeydown = e => { if (e.key === "Escape" || e.key === "Enter") { nagEditId = null; render(); } };
    time.onblur = () => setTimeout(() => { if (nagEditId === t.id && !card.querySelector(".nag-icons:focus-within")) { nagEditId = null; render(); } }, 150);
    queueMicrotask(() => time.focus());
    const keys = [time];
    if (nagView().icons) {
      const icons = el("span", "nag-icons");
      for (const [key, emoji] of [["", "–"], ...Object.entries(ICONS)]) {
        const b = el("button", t.nag.icon === key ? "on" : null, emoji);
        b.type = "button";
        b.onclick = () => { nagEditId = null; setNag(t.id, t.nag.since, key); };
        icons.append(b);
      }
      keys.push(icons);
    }
    return [...keys, bell];
  }

  function render() {
    // Any save (the timer, Claude, a tick elsewhere) rebuilds the list: keep a half-typed subtask and its focus
    const old = list.querySelector(".subform input");
    if (old) {
      const focused = document.activeElement === old;
      subDraft = { id: old.dataset.task, value: old.value, sel: focused ? [old.selectionStart, old.selectionEnd] : null };
      if (focused) focusSubInput = true;
    }
    list.replaceChildren(...shownTasks().map(renderTask));
    const secrets = secretTasks();
    shelf.hidden = !shelfOpen;
    if (shelfOpen) {
      shelf.querySelector(".lbl span").textContent = `SECRET · ${secrets.length}`;
      shelfList.replaceChildren(...(secrets.length ? secrets.map(renderTask) : [el("li", "none", "No secret tasks. 🔒 on a task puts it here.")]));
    } else shelfList.replaceChildren(); // nothing secret left in the page while it's shut
    const doneCount = shownDone().length;
    doneChip.textContent = doneCount ? `✓ ${doneCount} TODAY` : "";
    lockKey.classList.toggle("on", addSecret);
    card.querySelector(".add").classList.toggle("secret-mode", addSecret);
    input.placeholder = addSecret ? "A secret task…" : "What are you working on?";
    focusSubInput = false;
  }

  card.querySelector(".add").onsubmit = e => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    input.value = "";
    const task = addTask(name);
    if (addSecret) {
      addSecret = false;
      openShelf();
      setSecret(task.id, true);
    }
  };

  function openShelf() {
    shelfOpen = true;
    clearTimeout(shelfTimer);
    shelfTimer = setTimeout(closeShelf, SHELF_OPEN_MS);
    render();
  }
  function closeShelf() {
    if (!shelfOpen) return;
    shelfOpen = false;
    clearTimeout(shelfTimer);
    render();
  }
  // Double-click, no sign that there's more (the same knock as the settings' PRIVATE section)
  card.querySelector("h2 .title").ondblclick = () => (shelfOpen ? closeShelf() : openShelf());
  shelf.querySelector(".lbl .undo").onclick = closeShelf;
  lockKey.onclick = () => { addSecret = !addSecret; render(); input.focus(); };
  document.addEventListener("visibilitychange", () => { if (document.hidden) closeShelf(); }); // hidden to the tray
  onChange(render);
  render();
}
