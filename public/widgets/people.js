// PEOPLE (in the TODAY drawer): the People radar's list (core/people.js), from option 1 of drafts/jarvis-next-draft.html.
// Soonest birthday first; inside its warning window a row turns amber and gets GIFT TASK (a secret task). + IDEA saves a
// gift idea, × takes someone off. The form adds a person with how close they are: ● colleague, ●● friend, ●●● family.
import { state, onChange } from "../core/store.js";
import { el } from "../core/dom.js";
import { setReadout } from "../core/dock.js";
import { addSetting } from "../core/settings-registry.js";
import { row, seg, hint } from "../core/settings-ui.js";
import { upcoming, addPerson, removePerson, addIdea, setPhone, giftTask, setPeopleMode, dateText, LEAD, MAX_NAME } from "../core/people.js";

const dots = n => "●".repeat(n) + "○".repeat(3 - n);
const CLOSE = [[1, "●"], [2, "●●"], [3, "●●●"]];
const MODES = [["off", "OFF"], ["ask", "ASK"], ["auto", "AUTO"]];

function miniBtn(label, onClick, cls = "") {
  const b = el("button", "mini-btn " + cls, label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}

export function mount(card) {
  card.innerHTML = `
    <h2><span>People</span><span class="h-actions"><span class="next"></span></span></h2>
    <div class="list"></div>
    <form class="add-person">
      <input name="who" type="text" placeholder="Name" maxlength="${MAX_NAME}" autocomplete="off">
      <input name="date" type="text" placeholder="dd.mm" maxlength="5" autocomplete="off">
      <span class="close-pick"></span>
      <button class="btn">Add</button>
      <p class="error note"></p>
    </form>
    <p class="note">From the phone bar: <kbd>bday Ola 14.01</kbd> adds him, <kbd>idea mamma blåbær jam</kbd> saves an idea.</p>`;
  const list = card.querySelector(".list"), form = card.querySelector("form"), error = card.querySelector(".error");
  let close = 2, open = null; // open: { id, kind: "idea" | "phone" }, the person whose field is showing

  const drawPick = () => card.querySelector(".close-pick").replaceChildren(seg(CLOSE, close, v => { close = v; drawPick(); }));
  drawPick();
  form.onsubmit = e => {
    e.preventDefault();
    try {
      const p = addPerson(form.who.value, form.date.value, close);
      form.reset();
      error.textContent = `${p.name} added. I'll warn you ${LEAD[p.close]} days ahead.`;
    } catch (err) { error.textContent = err.message; }
  };

  // + IDEA or ☎: one line, Enter saves; for the number, empty takes it away
  function field(p, kind) {
    const f = el("form", "idea-form"), input = el("input");
    input.placeholder = kind === "idea" ? `Gift idea for ${p.name}` : `${p.name}'s number, for CALL on the phone`;
    input.maxLength = kind === "idea" ? 120 : 20;
    if (kind === "phone") { input.type = "tel"; input.value = p.phone || ""; }
    f.append(input);
    f.onsubmit = e => {
      e.preventDefault();
      try {
        if (kind === "phone") setPhone(p.id, input.value);
        else if (input.value.trim()) addIdea(p.name, input.value);
        open = null;
        draw();
      } catch (err) { input.value = ""; input.placeholder = err.message; }
    };
    setTimeout(() => input.focus());
    return f;
  }

  function personRow(p) {
    const box = el("div", "person" + (p.due ? " soon" : ""));
    const who = el("span", "who", p.name);
    who.append(el("span", "close", dots(p.close)));
    const when = el("span", "when", `${dateText(p)} · ${p.days ? `${p.days} D` : "TODAY"}`);
    const idea = el("span", "idea", p.ideas?.length ? `Ideas: ${p.ideas.join(" · ")}` : "No idea saved yet");
    const acts = el("span", "acts");
    if (p.due) acts.append(p.gifted ? el("span", "mini-btn done", "SECRET TASK ADDED ✓") : miniBtn("GIFT TASK", () => giftTask(p.id), "amber"));
    acts.append(miniBtn("+ IDEA", () => { open = { id: p.id, kind: "idea" }; draw(); }), miniBtn(p.phone ? "☎ ✓" : "☎", () => { open = { id: p.id, kind: "phone" }; draw(); }), miniBtn("×", () => { if (confirm(`Take ${p.name} off the list?`)) removePerson(p.id); }, "del"));
    box.append(who, when, idea, open?.id === p.id ? field(p, open.kind) : acts);
    return box;
  }

  function draw() {
    const all = upcoming(), soon = all.filter(p => p.due && !p.gifted);
    list.replaceChildren(...(all.length ? all.map(personRow) : [el("p", "none", "Nobody yet, Meatbag. Add the people who'd notice if you forgot.")]));
    const next = all.find(p => p.due);
    const text = next ? `${next.name.toUpperCase()} ${next.days ? next.days + "D" : "TODAY"}` : "";
    card.querySelector(".next").textContent = text;
    setReadout("people", text, { badge: soon.length });
  }
  onChange(draw);
  draw();

  addSetting("routines", () => [
    row("People radar", seg(MODES, state.peopleMode || "ask", setPeopleMode)),
    hint(`Warns ${LEAD[3]} days before family, ${LEAD[2]} before friends, ${LEAD[1]} before colleagues. ASK: Core says it and GIFT TASK adds a secret task. AUTO: Jarvis adds the secret task itself.`),
  ]);
}
