// Quick links: keycaps that open a website, folder or program through the helper (/api/open).
// ✎ turns on editing: drag to reorder, × to remove, + to add. Alt+1–9 opens the first nine.
import { state, save } from "../core/store.js";
import { el, onKey } from "../core/dom.js";
import { setReadout } from "../core/dock.js";
import { postJson } from "../core/api.js";

const KIND_NAME = { web: "website", dir: "folder", app: "app" };
const kindOf = t => /^https?:\/\//i.test(t) || /^[\w-]+\.[a-z]{2,}(\/|$)/i.test(t) ? "web" : /\.(exe|lnk|bat|cmd)$/i.test(t) ? "app" : "dir";

export function mount(card) {
  card.innerHTML = `
    <h2><span>Quick links</span><span class="h-actions"><span class="status"></span><button class="edit" title="Edit links">✎</button></span></h2>
    <div class="grid well"></div>
    <div class="legend"><span class="k-web"><i></i>WEB</span><span class="k-folder"><i></i>FOLDER</span><span class="k-app"><i></i>APP</span></div>
    <form class="add-form">
      <div class="row"><input type="text" class="name" placeholder="Name (e.g. Gmail)" maxlength="20"></div>
      <div class="row"><input type="text" class="target" placeholder="https://…  or  C:\\Folder  or  C:\\…\\app.exe"><button class="btn">Add</button></div>
      <div class="kind"></div>
    </form>`;
  const q = sel => card.querySelector(sel);
  const grid = q(".grid"), form = q(".add-form"), status = q(".status");
  const nameInput = q(".name"), target = q(".target"), kindLine = q(".kind");
  state.links ??= [];
  let editing = false, dragFrom = null, statusTimer;

  function render() {
    grid.replaceChildren();
    state.links.forEach((l, i) => grid.append(key(l, i)));
    const n = state.links.length; // shown on the dock key
    setReadout("links", n ? `${n} link${n > 1 ? "s" : ""}` : "add");
    if (editing || !state.links.length) {
      const add = el("button", "add-key", "+");
      add.type = "button";
      add.title = "Add a link";
      add.onclick = () => { form.classList.add("open"); nameInput.focus(); };
      grid.append(add);
    }
  }

  function key(l, i) {
    const k = el("button", "key");
    k.type = "button";
    k.dataset.kind = kindOf(l.target);
    k.title = l.target;
    k.draggable = editing;
    k.append(el("i", "num", i < 9 ? String(i + 1) : ""), el("i", "led"), el("span", null, l.name), el("i", "del", "×"));
    k.querySelector(".del").title = "Remove";
    k.onclick = e => {
      if (e.target.classList.contains("del")) { state.links.splice(i, 1); save(); return render(); }
      if (!editing) open(i);
    };
    k.ondragstart = () => { dragFrom = i; k.classList.add("dragging"); };
    k.ondragend = () => { dragFrom = null; k.classList.remove("dragging"); }; // also when dropped outside a key
    k.ondragover = e => e.preventDefault();
    k.ondrop = () => {
      if (dragFrom == null || dragFrom === i) return;
      const [moved] = state.links.splice(dragFrom, 1);
      state.links.splice(i, 0, moved);
      dragFrom = null;
      save();
      render();
    };
    return k;
  }

  function flash(text, isError) {
    status.textContent = text;
    status.classList.toggle("error", !!isError);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => status.textContent = "", isError ? 5000 : 1500);
  }

  async function open(i) {
    const l = state.links[i], k = grid.children[i];
    k.classList.add("fired");
    setTimeout(() => k.classList.remove("fired"), 180);
    try {
      const r = await postJson("/api/open", { target: l.target });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Couldn't open it");
      flash("OPENED");
    } catch (err) {
      flash(err.message.includes("fetch") ? "HELPER NOT RUNNING" : "NOT FOUND", true);
      k.title = l.target + "\n" + err.message;
    }
  }

  q(".edit").onclick = e => {
    editing = !editing;
    card.classList.toggle("editing", editing);
    e.currentTarget.classList.toggle("on", editing);
    if (!editing) form.classList.remove("open");
    render();
  };
  target.oninput = () => {
    const t = target.value.trim();
    kindLine.replaceChildren();
    if (t) kindLine.append("Detected: ", el("b", null, KIND_NAME[kindOf(t)]));
  };
  form.onsubmit = e => {
    e.preventDefault();
    let t = target.value.trim().replace(/^"(.*)"$/, "$1"); // "Copy as path" in Explorer adds quotes
    let n = nameInput.value.trim();
    if (!t) return target.focus();
    if (kindOf(t) === "web" && !/^https?:\/\//i.test(t)) t = "https://" + t;
    let url = null;
    if (kindOf(t) === "web") {
      try { url = new URL(t); } catch { /* e.g. just "https://": said just below */ }
      if (!url?.hostname) { flash("NOT A VALID WEB ADDRESS", true); return target.focus(); }
    }
    // Name: the site ("gmail"), else the last part of the path ("C:\Folder\" ends in "\"; "C:\" is just "C:")
    if (!n) n = url ? url.hostname.replace(/^www\./, "").split(".")[0] : (t.split(/[\\/]/).filter(Boolean).pop() || t).replace(/\.\w+$/, "") || t;
    state.links.push({ name: n.charAt(0).toUpperCase() + n.slice(1), target: t });
    save();
    form.reset();
    kindLine.replaceChildren();
    render();
    if (editing) nameInput.focus(); // ready for the next one
    else form.classList.remove("open");
  };
  form.onkeydown = e => { if (e.key === "Escape") form.classList.remove("open"); };
  onKey(e => {
    if (e.altKey && /^[1-9]$/.test(e.key) && state.links[e.key - 1]) { e.preventDefault(); open(e.key - 1); }
  });
  render();
}
