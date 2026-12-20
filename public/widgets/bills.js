// BILLS (dock key): the bill radar's list (helper: bill-radar.js), from option A of drafts/routines-draft.html.
// Each bill has a status light (red late, amber due within 3 days, blue later), KID copies the KID for the bank app,
// PAID ticks it off. Invoice PDFs the Downloads sorter put in Downloads\Bills without a bill yet are listed with ADD.
// Jarvis never opens a PDF (fake ones carry trojans): FOLDER opens the Bills folder, and you decide what to open.
// NEW SENDER: the first bill from that mail domain, worth a second look before paying. Jarvis never pays: eFaktura / AvtaleGiro does, or you do in the bank app. Bill text comes from mail, so it's only
// ever set with textContent.
import { el } from "../core/dom.js";
import { setReadout } from "../core/dock.js";
import { postJson } from "../core/api.js";
import { getRoutines, onRoutinesChange, routinePost } from "../core/routines.js";

const SOON_DAYS = 3;
const COPIED_MS = 1200;
const money = (amount, currency) => `${amount.toLocaleString("nb-NO")} ${currency === "NOK" ? "kr" : currency}`;
const whenText = days => days < 0 ? `${-days} DAY${days < -1 ? "S" : ""} LATE` : days === 0 ? "DUE TODAY" : `DUE IN ${days} DAY${days > 1 ? "S" : ""}`;

export function mount(card) {
  card.innerHTML = `
    <h2><span>Bills</span><span class="h-actions"><span class="due"></span></span></h2>
    <ul class="list"></ul>
    <div class="files"></div>
    <form class="add" hidden>
      <input name="payee" type="text" placeholder="Payee" maxlength="40" autocomplete="off">
      <input name="amount" type="text" placeholder="Amount" inputmode="decimal" autocomplete="off">
      <input name="due" type="date">
      <input name="kid" type="text" placeholder="KID (optional)" inputmode="numeric" autocomplete="off">
      <button class="btn">Save</button>
      <p class="error note"></p>
    </form>
    <div class="foot"><button type="button" class="btn ghost scan">SCAN MAIL</button><button type="button" class="btn ghost toggle">ADD</button></div>
    <p class="note">Jarvis never pays. eFaktura / AvtaleGiro pays, or you do in the bank app.</p>`;
  const list = card.querySelector(".list"), files = card.querySelector(".files"), form = card.querySelector(".add"), error = card.querySelector(".error");
  let linkFile = null; // the invoice file an ADD from the files list is for

  const openForm = file => { linkFile = file; form.hidden = false; error.textContent = ""; form.payee.focus(); };
  card.querySelector(".toggle").onclick = () => form.hidden ? openForm(null) : (form.hidden = true);
  card.querySelector(".scan").onclick = async e => {
    if (getRoutines().routines.find(r => r.id === "bills")?.mode === "off") { e.target.textContent = "SWITCH IT ON IN ⚙"; return; }
    e.target.textContent = "SCANNING…";
    await routinePost("run", { id: "bills" });
    e.target.textContent = "SCAN MAIL";
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const body = { payee: form.payee.value, amount: Number(form.amount.value.replace(",", ".")), due: form.due.value, kid: form.kid.value, file: linkFile ?? undefined };
    const r = await routinePost("bill-add", body);
    if (!r.ok) { error.textContent = r.error; return; }
    form.reset();
    form.hidden = true;
  };

  function billRow(b) {
    const li = el("li", "bill" + (b.paid ? " paid" : ""));
    const light = b.paid ? "" : b.daysLeft < 0 ? "late" : b.daysLeft <= SOON_DAYS ? "soon" : "later";
    const meta = el("div", "meta", `${b.due} · ${b.paid ? "PAID" : whenText(b.daysLeft)}`);
    if (b.jump) meta.append(el("span", "jump", ` · +${b.jump}% VS LAST`));
    if (b.newSender) meta.append(Object.assign(el("span", "jump", ` · NEW SENDER ${b.from}`), { title: "The first bill from this address. Check it's real before you pay." }));
    const acts = el("div", "acts");
    if (b.kid) {
      const kid = el("button", "mini", "KID");
      kid.title = b.kid;
      kid.onclick = () => navigator.clipboard.writeText(b.kid).then(() => { kid.textContent = "COPIED"; setTimeout(() => { kid.textContent = "KID"; }, COPIED_MS); });
      acts.append(kid);
    }
    const paid = el("button", "mini", b.paid ? "UNPAY" : "PAID");
    paid.onclick = () => routinePost("bill-set", { id: b.id, paid: !b.paid });
    acts.append(paid);
    acts.querySelectorAll("button").forEach(x => { x.type = "button"; });
    li.append(el("i", "dot " + light), el("span", "payee", b.payee), el("span", "amount", money(b.amount, b.currency)), meta, acts);
    return li;
  }

  function fileRow(name) {
    const row = el("div", "file"), add = el("button", "mini", "ADD");
    add.type = "button";
    add.onclick = () => openForm(name);
    row.append(el("span", null, name), add);
    return row;
  }
  function filesLabel(folder) {
    const label = el("div", "label", "INVOICE FILES WITHOUT A BILL"), open = el("button", "mini", "FOLDER");
    open.type = "button";
    open.title = "Open Downloads\\Bills. Only open a PDF you expected, from a sender you know.";
    open.onclick = () => postJson("/api/open", { target: folder });
    label.append(open);
    return label;
  }

  onRoutinesChange(({ bills: { bills, files: pdfs, folder } }) => {
    const due = bills.filter(b => !b.paid && b.daysLeft <= SOON_DAYS).length;
    card.querySelector(".due").textContent = due ? `${due} DUE` : bills.length ? "ALL PAID" : "";
    list.replaceChildren(...(bills.length ? bills.map(billRow) : [el("li", "none", "No bills yet, Coolguy. Switch on the bill radar in ⚙, or ADD one.")]));
    files.replaceChildren(...(pdfs.length ? [filesLabel(folder), ...pdfs.map(fileRow)] : []));
    setReadout("bills", due ? `${due} DUE` : bills.length ? "OK" : "", { badge: bills.filter(b => !b.paid && b.daysLeft <= 0).length });
  });
}
