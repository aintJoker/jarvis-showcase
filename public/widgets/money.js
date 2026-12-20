// MONEY drawer: subscriptions from the bank's statements (helper: money.js), from tab 2 of drafts/jarvis-next-draft.html.
// Total a month, the month strip (green = payday, amber = charge days), each subscription with its last 3 charges and how
// to cancel it, leaks to watch, yearly charges coming up and what was cancelled this year. The statements are read on the
// PC and never go to Claude; their text is only ever set with textContent. Cash withdrawals are never shown here: only
// ⚙ → private → MONEY lists them. Core says it when a yearly charge to cancel is near, or a cancelled one charges again.
import { el } from "../core/dom.js";
import { setReadout, setOpen } from "../core/dock.js";
import { postJson } from "../core/api.js";
import { addSetting, onSettingsOpen } from "../core/settings-registry.js";
import { refreshSettings } from "../core/settings.js";
import { row, hint, sub, seg, miniButton, stateText } from "../core/settings-ui.js";
import { addSpeaker, refreshSay, SAY } from "../core/core-say.js";

const POLL_MS = 10 * 60 * 1000;
const PAYDAY = 30;
const AROUND_PAYDAY = [30, 31, 1, 2];
const CANCEL_WARN_DAYS = 30;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const kr = n => `${Math.round(n).toLocaleString("nb-NO")} kr`;
const short = day => `${Number(day.slice(8))} ${MONTHS[day.slice(5, 7) - 1]}`;
let data = null, cash = null, onPhone = false;

async function load() {
  try { const r = await fetch("/api/money"); if (r.ok) data = await r.json(); } catch { /* helper restarting: next poll */ }
}
async function post(what, body = {}) {
  const answer = await postJson(`/api/money/${what}`, body).then(r => r.json()).catch(() => ({ ok: false }));
  await load();
  return answer;
}

const li = (cls, ...kids) => { const x = el("li", cls); x.append(...kids); return x; };
const right = (text, warn) => el("span", "r" + (warn ? " warn" : ""), text);
const dot = soon => el("i", "dot" + (soon ? " soon" : ""));
const list = items => { const ul = el("ul", "rows"); ul.append(...items); return ul; };

function subRow(s, redraw) {
  const more = el("span", "more", `LAST ${s.last3.length}: ${s.last3.map(c => kr(c.amount)).join(" · ")}`);
  more.append(el("br"), s.how ? `CANCEL: ${s.how}` : "Not a subscription? ");
  if (!s.labeled) {
    const no = el("button", "mini", "NOT A SUB");
    no.type = "button";
    no.onclick = async e => { e.stopPropagation(); await post("label", { key: s.key, kind: "ignore" }); redraw(); };
    more.append(no);
  }
  const x = li("sub", dot(s.jump), el("span", "name", s.name));
  if (s.tag) x.append(el("span", "tag", s.tag));
  x.append(right(`${s.jump ? `+${s.jump} % · ` : ""}${s.amount} KR · ${s.day}.`, s.jump), more);
  x.onclick = () => x.classList.toggle("open");
  return x;
}

// × on a cancelled row: it wasn't a subscription after all (e.g. an unknown "OF")
function notSub(key, redraw) {
  const no = el("button", "mini", "×");
  no.type = "button";
  no.title = "Not a subscription: hide it";
  no.onclick = async () => { await post("label", { key, kind: "ignore" }); redraw(); };
  return no;
}

function body(redraw) {
  const { subs, total, strip, leaks, yearly, cancelled, saving } = data;
  const sum = el("div", "total");
  sum.append(el("b", null, kr(total)), el("span", null, `A MONTH · ${kr(total * 12).toUpperCase()} A YEAR`));
  const days = new Map(strip.map(d => [d.day, d.names]));
  const bar = el("div", "strip");
  for (let d = 1; d <= 31; d++) {
    const i = el("i", d === PAYDAY ? "pay" : days.has(d) ? "charge" : "");
    i.title = d === PAYDAY ? `${d}. payday` : `${d}. ${(days.get(d) || []).join(", ")}`;
    bar.append(i);
  }
  const near = AROUND_PAYDAY.reduce((n, d) => n + (days.get(d)?.length || 0), 0);
  const note = el("div", "strip-note");
  note.append(el("b", null, "PAYDAY ~30TH"), " · ", el("em", null, `${near} CHARGES HIT 30TH–2ND`));
  const out = [sum, bar, note, list(subs.map(s => subRow(s, redraw)))];
  if (leaks.length) out.push(el("div", "label", "LEAKS TO WATCH"), list(leaks.map(l =>
    li(null, dot(l.warn), el("span", "name", l.name), right(l.perMonth !== undefined ? `~${l.perMonth} KR / MONTH` : l.text.toUpperCase(), l.warn)))));
  if (yearly.length) out.push(el("div", "label", "YEARLY, COMING UP"), list(yearly.map(y =>
    li(null, dot(y.cancel), el("span", "name", y.cancel ? `${y.name} renews` : y.name), right(`${y.amount} KR · ${y.cancel ? "CANCEL BEFORE " : ""}${short(y.next)}`, y.cancel)))));
  if (cancelled.length) out.push(el("div", "label", `CANCELLED THIS YEAR · SAVING ~${saving} KR / MONTH`), list(cancelled.map(c =>
    li("done", `${/ kr$/.test(c.name) ? c.name : `${c.name} ${c.amount} kr`} (until ${MONTHS[c.until.slice(5, 7) - 1].toLowerCase()})`, notSub(c.key, redraw)))));
  return out;
}

export function mount(card) {
  card.innerHTML = `
    <h2><span>Subscriptions</span><span class="h-actions"><span class="sum"></span></span></h2>
    <div class="body"></div>
    <div class="foot"><button type="button" class="btn ghost import">IMPORT STATEMENT</button></div>
    <p class="note"></p>`;
  const box = card.querySelector(".body"), note = card.querySelector(".note"), importBtn = card.querySelector(".import");

  function draw() {
    const has = data?.files > 0;
    box.replaceChildren(...(has ? body(draw) : [el("p", "none", data ? "No statement yet, Sir. Save the bank's CSV in Downloads, then IMPORT STATEMENT." : "Reading statements…")]));
    card.querySelector(".sum").textContent = has ? `${data.total} KR / MO` : "";
    note.textContent = `Save the bank's CSV in Downloads. The sorter (or IMPORT) moves it to Downloads\\Bank, and Jarvis reads it here on the PC. It never goes to Claude.${has ? ` Read: ${short(data.from)} ${data.from.slice(0, 4)} – ${short(data.to)} ${data.to.slice(0, 4)}.` : ""}`;
    setReadout("money", has ? `${data.total} KR` : "", { badge: has ? data.leaks.filter(l => l.warn && l.text).length : 0 });
    refreshSay();
    refreshSettings("money");
  }
  importBtn.onclick = async () => {
    importBtn.textContent = "READING…";
    const r = await post("import");
    importBtn.textContent = !r.ok ? "THE HELPER DIDN'T ANSWER" : r.moved ? `MOVED ${r.moved} · READ ${data.lines} LINES ✓` : `NOTHING NEW IN DOWNLOADS · ${data?.lines ?? 0} LINES`;
    draw();
  };

  addSpeaker(SAY.MONEY, () => {
    if (!data?.files) return null;
    const show = [{ label: "SHOW", run: () => setOpen("money", true) }];
    const again = data.leaks.find(l => l.warn && l.text);
    if (again) return { key: `money-again-${again.key}`, text: `${again.name} ${again.text}, Sir.`, acts: show };
    const y = data.yearly.find(y => y.cancel && y.daysLeft <= CANCEL_WARN_DAYS);
    return y ? { key: `money-yearly-${y.key}-${y.next}`, text: `${y.name} renews in ${y.daysLeft} days (${kr(y.amount)}). Cancel before ${short(y.next).toLowerCase()}, Coolguy.`, acts: show } : null;
  });

  addSetting("money", () => [
    row("Statements", stateText(data?.files ? `${data.files} READ · ${data.lines} LINES` : "NONE YET", !data?.files)),
    hint("Jarvis reads the bank's CSV statements in Downloads\\Bank, here on the PC. Nothing from them goes to Claude."),
    miniButton("IMPORT FROM DOWNLOADS", () => importBtn.click()),
    ...(data?.folder ? [miniButton("OPEN THE BANK FOLDER", () => postJson("/api/open", { target: data.folder }))] : []),
  ]);
  const setOnPhone = async on => { const r = await postJson("/api/money/phone", { on }).catch(() => null); if (r?.ok) onPhone = on; refreshSettings("money"); };
  addSetting("money", () => [
    row("Money on the phone", seg([[false, "OFF"], [true, "ON"]], onPhone, setOnPhone)),
    hint("ON: the phone shows the monthly subscription total, how many, and the next yearly renewal. Nothing else, never cash."),
    ...(cash?.length ? [sub("Cash withdrawn"), ...cash.map(m => row(`${MONTHS[m.month.slice(5) - 1]} ${m.month.slice(0, 4)}`, stateText(kr(m.total))))] : []),
  ], { private: true });
  onSettingsOpen(async () => {
    try {
      const [c, p] = await Promise.all([fetch("/api/money/cash"), fetch("/api/money/phone")]);
      if (c.ok) cash = (await c.json()).months;
      if (p.ok) onPhone = (await p.json()).on === true;
      refreshSettings("money");
    } catch { /* next open */ }
  });

  const refresh = () => load().then(draw);
  refresh();
  setInterval(refresh, POLL_MS);
  card.addEventListener("dockopen", refresh);
}
