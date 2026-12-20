// The info rail: small LED gauges down the right edge for quick checks — CPU, RAM, GPU, network,
// disk (from /api/system, see system-stats.js), then your Claude plan: % of the 5-hour and the weekly
// limit used, and when the 5-hour limit resets (/api/claude-limits, see claude-limits.js).
// Gauges turn amber over 70 % and red over 90 %. Hover one for details and
// the last minute as a graph; click to pin that open.
// Under the plan: GIT, the git lamp for this repo (/api/git, see git-status.js and rail-git.js).
// Above the weather: SINCE, an elapsed timer you start and reset from its pinned card (rail-since.js).
// The current weather sits near the bottom (/api/weather, see weather.js), and last comes the ⚙ for the
// settings panel, where the gauges' alert switches and the weather's place live.
import { el, hm } from "./dom.js";
import { weatherIcon, describe } from "./weather-icons.js";
import { sinceTag, renderSinceTag, sinceDetails, sinceClosed, sinceView, tickSince } from "./rail-since.js";
import { gitTag, renderGitTag, gitDetails } from "./rail-git.js";
import { postJson } from "./api.js";
import { onHostCommand } from "./host.js";
import { setupSettings, refreshSettings } from "./settings.js";
import { addSetting } from "./settings-registry.js";
import { row as settingRow, toggle, hint, stateText, lineForm } from "./settings-ui.js";

const POLL_MS = 2000, USAGE_POLL_MS = 60 * 1000, GIT_POLL_MS = 60 * 1000, WEATHER_POLL_MS = 10 * 60 * 1000, HISTORY = 30; // 30 points x 2 s = the last minute
const SEGMENTS = 10;
const SINCE_TICK_MS = 1000;
const ALERT_LABELS = { cpu: "CPU stays high", ram: "RAM stays high", gpu: "GPU runs hot", disk: "C: disk nearly full" }; // gauges with a health-alert switch
const ALERT_KINDS = Object.keys(ALERT_LABELS);
const TAGS = [
  { id: "cpu", label: "CPU" }, { id: "ram", label: "RAM" }, { id: "gpu", label: "GPU" },
  { id: "net", label: "NET", net: true }, { id: "disk", label: "DISK" },
  { id: "claude", label: "5H", sep: true, plan: true }, { id: "week", label: "WEEK", plan: true },
  { id: "reset", label: "RESET", plan: true, clock: true },
];

const GB = 1024 ** 3;
const gb = b => (b / GB).toFixed(b >= 100 * GB ? 0 : 1) + " GB";
const size = b => b >= GB ? gb(b) : Math.round(b / 1024 ** 2) + " MB";
// Network speed: compact for the rail ("48K", "2.3M"), spelled out for the details card
const rateShort = b => b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(1) + "M" : Math.round(b / 1024) + "K";
const rate = b => b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(1) + " MB/s" : Math.round(b / 1024) + " KB/s";
const span = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

export function setupRail() {
  const rail = el("aside", "rail"), pop = el("div", "rail-pop");
  document.body.append(rail, pop);
  document.documentElement.classList.add("has-rail");
  const nodes = {}, history = Object.fromEntries(TAGS.map(t => [t.id, []]));
  let sys = null, limits = null, weather = null, git = null, pinned = null, hovered = null;
  let alerts = {}; // which gauges send health alerts: { cpu: true, ... }
  let userAway = false; // nobody at the PC (host/presence.ps1)
  // Hovering shows a tag's details card, clicking pins it open
  const pinnable = (node, id) => {
    node.onmouseenter = () => { hovered = id; showPop(); };
    node.onclick = () => { pinned = pinned === id ? null : id; showPop(); };
  };

  for (const t of TAGS) {
    if (t.sep) rail.append(el("hr"));
    const tag = el("div", "tag tag-" + t.id);
    tag.append(el("span", "lb", t.label));
    if (t.net) tag.append(el("span", "net"));
    else if (t.clock) tag.append(el("span", "clock", "–"), el("span", "in"));
    else {
      const gauge = el("span", "gauge");
      for (let i = 0; i < SEGMENTS; i++) gauge.append(el("i"));
      tag.append(gauge, el("span", "v"));
    }
    pinnable(tag, t.id);
    rail.append(tag);
    nodes[t.id] = tag;
  }
  // The git lamp, under the Claude plan
  rail.append(el("hr"));
  const gitNode = gitTag();
  pinnable(gitNode, "git");
  rail.append(gitNode);
  nodes.git = gitNode;
  // Elapsed timer, pushed down to sit just above the weather
  const since = sinceTag();
  pinnable(since, "since");
  rail.append(since);
  nodes.since = since;
  // Weather, at the bottom of the rail: icon, temperature, place
  const wx = el("div", "tag tag-weather");
  wx.append(el("span", "wx"), el("span", "v", "–"), el("span", "place"));
  pinnable(wx, "weather");
  rail.append(wx);
  nodes.weather = wx;
  rail.onmouseleave = () => { hovered = null; showPop(); };
  // The ⚙: a details card mustn't sit on top of the panel it opens
  const gear = setupSettings();
  gear.addEventListener("mouseenter", () => { hovered = null; showPop(); });
  gear.addEventListener("click", () => { pinned = null; showPop(); });
  rail.append(gear);
  addSetting("weather", weatherSetting);
  addSetting("alerts", alertSettings);

  // ---- values ----
  function values() {
    const v = {};
    if (sys) {
      v.cpu = sys.cpu;
      v.ram = sys.mem.used / sys.mem.total * 100;
      v.gpu = sys.gpu ? sys.gpu.util : null;
      v.net = sys.net ? sys.net.rx : null;
      v.disk = sys.disk?.size ? (1 - sys.disk.free / sys.disk.size) * 100 : null;
    }
    // A limit whose reset time has passed starts again from 0 (until the next reading)
    const used = w => (w ? (Date.now() > w.resetsAt ? 0 : w.used * 100) : null);
    v.claude = used(limits?.five);
    v.week = used(limits?.week);
    v.reset = limits?.five && Date.now() < limits.five.resetsAt ? limits.five.resetsAt : null;
    return v;
  }

  function render() {
    const v = values();
    for (const t of TAGS) {
      const tag = nodes[t.id], value = v[t.id];
      tag.classList.toggle("off", value == null);
      if (t.net) {
        tag.querySelector(".net").innerHTML = "";
        tag.querySelector(".net").append(el("b", null, "↓"), sys?.net ? rateShort(sys.net.rx) : "–", el("br"), el("i", null, "↑"), sys?.net ? rateShort(sys.net.tx) : "–");
        continue;
      }
      if (t.clock) {
        tag.querySelector(".clock").textContent = value == null ? "–" : hm(new Date(value));
        tag.querySelector(".in").textContent = value == null ? "" : span(value - Date.now()).replace(" ", "");
        continue;
      }
      const pct = value ?? 0;
      tag.querySelectorAll(".gauge i").forEach((seg, k) => seg.classList.toggle("lit", k < Math.round(pct / 10)));
      tag.querySelector(".v").textContent = value == null ? "–" : Math.round(pct) + "%";
      tag.classList.toggle("warn", pct >= 70 && pct < 90);
      tag.classList.toggle("hot", pct >= 90);
    }
    renderWeather();
    showPop();
  }

  function renderWeather() {
    const w = weather, ok = w?.temp != null;
    wx.classList.toggle("off", !ok);
    wx.classList.toggle("cold", ok && w.temp <= 0);
    wx.querySelector(".wx").innerHTML = ok ? weatherIcon(w.code, w.day) : ""; // our own fixed SVG, chosen by a number
    wx.querySelector(".v").textContent = ok ? Math.round(w.temp) + "°" : "–";
    wx.querySelector(".place").textContent = w?.place?.name || "";
    wx.title = ok ? `${describe(w.code)} · ${w.place.name}` : "";
  }

  // ---- details card ----
  const row = (k, val) => { const r = el("div", "row"); r.append(el("span", null, k), el("b", null, val)); return r; };

  function showPop() {
    // Don't rebuild the card while you type (a place, a timer name); a clicked button also keeps focus, so only inputs count
    if (document.activeElement?.tagName === "INPUT" && pop.contains(document.activeElement)) return;
    const id = pinned ?? hovered;
    for (const [key, node] of Object.entries(nodes)) node.classList.toggle("pinned", key === pinned);
    if (pinned !== "since") sinceClosed();
    pop.classList.toggle("interactive", pinned === "since" || pinned === "git"); // the cards with things to click: start/reset, COPY
    for (const kind of ALERT_KINDS) nodes[kind].classList.toggle("muted", alerts[kind] === false);
    if (id !== "since") delete pop.dataset.since;
    if (id !== "git") delete pop.dataset.git; // another card: SINCE is built fresh next time
    if (!id) return pop.classList.remove("show");
    if (id === "weather") pop.replaceChildren(...weatherDetails());
    else if (id === "git") {
      // Rebuilt only when the reading or the pin changes, so a COPY click isn't swallowed by the 2-second redraw
      const key = `${git?.at}|${pinned === "git"}`;
      if (pop.dataset.git !== key) pop.replaceChildren(...gitDetails(git, pinned === "git"));
      pop.dataset.git = key;
    }
    else if (id === "since") {
      const view = sinceView(pinned === "since");
      if (pop.dataset.since === view) tickSince(pop);
      else pop.replaceChildren(...sinceDetails(pinned === "since", () => { renderSinceTag(since); showPop(); }));
      pop.dataset.since = view;
    }
    else {
      const t = TAGS.find(t => t.id === id), [big, unit, rows] = details(id);
      pop.replaceChildren(
        el("div", "t", t.plan ? PLAN_TITLE[id] : t.label), el("div", "big", big),
        // The plan numbers change slowly: a bar instead of the last minute's graph
        t.plan ? planBar(id) : sparkline(history[id], getComputedStyle(nodes[id]).getPropertyValue("--c").trim(), id === "net"),
        ...rows.map(([k, val]) => row(k, val)),
        ...(alerts[id] === false ? [row("Alerts", "off in settings")] : []),
        ...(t.plan && limits?.at ? [el("div", "hint", `From Claude Code · checked ${span(Date.now() - limits.at)} ago`)] : []),
        el("div", "hint", pinned === id ? "click the gauge again to close" : "click to pin"),
      );
      pop.querySelector(".big").append(el("small", null, unit));
    }
    const r = nodes[id].getBoundingClientRect();
    pop.style.top = Math.max(8, Math.min(r.top - 6, innerHeight - pop.offsetHeight - 8)) + "px";
    pop.classList.add("show");
  }

  // Health alerts on/off per gauge (health-watch.js), e.g. off while gaming or rendering
  function alertSettings() {
    const flip = async (kind, on) => {
      try {
        const r = await postJson("/api/alerts/settings", { kind, on });
        if (r.ok) alerts = await r.json();
      } catch { /* helper down: the switch stays as it was */ }
      showPop();
      refreshSettings("alerts");
    };
    return [
      ...ALERT_KINDS.map(kind => settingRow(ALERT_LABELS[kind], toggle(alerts[kind] !== false, on => flip(kind, on)))),
      hint("A notice from the tray. Switch one off while gaming or rendering."),
    ];
  }

  function weatherDetails() {
    const w = weather, kids = [el("div", "t", "WEATHER")];
    if (w?.temp == null) kids.push(el("div", "cond", w?.error ? "Weather unavailable: " + w.error : "Loading…"));
    else {
      const big = el("div", "big wx-big");
      big.innerHTML = weatherIcon(w.code, w.day);
      big.append(String(Math.round(w.temp)), el("small", null, " °C"));
      kids.push(big, el("div", "cond", `${describe(w.code)} · ${w.place.name}${w.place.country ? ", " + w.place.country : ""}`),
        row("Feels like", `${Math.round(w.feels)} °C`), row("Wind", `${Math.round(w.wind)} m/s`),
        row("Today", `${Math.round(w.high)}° / ${Math.round(w.low)}°`));
      if (w.stale) kids.push(row("", `offline · from ${hm(new Date(w.updated))}`));
      // The next hours, every 3 h
      const hours = el("div", "hours");
      for (const h of w.hours || []) {
        const cell = el("div");
        cell.append(el("span", null, h.time.slice(11, 13)));
        cell.insertAdjacentHTML("beforeend", weatherIcon(h.code, h.day));
        cell.append(el("b", null, Math.round(h.temp) + "°"));
        if (h.rain >= 30) cell.append(el("i", null, h.rain + "%"));
        hours.append(cell);
      }
      kids.push(hours);
    }
    kids.push(el("div", "hint", pinned === "weather" ? "click the weather again to close" : "click to pin"));
    return kids;
  }

  function weatherSetting() {
    const place = weather?.place?.name;
    const msg = hint("");
    const form = lineForm({
      placeholder: "Change place…", label: "SET",
      onSubmit: async name => {
        msg.textContent = "Looking it up…";
        try {
          const r = await postJson("/api/weather/place", { name });
          const d = await r.json();
          if (d.temp == null) throw new Error(d.error || "Couldn't get the weather there");
          weather = d;
          render();
          refreshSettings("weather", { force: true });
        } catch (err) {
          msg.textContent = err.message.includes("fetch") ? "Helper not running" : err.message;
        }
      },
    });
    return [settingRow("Place", stateText(place || "–", !place)), form, msg];
  }

  function details(id) {
    const v = values(), n = x => x == null ? "–" : String(Math.round(x));
    const top = (list, f) => (list || []).map((p, i) => [i ? "" : "Top", `${p.name} ${f(p)}`]);
    switch (id) {
      case "cpu": return [n(v.cpu), "%", [["Cores", sys ? String(sys.cores) : "–"], ...top(sys?.topCpu, p => Math.round(p.cpu) + "%")]];
      case "ram": return [n(v.ram), "%", [["Used", sys ? `${gb(sys.mem.used)} / ${gb(sys.mem.total)}` : "–"], ...top(sys?.topMem, p => size(p.mem))]];
      case "gpu": {
        const g = sys?.gpu;
        if (!g) return ["–", "", [["", "No NVIDIA GPU found"]]];
        return [n(g.util), "%", [["Card", g.name.replace(/^NVIDIA (GeForce )?/, "")], ["Temp", `${n(g.temp)} °C`], ["VRAM", `${(g.memUsed / 1024).toFixed(1)} / ${(g.memTotal / 1024).toFixed(1)} GB`]]];
      }
      case "net": {
        if (!sys?.net) return ["–", "", [["", "Reading network…"]]];
        const [value, unit] = rate(sys.net.rx).split(" ");
        return [value, ` ${unit} down`, [["Down", rate(sys.net.rx)], ["Up", rate(sys.net.tx)], ["Peak", rate(Math.max(...history.net, 0) * 1024 ** 2) + " (1 min)"]]];
      }
      case "disk": {
        const d = sys?.disk;
        if (!d?.size) return ["–", "", [["", "Reading C:…"]]];
        return [n(v.disk), "% full", [["C:", `${gb(d.size - d.free)} / ${gb(d.size)}`], ["Free", gb(d.free)], ["Activity", Math.round(d.busy) + "%"]]];
      }
      case "claude": case "week": case "reset": {
        if (!limits?.at) return ["–", "", [["", limits?.checking ? "Checking with Claude Code…" : "No reading yet"]]];
        const five = limits.five, week = limits.week, when = ms => `${new Date(ms).toDateString() === new Date().toDateString() ? "today" : new Date(ms).toLocaleDateString("en-GB", { weekday: "short" })} ${hm(new Date(ms))}`;
        const rows = [
          ["5-hour", v.claude == null ? "–" : n(v.claude) + "% used"],
          ["Resets", v.reset ? `${hm(new Date(v.reset))} (in ${span(v.reset - Date.now())})` : "on your next message"],
          ["Week", v.week == null ? "–" : n(v.week) + "% used"],
          ["Week resets", week ? when(week.resetsAt) : "–"],
        ];
        if (id === "reset") return [v.reset ? hm(new Date(v.reset)) : "–", "", rows];
        return [n(id === "week" ? v.week : v.claude), "% used", rows];
      }
    }
  }
  const PLAN_TITLE = { claude: "CLAUDE · 5-HOUR LIMIT", week: "CLAUDE · WEEKLY LIMIT", reset: "CLAUDE · 5-HOUR RESET" };
  function planBar(id) {
    const v = values(), pct = id === "week" ? v.week : v.claude;
    const bar = el("div", "plan-bar"), fill = el("i");
    fill.style.width = Math.min(100, pct ?? 0) + "%";
    bar.append(fill);
    const ago = limits?.at ? span(Date.now() - limits.at) : null;
    bar.title = ago ? `From Claude Code, ${ago} ago` : "";
    return bar;
  }

  // Percentages are drawn on a 0–100 scale; network (MB/s) is scaled to its own peak
  function sparkline(points, color, ownScale) {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 176 36");
    svg.setAttribute("preserveAspectRatio", "none");
    const max = ownScale ? Math.max(0.01, ...points) : Math.max(100, ...points), line = document.createElementNS(NS, "polyline");
    line.setAttribute("points", points.map((p, i) => `${(i / (HISTORY - 1) * 176).toFixed(1)},${(34 - p / max * 32).toFixed(1)}`).join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", color || "#39f27a");
    line.setAttribute("stroke-width", "1.5");
    svg.append(line);
    return svg;
  }

  function remember() {
    const v = values();
    for (const t of TAGS) {
      const val = t.net ? (sys?.net ? sys.net.rx / 1024 ** 2 : null) : v[t.id]; // network graphed in MB/s
      if (val == null) continue;
      history[t.id].push(val);
      if (history[t.id].length > HISTORY) history[t.id].shift();
    }
  }

  // ---- polling (only while the dashboard is visible) ----
  async function poll() {
    if (document.hidden) return;
    try { const r = await fetch("/api/system"); sys = r.ok ? await r.json() : null; } catch { sys = null; }
    remember();
    render();
  }
  // Not while nobody's looking: a stale reading makes the helper send Claude a small request, and with the
  // window in the tray or the PC left on, that would be one every 15 minutes, day and night
  async function pollLimits() {
    if (document.hidden || userAway) return;
    try { const r = await fetch("/api/claude-limits"); if (r.ok) limits = await r.json(); } catch { /* keep the last reading */ }
    render();
  }
  async function loadAlertSettings() {
    try { const r = await fetch("/api/alerts/settings"); if (r.ok) alerts = await r.json(); } catch { /* keep defaults */ }
    showPop();
  }
  loadAlertSettings();

  async function pollWeather() {
    if (document.hidden) return;
    try { const r = await fetch("/api/weather"); weather = r.ok ? await r.json() : weather; } catch { /* keep the last reading */ }
    render();
  }
  async function pollGit() {
    if (document.hidden) return;
    try { const r = await fetch("/api/git"); if (r.ok) git = await r.json(); } catch { /* keep the last reading */ }
    renderGitTag(gitNode, git);
    if ((pinned ?? hovered) === "git") showPop();
  }
  setInterval(poll, POLL_MS);
  setInterval(pollGit, GIT_POLL_MS);
  setInterval(pollLimits, USAGE_POLL_MS);
  setInterval(pollWeather, WEATHER_POLL_MS);
  // The elapsed timer shows seconds: tick it (and its card, when open) every second
  setInterval(() => { if (document.hidden) return; renderSinceTag(since); if ((pinned ?? hovered) === "since") showPop(); }, SINCE_TICK_MS);
  document.addEventListener("visibilitychange", () => { poll(); pollLimits(); pollWeather(); pollGit(); });
  onHostCommand("away", () => { userAway = true; });
  onHostCommand("back", () => { userAway = false; pollLimits(); });
  poll();
  pollLimits();
  pollWeather();
  pollGit();
}
