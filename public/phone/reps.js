// The reps session screen (option A · RING of drafts/reps-reminder-draft.html) and the phone's notifications switch.
// The screen opens from a tapped push (sw.js sends "reps"), from /phone/#reps, or by double-tapping the JARVIS label at
// the top. A ring fills while you HOLD and drains while you RELAX; a finished session is counted on the PC
// (/phone/api/reps/done). Only the codeword ever shows: the PC sends the title, and nothing here names the exercise.
const RING = 528;                // the ring's length: 2πr with r = 84, as in the draft
const TICK_MS = 100;
const DOUBLE_TAP_MS = 400;
const NICKS = ["Sir", "Dude", "Bro", "Coolguy", "Meatbag"];

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (tag, attrs) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const post = (url, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
const hm = d => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

let info = null, stop = null, wake = null, toast = () => {};

async function load() {
  try {
    const r = await fetch("/phone/api/reps", { credentials: "same-origin", cache: "no-store" });
    info = r.ok ? await r.json() : null;
  } catch { info = null; }
  renderSwitch();
  return info;
}

// ---- the session: HOLD then RELAX, `reps` times; onTick gets the phase, seconds left and how full the ring is ----
function session({ reps, hold, relax }, onTick, onDone) {
  let rep = 0, phase = "hold", left = hold, stopped = false;
  onTick({ rep, phase, left, frac: 0 });
  const t = setInterval(() => {
    if (stopped) return;
    left -= TICK_MS / 1000;
    if (left <= 0.001) {
      if (phase === "hold") { phase = "relax"; left = relax; }
      else { rep++; phase = "hold"; left = hold; if (rep >= reps) { clearInterval(t); onDone(); return; } }
    }
    const total = phase === "hold" ? hold : relax;
    onTick({ rep, phase, left, frac: phase === "hold" ? 1 - left / total : left / total });
  }, TICK_MS);
  return () => { stopped = true; clearInterval(t); };
}

// Keeps the screen on while counting, where the phone allows it (iOS 16.4+); a refusal changes nothing
async function holdScreen(on) {
  try {
    if (on && !wake && navigator.wakeLock) wake = await navigator.wakeLock.request("screen");
    else if (!on && wake) { await wake.release(); wake = null; }
  } catch { wake = null; }
}

function build() {
  const box = $("reps");
  const fill = svg("circle", { cx: 100, cy: 100, r: 84, class: "ph-ring-fill" });
  const ring = svg("svg", { viewBox: "0 0 200 200", class: "ph-ring" });
  ring.append(svg("circle", { cx: 100, cy: 100, r: 84, class: "ph-ring-track" }), fill);
  const title = el("span", null, info.title), count = el("span", "h-actions", `${info.done} / ${info.perDay} TODAY`);
  const h2 = el("h2"); h2.append(title, count);
  const phase = el("div", "ph-ring-phase", "READY"), sec = el("div", "ph-ring-sec", "—");
  const mid = el("div", "ph-ring-mid"); mid.append(phase, sec);
  const wrap = el("div", "ph-ring-wrap"); wrap.append(ring, mid);
  const go = el("button", "btn", "Start"), later = el("button", "btn ghost", "Later");
  go.type = later.type = "button";
  const keys = el("div", "ph-ring-keys"); keys.append(go, later);
  const note = el("p", "ph-sub ph-ring-note", `${info.reps} reps · hold ${info.hold} s · relax ${info.relax} s · about ${Math.max(1, Math.round(info.reps * (info.hold + info.relax) / 60))} min`);
  const card = el("section", "card ph-ring-card"); card.append(h2, wrap, keys, note);
  box.replaceChildren(card);
  fill.style.strokeDashoffset = RING;

  go.onclick = () => {
    if (stop) { stop(); stop = null; holdScreen(false); go.textContent = "Start"; phase.textContent = "PAUSED"; return; }
    go.textContent = "Stop";
    holdScreen(true);
    stop = session(info, ({ rep, phase: p, left, frac }) => {
      card.classList.toggle("relax", p === "relax");
      fill.style.strokeDashoffset = RING * (1 - frac);
      phase.textContent = p.toUpperCase();
      sec.textContent = Math.ceil(left);
      count.textContent = `${rep} / ${info.reps}`;
    }, async () => {
      stop = null; holdScreen(false);
      card.classList.remove("relax");
      fill.style.strokeDashoffset = 0;
      phase.textContent = "DONE"; sec.textContent = "✓"; go.textContent = "Close";
      go.onclick = close;
      try {
        const r = await post("/phone/api/reps/done", {});
        const answer = r.ok ? await r.json() : null;
        info.done = answer?.done ?? info.done + 1;
        const nick = NICKS[new Date().getDate() % NICKS.length];
        note.textContent = `Nice one, ${nick}. ${Math.min(info.done, info.perDay)} of ${info.perDay} done at ${hm(new Date())}.`;
        count.textContent = `${info.done} / ${info.perDay} TODAY`;
      } catch { note.textContent = "Done, but the PC didn't hear it. It counts anyway, Meatbag."; }
    });
  };
  later.onclick = close;
}

async function openReps() {
  if (!(await load())) return toast("Can't reach the PC.");
  $("reps").hidden = false;
  document.body.classList.add("ph-reps-open");
  build();
}
function close() {
  if (stop) { stop(); stop = null; }
  holdScreen(false);
  $("reps").hidden = true;
  document.body.classList.remove("ph-reps-open");
  if (location.hash === "#reps") history.replaceState(null, "", "/phone/");
}

// ---- notifications: on and off for this phone ----
const pushReady = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = b64 => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

function renderSwitch() {
  const b = $("pushSwitch");
  if (!b) return;
  b.hidden = !info;
  b.textContent = info?.push?.on ? "Notifications on" : "Turn on notifications";
}

async function turnOn() {
  if (!pushReady()) return toast(navigator.standalone === false ? "Open Jarvis from the Home Screen icon first." : "This phone can't get notifications here (iOS 16.4+ from the Home Screen icon).");
  // iOS only asks while the tap is still fresh, so this comes before anything that waits
  const asked = Notification.requestPermission();
  try {
    const reg = await navigator.serviceWorker.register("/phone/sw.js", { scope: "/phone/" });
    if (await asked !== "granted") return toast("Notifications are blocked. Settings → Notifications → Jarvis.");
    await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe(); // the PC's key may have changed since; a fresh one always matches
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(info.push.key) });
    const r = await post("/phone/api/push/subscribe", sub.toJSON());
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "The PC refused it.");
    toast("Notifications on. Only codewords, Sir.");
  } catch (e) {
    // The old subscription may already be gone here: tell the PC, so it doesn't show "on" for an address that's dead
    await post("/phone/api/push/unsubscribe", {}).catch(() => {});
    toast("Couldn't turn them on: " + (e.message || "unknown error"));
  }
  load();
}

async function turnOff() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration("/phone/");
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
    await post("/phone/api/push/unsubscribe", {});
    toast("Notifications off.");
  } catch { toast("Can't reach the PC."); }
  load();
}

// Wires it all up once the phone is paired. show(text) is the page's toast.
let wired = false;
export function setupReps(showToast) {
  toast = showToast;
  if (wired) return void load(); // pairing again calls this a second time: the listeners are there already
  wired = true;
  load().then(() => { if (location.hash === "#reps") openReps(); });
  if (pushReady()) navigator.serviceWorker.register("/phone/sw.js", { scope: "/phone/" }).catch(() => {});
  navigator.serviceWorker?.addEventListener("message", e => { if (e.data?.open === "reps") openReps(); });
  addEventListener("hashchange", () => { if (location.hash === "#reps") openReps(); });
  $("pushSwitch").addEventListener("click", () => (info?.push?.on ? (confirm("Turn notifications off on this phone?") && turnOff()) : turnOn()));
  let lastTap = 0;
  $("day").addEventListener("click", () => {
    const now = Date.now();
    if (now - lastTap < DOUBLE_TAP_MS) { lastTap = 0; openReps(); } else lastTap = now;
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
}
