// The Nag card (options A + B of drafts/nag-daily-draft.html): everything nagging you that has started, oldest first.
// Tasks with a 🔔 (names from today's tasks), and the PC's own: a 💊 dose not ticked 30 min after its time, a bill due
// within 3 days. DONE ticks the task through the PC's command layer, logs the dose (/phone/api/med) or marks the bill paid
// (/phone/api/nag/bill). Proof of done: a nag dodged for an hour (view.proofRung) needs a photo, which stays on this
// phone and is never sent, or today's codeword from the dashboard's Daily card (/phone/api/nag/proof). SNOOZE asks for a
// reason from the PC's fixed list. The Jarvis icon's red number is the open nags (sw.js sets it from a push too).
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const post = (url, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
const hm = ms => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const LINES = ["The one you keep dodging:", "Still here:", "Remember this one?"];
const HOUR = 3600000;

let asking = null, proving = null; // the nag whose snooze reasons / proof step is open
let ctx = null;                   // { data, act, toast, refresh } from the last render

// Same ladder as the PC: rung 1 at the start, then +20, +40, +60 min, then one more every 30 min
const rungAt = ms => { const m = Math.max(0, ms) / 60000; return m <= 60 ? Math.floor(m / 20) + 1 : 4 + Math.floor((m - 60) / 30); };

// Started nags with their names: tasks get theirs from today's tasks, the PC's own carry one
function startedNags(data, now = Date.now()) {
  const names = new Map((data.tasks || []).map(t => [t.id, t.name]));
  return (data.nags?.list || []).map(n => ({ ...n, name: n.name || names.get(n.id) })).filter(n => n.since <= now && n.name).sort((a, b) => a.since - b.since);
}

function setBadge(n) {
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* not a Home Screen app */ }
}

const redraw = () => ctx && renderNags(ctx.data, ctx);

async function postAndSay(url, body, ok) {
  try {
    const r = await post(url, body);
    const a = await r.json().catch(() => ({}));
    ctx.toast(r.ok ? ok : a.error || "The PC refused.");
    return r.ok;
  } catch { ctx.toast("Can't reach the PC."); return false; }
}

// DONE for real: the right thing for each kind
async function finish(n) {
  proving = null;
  document.activeElement?.blur(); // let the card redraw (renderNags waits while the codeword field has focus)
  const ok = n.kind === "med" ? await postAndSay("/phone/api/med", { title: n.title, start: n.start, taken: true }, `💊 Logged. Good, Meatbag.`)
    : n.kind === "bill" ? await postAndSay("/phone/api/nag/bill", { id: n.id }, "💸 Marked paid on the PC.")
    : !!(await ctx.act({ action: "tick", id: n.id }));
  if (ok && !n.kind) ctx.toast(`✓ ${n.name}. Finally.`);
  ctx.refresh();
}

function proofBox(n) {
  const box = el("div", "ph-proof");
  box.append(el("p", "ph-sub", "You dodged this for an hour. Proof, please: a photo (it stays on this phone) or today's codeword from the Daily card on the PC."));
  const photo = el("label", "btn", "📷 PHOTO");
  const file = el("input");
  file.type = "file"; file.accept = "image/*"; file.setAttribute("capture", "environment"); file.hidden = true;
  file.onchange = () => { if (file.files?.length) { file.value = ""; finish(n); } }; // nothing is read or sent: taking it is the proof
  photo.append(file);
  const word = el("input", "ph-word");
  word.type = "text"; word.placeholder = "codeword"; word.autocomplete = "off"; word.autocapitalize = "none"; word.maxLength = 20;
  const check = el("button", "btn ghost", "CHECK");
  check.type = "button";
  check.onclick = async () => { check.disabled = true; if (await postAndSay("/phone/api/nag/proof", { word: word.value }, "Codeword accepted.")) finish(n); else check.disabled = false; };
  const keys = el("div", "ph-mkeys");
  keys.append(photo, word, check);
  box.append(keys);
  return box;
}

function snoozeChips(n, view) {
  const chips = el("div", "ph-chips");
  for (const [key, label] of Object.entries(view.reasons || {})) {
    const c = el("button", null, label);
    c.type = "button";
    c.onclick = async () => {
      chips.querySelectorAll("button").forEach(b => { b.disabled = true; });
      await postAndSay("/phone/api/nag/snooze", { id: n.id, reason: key }, `Fine. Back at ${hm(Date.now() + HOUR)}.`);
      asking = null;
      ctx.refresh();
    };
    chips.append(c);
  }
  return chips;
}

function nagRow(n, i, view, now) {
  const box = el("div", "well ph-nag");
  const snoozed = view.snoozed?.[n.id];
  const min = Math.round((now - n.since) / 60000);
  const proof = view.proof && n.kind !== "med" && rungAt(now - n.since) >= (view.proofRung || 4);
  box.append(el("p", "ph-sub", n.kind === "med" ? "Medicine, not logged:" : n.kind === "bill" ? `Due ${n.due}:` : LINES[i % LINES.length]), el("p", "ph-nagname", n.name),
    el("p", "ph-sub", snoozed ? `Snoozed (“${snoozed.reason}”) until ${hm(snoozed.until)}.` : `Since ${hm(n.since)} · ${min < 1 ? "just now" : `${min} min`}${proof ? " · proof needed" : ""}`));
  const keys = el("div", "ph-mkeys");
  const done = el("button", "btn", n.kind === "bill" ? "PAID" : n.kind === "med" ? "TAKEN" : "DONE");
  done.type = "button";
  done.onclick = () => { if (proof) { proving = proving === n.id ? null : n.id; redraw(); } else { done.disabled = true; finish(n); } };
  keys.append(done);
  if (!snoozed && view.snoozesLeft > 0) {
    const sn = el("button", "btn ghost", "SNOOZE 1 H");
    sn.type = "button";
    sn.onclick = () => { asking = asking === n.id ? null : n.id; redraw(); };
    keys.append(sn);
  }
  box.append(keys);
  if (proving === n.id) box.append(proofBox(n));
  if (asking === n.id) box.append(snoozeChips(n, view));
  return box;
}

// act(body): the page's tap → command function; toast(text); refresh(): fetch today again
export function renderNags(data, { act, toast, refresh }) {
  ctx = { data, act, toast, refresh };
  if (document.activeElement?.classList.contains("ph-word")) return; // the minute's refresh mustn't wipe a half-typed codeword
  const card = $("nagCard"), now = Date.now();
  const nags = startedNags(data, now), view = data.nags || {};
  setBadge(nags.length);
  card.hidden = !nags.length;
  if (!nags.length) return;
  $("nagCount").textContent = `${nags.length} OPEN · ${view.snoozesLeft ?? 0} SNOOZE${view.snoozesLeft === 1 ? "" : "S"} LEFT`;
  $("nags").replaceChildren(...nags.map((n, i) => nagRow(n, i, view, now)));
}

// A tapped nag push (sw.js posts { open: "nag" }) or /phone/#nag scrolls to the card
export function setupNagLinks() {
  const go = () => { $("nagCard").scrollIntoView({ behavior: "smooth", block: "start" }); if (location.hash === "#nag") history.replaceState(null, "", "/phone/"); };
  if (location.hash === "#nag") setTimeout(go, 300);
  navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open === "nag") go(); });
  addEventListener("hashchange", () => { if (location.hash === "#nag") go(); });
}
