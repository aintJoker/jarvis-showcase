// Health alerts: watches the PC in the background while the helper runs and raises an alert when
// something stays bad — CPU or RAM at 90 % or more for a minute, the GPU at 83 °C or more for 30 s,
// C: 95 % full. The window fetches alerts from /api/alerts every 15 s and shows them as a Windows
// notice from the tray. Cheap checks only (Node's os module, one nvidia-smi call); the programs
// responsible are looked up with the rail's sampler only once something is already high.
// Each kind can be switched off in the settings panel (saved in alerts.json), e.g. while gaming.
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { getSystem, cpuMeter } = require("./system-stats");
const { DATA_DIR } = require("./paths");

const SETTINGS = path.join(DATA_DIR, "alerts.json");

const TEST = process.env.FOCUS_TIMER_ALERT_TEST === "1"; // tiny thresholds, to see an alert without a busy PC
const CHECK_MS = 5 * 1000, GPU_CHECK_MS = 15 * 1000, DISK_CHECK_MS = 60 * 60 * 1000;
const COOLDOWN_MS = TEST ? 60 * 1000 : 15 * 60 * 1000; // the same alert at most every 15 minutes
const RULES = {
  cpu: { limit: TEST ? 1 : 90, forMs: TEST ? 6000 : 60 * 1000 },
  ram: { limit: TEST ? 1 : 90, forMs: TEST ? 6000 : 60 * 1000 },
  gpu: { limit: TEST ? 1 : 83, forMs: TEST ? 6000 : 30 * 1000 },   // °C
  disk: { limit: TEST ? 1 : 95, forMs: 0, cooldownMs: 6 * 60 * 60 * 1000 },
};

const since = {}, lastAlert = {}, pending = [];
let gpuTemp = null, gpuName = "", diskPct = null, log = () => {};
let muted = readMuted(); // { cpu: true } = no CPU alerts

function readMuted() {
  try { return JSON.parse(fs.readFileSync(SETTINGS, "utf8")).muted || {}; } catch { return {}; }
}

// { cpu: true, ram: false, ... } — true means alerts are on
const getAlertSettings = () => Object.fromEntries(Object.keys(RULES).map(k => [k, !muted[k]]));

function setAlert(kind, on) {
  if (!RULES[kind]) return null;
  muted = { ...muted, [kind]: !on };
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
  fs.writeFileSync(SETTINGS, JSON.stringify({ muted }, null, 2));
  if (!on) { delete since[kind]; pending.splice(0, pending.length, ...pending.filter(a => a.kind !== kind)); }
  return getAlertSettings();
}

const cpuPercent = cpuMeter(); // since the previous check (its own snapshot, so it doesn't disturb the rail's)

let gpuTimer = null;
function readGpu() {
  execFile("nvidia-smi", ["--query-gpu=name,temperature.gpu", "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 5000 }, (err, out) => {
    if (err?.code === "ENOENT") { clearInterval(gpuTimer); gpuTemp = null; return; } // no NVIDIA driver: stop asking
    if (err) { gpuTemp = null; return; } // no reading: don't keep alerting on an old one
    const [name = "", temp] = String(out).split("\n")[0].split(",").map(s => s.trim());
    gpuName = name.replace(/^NVIDIA (GeForce )?/, "");
    const t = Number(temp);
    gpuTemp = Number.isFinite(t) ? t : null; // "[N/A]" etc. would otherwise become NaN and pass the check
  });
}

function readDisk() {
  try { const s = fs.statfsSync("C:\\"); diskPct = (1 - s.bavail / s.blocks) * 100; } catch { diskPct = null; }
}

const GB = 1024 ** 3;
const top = (list, f) => (list || []).slice(0, 2).map(p => `${p.name} ${f(p)}`).join(", ");

function message(kind, value) {
  const sys = getSystem(); // also keeps the sampler running so the "top programs" are fresh
  switch (kind) {
    case "cpu": return [`CPU at ${Math.round(value)} % for a minute`, sys.topCpu.length ? "Busiest: " + top(sys.topCpu, p => Math.round(p.cpu) + " %") : ""];
    case "ram": return [`Memory at ${Math.round(value)} % for a minute`, `${(sys.mem.used / GB).toFixed(1)} of ${(sys.mem.total / GB).toFixed(1)} GB in use.` + (sys.topMem.length ? " Biggest: " + top(sys.topMem, p => (p.mem / GB).toFixed(1) + " GB") : "")];
    case "gpu": return [`GPU at ${Math.round(value)} °C`, `${gpuName || "The graphics card"} has been this hot for 30 seconds.`];
    case "disk": return [`C: is ${Math.round(value)} % full`, "Free up some space soon."];
  }
}

function check(kind, value) {
  const rule = RULES[kind], now = Date.now();
  if (muted[kind] || !Number.isFinite(value) || value < rule.limit) { delete since[kind]; return; }
  if (!since[kind]) { since[kind] = now; if (kind === "cpu" || kind === "ram") getSystem(); } // start gathering top programs
  if (now - since[kind] < rule.forMs) return;
  if (now - (lastAlert[kind] || 0) < (rule.cooldownMs || COOLDOWN_MS)) return;
  lastAlert[kind] = now;
  const [title, text] = message(kind, value);
  pending.push({ kind, title, text, at: new Date().toISOString() });
  log(`alert: ${title}${text ? " — " + text : ""}`);
}

function startHealthWatch(logFn) {
  log = logFn || log;
  readGpu(); readDisk();
  setInterval(() => {
    check("cpu", cpuPercent());
    check("ram", (1 - os.freemem() / os.totalmem()) * 100);
    check("gpu", gpuTemp);
    check("disk", diskPct);
  }, CHECK_MS).unref();
  gpuTimer = setInterval(readGpu, GPU_CHECK_MS).unref();
  setInterval(readDisk, DISK_CHECK_MS).unref();
}

// A notice from elsewhere in the helper (e.g. a workout answer that didn't save), shown like an alert. Fixed words only.
const addNotice = (title, text = "") => { if (title) pending.push({ kind: "notice", title, text, at: new Date().toISOString() }); };

// New alerts since the last call (the window shows each once)
const takeAlerts = () => pending.splice(0);

module.exports = { startHealthWatch, takeAlerts, addNotice, getAlertSettings, setAlert };
