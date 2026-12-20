// SHOP (dock key): the shopping list, mostly filled from the phone's bar (core/sorter.js sorts "melk" here). Tick =
// bought, and it leaves the list a few seconds later like a task; × takes a thing off. The list lives in
// state.shopping (core/shopping.js) and waits across days.
import { state, onChange } from "../core/store.js";
import { el } from "../core/dom.js";
import { setReadout } from "../core/dock.js";
import { addItem, setBought, removeItem } from "../core/shopping.js";
import { CLEAR_MS } from "../core/task-done.js";

export function mount(card) {
  card.innerHTML = `
    <h2><span>Shopping</span><span class="h-actions"><span class="count"></span></span></h2>
    <form class="add"><input type="text" placeholder="Melk, kaffe, batteries…" autocomplete="off" maxlength="200"><button class="btn">Add</button></form>
    <ul class="list"></ul>`;
  const input = card.querySelector("input"), list = card.querySelector(".list"), count = card.querySelector(".count");
  card.style.setProperty("--clear", CLEAR_MS + "ms");

  card.querySelector("form").onsubmit = e => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    try { addItem(name); input.value = ""; } catch (err) { input.value = ""; input.placeholder = err.message; }
  };

  function row(item) {
    const li = el("li", "item" + (item.done ? " done" : ""));
    const box = el("input");
    box.type = "checkbox";
    box.checked = !!item.done;
    box.title = item.done ? "Not bought after all" : "Bought";
    box.onchange = () => setBought(item.id, box.checked);
    const del = el("button", "del", "×");
    del.type = "button";
    del.title = "Take it off the list";
    del.onclick = () => removeItem(item.id);
    li.append(box, el("span", "name", item.name), del);
    if (item.done) { // drains over the time left, like a ticked task
      li.style.setProperty("--left", Math.max(0, item.doneAt + CLEAR_MS - Date.now()) + "ms");
      li.append(el("div", "drain"));
    }
    return li;
  }

  function render() {
    const items = state.shopping || [], open = items.filter(i => !i.done).length;
    list.replaceChildren(...(items.length ? items.map(row) : [el("li", "none", "Nothing to buy. Type \"melk\" on your phone and it lands here.")]));
    count.textContent = open ? `${open} TO BUY` : "";
    setReadout("shopping", open ? String(open) : "empty"); // the key is narrow: just the count
  }
  onChange(render);
  render();
}
