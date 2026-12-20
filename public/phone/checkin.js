// The two anchor check-ins (starred idea of drafts/nag-daily-draft.html, D): the card shows up in its window, which the
// PC works out from your shift (core/anchors.js): 15 min after waking or after the night shift ends, and 2 h before bed.
// Three taps: pick the one thing (today's in the morning, tomorrow's in the evening), by when (morning: the promise,
// core/promise.js), then GO / DONE FOR TODAY. They're commands on the PC (day.one, task.nag, day.checkin), so the dashboard must be on.
// The evening one stands in for the PC's wrap-up: open tasks come along tomorrow anyway.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const MAX_CHOICES = 6;

let picked = null, by = "4", shownFor = ""; // the choice in progress, reset when a new window opens
const H = 3600 * 1000;
// The deadline a choice means, as the PC works it out (core/promise.js deadlineFor): rounded up to the hour, never after wind-down
function byTime(choice, bedAt, now = Date.now()) {
  if (choice === "bed") return bedAt;
  const d = new Date(now + Number(choice) * H);
  if (d.getMinutes() || d.getSeconds()) d.setHours(d.getHours() + 1, 0, 0, 0);
  return Math.min(+d, bedAt);
}
const hm = ms => new Date(ms).toTimeString().slice(0, 5);

function windowNow(c, now = Date.now()) {
  if (!c) return null;
  if (!c.morning && now >= c.amFrom && now < c.amTo) return "morning";
  if (!c.evening && now >= c.pmFrom && now < c.pmTo) return "evening";
  return null;
}

export function renderCheckin(data, { act, toast }) {
  const c = data.checkin, which = windowNow(c);
  $("checkinCard").hidden = !which;
  if (!which) return;
  if (shownFor !== c.day + which) { shownFor = c.day + which; picked = c.one || null; by = "4"; }
  const tasks = (data.tasks || []).slice(0, MAX_CHOICES);
  $("checkinKind").textContent = which === "morning" ? "MORNING · 3 TAPS" : "EVENING · 3 TAPS";
  const body = [];
  if (which === "evening") body.push(el("p", "ph-mtext", `${c.doneToday} done today. The rest comes along tomorrow; swipe one away in Tasks to drop it.`));
  body.push(el("p", "ph-sub", which === "morning" ? "1 · Today's one thing:" : "1 · Tomorrow's one thing:"));
  const chips = el("div", "ph-chips");
  for (const t of tasks) {
    const b = el("button", t.id === picked ? "on" : null, t.name);
    b.type = "button";
    b.onclick = () => { picked = picked === t.id ? null : t.id; renderCheckin(data, { act, toast }); };
    chips.append(b);
  }
  body.push(tasks.length ? chips : el("p", "ph-sub", "No open tasks. Add one with the bar below first, or just go."));
  const keys = el("div", "ph-mkeys");
  if (which === "morning" && picked) { // 2 · by when: the promise. Tap the chosen one again for no deadline.
    body.push(el("p", "ph-sub", "2 · Done by when? I'll ask."));
    const times = el("div", "ph-chips"), seen = new Set();
    for (const choice of ["2", "4", "6", "bed"]) {
      const at = byTime(choice, c.pmTo);
      if (seen.has(at)) continue; // late in the day several land on bedtime
      seen.add(at);
      const b = el("button", by === choice ? "on" : null, choice === "bed" ? `BEFORE BED (${hm(at)})` : hm(at));
      b.type = "button";
      b.onclick = () => { by = by === choice ? null : choice; renderCheckin(data, { act, toast }); };
      times.append(b);
    }
    body.push(times);
  }
  const go = el("button", "btn", which === "morning" ? "3 · GO" : "2 · DONE FOR TODAY");
  go.type = "button";
  go.onclick = async () => {
    keys.querySelectorAll("button").forEach(b => { b.disabled = true; });
    if (picked && picked !== c.one && !(await act({ action: "day.one", id: picked }))) return renderCheckin(data, { act, toast });
    if (which === "morning" && picked && by) await act({ action: "promise.by", choice: by });
    if (await act({ action: "day.checkin", choice: which })) toast(which === "morning" ? "Checked in. Go get it, Meatbag." : "Checked in. Wind down, Meatbag.");
  };
  keys.append(go);
  body.push(keys);
  $("checkin").replaceChildren(...body);
}

// The promise card (core/promise.js): today's deadline, DONE / +1 HOUR / NO once it's due, the verdict, and the 14-day strip
const VERDICT = { open: "PROMISED", due: "NOW", kept: "KEPT", late: "KEPT LATE", broken: "BROKEN" };
const LINE = {
  open: p => `By ${hm(p.by)}. I'll ask then, Meatbag.`,
  due: () => "Deadline, Bro. Did you do it?",
  kept: () => "Kept. Green square. Go play, guilt-free.",
  late: () => "Late, but done. Amber square. It counts.",
  broken: () => "Broken. Red square. Do it anyway and it still counts, late.",
};
export function renderPromise(data, { act, toast }) {
  const p = data.promise && { ...data.promise, ...(data.promise.status === "open" && Date.now() >= data.promise.by && { status: "due" }) }; // due by the clock
  $("promiseCard").hidden = !p?.status && !(p?.strip || []).some(Boolean);
  if ($("promiseCard").hidden) return;
  $("promiseState").textContent = p.status ? VERDICT[p.status] : "";
  const body = [];
  if (p.status) {
    body.push(el("p", "ph-mtext ph-promise-name", p.name), el("p", "ph-sub", LINE[p.status](p)));
    if (p.status === "due" || p.status === "broken") {
      const keys = el("div", "ph-mkeys");
      const key = (label, choice, cls) => {
        const b = el("button", cls, label);
        b.type = "button";
        b.onclick = async () => { keys.querySelectorAll("button").forEach(x => { x.disabled = true; }); const a = await act({ action: "promise.answer", choice }); if (a?.note) toast(a.note); };
        keys.append(b);
      };
      key(p.status === "due" ? "DONE" : "DO IT NOW", "done", "btn");
      if (p.status === "due" && !p.extended) key("+1 HOUR", "hour", "btn ghost");
      if (p.status === "due") key("NO", "no", "btn ghost");
      body.push(keys);
    }
  }
  const strip = el("div", "ph-strip");
  strip.append(...(p.strip || []).map((m, i, all) => el("i", (m ? `s-${m}` : "") + (i === all.length - 1 ? " today" : ""))));
  const kept = (p.strip || []).filter(m => m === "k" || m === "l").length, of = (p.strip || []).filter(Boolean).length;
  body.push(strip, el("p", "ph-sub ph-strip-sum", `Last 14 days: ${kept} of ${of} kept`));
  $("promise").replaceChildren(...body);
}

// The check-in push opens /phone/#checkin
export function setupCheckinLinks() {
  const go = () => { $("checkinCard").scrollIntoView({ behavior: "smooth", block: "start" }); if (location.hash === "#checkin") history.replaceState(null, "", "/phone/"); };
  if (location.hash === "#checkin") setTimeout(go, 300);
  addEventListener("hashchange", () => { if (location.hash === "#checkin") go(); });
  navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open === "checkin") go(); });
}
