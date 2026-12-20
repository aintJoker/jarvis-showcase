// RECENTLY DELETED under the Tasks card: tasks deleted from the phone (task.bin) wait in state.taskBin until the
// day changes, and RESTORE puts one back. Shown only when there's something in it, folded until clicked.
import { state, onChange } from "../core/store.js";
import { el } from "../core/dom.js";
import { restoreFromBin } from "../core/task-commands.js";

export function mountBin(box) {
  let open = false;
  function render() {
    const bin = (state.taskBin || []).filter(t => !t.secret);
    box.hidden = !bin.length;
    if (!bin.length) { box.replaceChildren(); open = false; return; }
    const head = el("button", "bin-head", `RECENTLY DELETED · ${bin.length} ${open ? "▴" : "▾"}`);
    head.type = "button";
    head.title = "Deleted from your phone. Kept until your day ends.";
    head.onclick = () => { open = !open; render(); };
    const nodes = [head];
    if (open) {
      const list = el("ul", "list");
      for (const t of [...bin].reverse()) {
        const li = el("li", "binned"), back = el("button", "undo", "RESTORE");
        back.type = "button";
        back.onclick = () => restoreFromBin(t.id); // save() inside redraws through onChange
        li.append(el("span", "name", t.name), back);
        list.append(li);
      }
      nodes.push(list);
    }
    box.replaceChildren(...nodes);
  }
  onChange(render);
  render();
}
