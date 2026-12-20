// DAILY (first card in the TODAY drawer): the Daily page, or Monday's Week page, that replaced the Jarvis mails
// (option C of drafts/nag-daily-draft.html). The helper writes it on the first ask of the day (daily.js); the phone shows
// the same page, drawn by the same pageNodes() (public/phone/daily.js). Core says "Today's paper is in" until it's read.
import { state, save, today } from "../core/store.js";
import { el } from "../core/dom.js";
import { setReadout, setOpen } from "../core/dock.js";
import { addSpeaker, SAY, refreshSay, onSayChange } from "../core/core-say.js";
import { pageNodes } from "../phone/daily.js";
import { codeword } from "../core/nags.js";

// Proof of done: a nag dodged for an hour takes this word on the phone. Only this card shows it, so you have to come to the PC.
// The word arrives with the nag view (core/nags.js), which may load after the page: it's filled in whenever that changes.
const wordBox = el("div", "well ph-dsec codeword"), wordText = el("p", "ph-dbig");
wordBox.append(el("div", "ph-dlbl", "TODAY'S CODEWORD · PROOF FOR A DODGED NAG"), wordText);
const showWord = () => { wordText.textContent = codeword(); wordBox.hidden = !codeword(); };

const WAIT_MS = 5000, MAX_WAITS = 30;
const CHECK_MS = 15 * 60 * 1000; // a new day's page: ask now and then, so Core can say it's in

export function mount(card) {
  card.innerHTML = `<h2><span>Daily</span><span class="h-actions"><button type="button" class="kind">DAY ▸ WEEK</button></span></h2><div class="paper"></div>`;
  const paper = card.querySelector(".paper"), kind = card.querySelector(".kind");
  let page = "day", waits = 0, timer = null, written = null; // written: the day whose page is in

  async function load() {
    clearTimeout(timer);
    kind.textContent = page === "week" ? "WEEK ▸ DAY" : "DAY ▸ WEEK";
    let a = null;
    try { const r = await fetch(`/api/daily?page=${page}`); a = r.ok ? await r.json() : null; } catch { /* helper down */ }
    if (a?.page) {
      waits = 0;
      paper.replaceChildren(...(page === "day" ? [wordBox] : []), ...pageNodes(a.page));
      if (page === "day") { written = a.page.day; setReadout("daily", "IN"); refreshSay(); }
      return;
    }
    if (a?.writing && waits++ < MAX_WAITS) { paper.replaceChildren(el("p", "note", "Jarvis is writing it…")); timer = setTimeout(load, WAIT_MS); return; }
    paper.replaceChildren(el("p", "note", a?.empty || "Can't reach the helper."));
  }

  kind.onclick = () => { page = page === "day" ? "week" : "day"; waits = 0; load(); };
  addSpeaker(SAY.OFFER - 5, () => (written === today() && state.dailyRead !== today()
    ? { key: `daily-${today()}`, text: "📰 Today's paper is in. Two minutes, Sir.", acts: [{ label: "READ", run: () => { state.dailyRead = today(); save(); page = "day"; setOpen("daily", true); load(); } }] }
    : null));
  showWord();
  onSayChange(showWord);
  load();
  setInterval(() => { if (written !== today()) { page = "day"; load(); } }, CHECK_MS);
}
