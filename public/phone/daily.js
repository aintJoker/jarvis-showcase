// The Daily / Week card (option C of drafts/nag-daily-draft.html), in place of the morning and Monday Jarvis mails.
// The PC writes the page on the first ask of the day (daily.js on the helper); while it's being written this asks again
// every few seconds. Everything from the PC is set with textContent: some of it was written by Claude.
// On top: the git lamp's line (git-status.js, counts only), and when it's red a nag (drafts/git-lamp-draft.html, C):
// TONIGHT puts "Commit Jarvis" on the PC's task list, TOMORROW hides the nag on this phone until the next day.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const WAIT_MS = 5000, MAX_WAITS = 30;

const GIT_TASK = "Commit Jarvis", GIT_HIDE_KEY = "jarvis-git-nag-hidden";
const LAMP_COLOURS = { ok: "#39f27a", warn: "#ffb52e", hot: "#ff5d4d" };
const today = () => new Date().toLocaleDateString("en-CA");

let page = "day", waits = 0, timer = null, act = async () => null;

function gitNodes(g) {
  if (!g) return [];
  const line = el("div", "well ph-gitline"), led = el("span", "ph-led");
  led.style.setProperty("--c", LAMP_COLOURS[g.level] || LAMP_COLOURS.ok); // a fixed colour picked by key, set through the CSSOM (the CSP allows no style attributes)
  const text = el("div", null, g.line);
  if (g.last) text.append(el("small", null, `last commit ${new Date(g.last).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`));
  line.append(led, text);
  let hidden = null;
  try { hidden = localStorage.getItem(GIT_HIDE_KEY); } catch { /* private mode: always show */ }
  if (!g.nag || hidden === today()) return [line];
  const nag = el("div", "ph-gitnag"), keys = el("div", "ph-gitkeys");
  const tonight = el("button", "btn", "TONIGHT"), tomorrow = el("button", "btn ghost", "TOMORROW");
  tonight.onclick = async () => {
    tonight.disabled = true;
    const a = await act({ action: "add", name: GIT_TASK });
    if (a?.status === "done") nag.replaceChildren(el("p", "ph-sub", `"${GIT_TASK}" waits in Tasks on the PC.`));
    else tonight.disabled = false;
  };
  tomorrow.onclick = () => { try { localStorage.setItem(GIT_HIDE_KEY, today()); } catch { /* still hide it for now */ } nag.remove(); };
  keys.append(tonight, tomorrow);
  nag.append(el("b", null, "JARVIS · GIT"), el("p", null, g.say), keys);
  return [line, nag];
}

function section(label, ...nodes) {
  const s = el("div", "well ph-dsec");
  s.append(el("div", "ph-dlbl", label), ...nodes.filter(Boolean));
  return s;
}
const para = (text, cls) => (text ? el("p", cls || "ph-dtext", text) : null);
function list(items) {
  const ul = el("ul", "ph-dlist");
  ul.append(...items.map(i => el("li", null, i)));
  return items.length ? ul : null;
}

// The page as nodes; the phone and the dashboard's TODAY card share the shape (public/widgets/daily.js draws it too)
export function pageNodes(p) {
  if (p.kind === "week") {
    const score = el("div", "well ph-dscore");
    for (const [n, label] of [[p.score?.workouts, "WORKOUTS"], [p.score?.skipped, "SKIPPED"], [p.score?.energy, "ENERGY"]]) {
      const c = el("div"); c.append(el("b", null, String(n ?? "–")), el("span", null, label)); score.append(c);
    }
    return [score, section("LAST WEEK", para(p.note)), section("TRAINING THIS WEEK", para((p.plan || []).join(" · "))),
      section("COMING UP", list(p.coming || []) || para("Nothing in the calendar yet.")), section("BUILD IDEAS", list(p.ideas || [])),
      section("CODING CONCEPT OF THE WEEK", para(p.concept?.name, "ph-dbig"), para(p.concept?.text))];
  }
  return [section("YESTERDAY", para(p.yesterday)), section("TODAY'S ONE THING", para(p.one, "ph-dbig"), para((p.plus || []).length ? "Then: " + p.plus.join(" · ") : "")),
    section(`TODAY${p.shift ? " · " + p.shift.toUpperCase() : ""}`, para(`Workout: ${p.workout}.`), list([...(p.allDay || []), ...(p.today || [])])),
    section("FROM JARVIS", para(p.note)), section("TIP", para(p.tip))];
}

async function load() {
  clearTimeout(timer);
  $("dailyKind").textContent = page === "week" ? "WEEK ▸ DAY" : "DAY ▸ WEEK";
  let a = null;
  try {
    const r = await fetch(`/phone/api/daily?page=${page}`, { credentials: "same-origin", cache: "no-store" });
    a = r.ok ? await r.json() : null;
  } catch { /* PC offline: the lamp says so */ }
  const box = $("daily"), git = gitNodes(a?.git); // the git line shows even before the page is written
  if (a?.page) { waits = 0; box.replaceChildren(...git, ...pageNodes(a.page)); return; }
  if (a?.writing && waits++ < MAX_WAITS) { box.replaceChildren(...git, el("p", "ph-sub", "Jarvis is writing it…")); timer = setTimeout(load, WAIT_MS); return; }
  box.replaceChildren(...git, el("p", "ph-sub", a?.empty || "Can't reach the PC."));
}

export function setupDaily(opts = {}) {
  if (opts.act) act = opts.act;
  $("dailyKind").addEventListener("click", () => { page = page === "day" ? "week" : "day"; waits = 0; load(); });
  load();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); }); // a new day, a page written meanwhile
}
