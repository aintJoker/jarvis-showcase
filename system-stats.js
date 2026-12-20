// PC stats for the info rail (/api/system): CPU and memory from Node's os module, everything else
// (network, disk, GPU, top programs) from system-sampler.ps1, which only runs while the rail is asking.
const { spawn } = require("child_process");
const os = require("os");
const path = require("path");
const readline = require("readline");

const SCRIPT = path.join(__dirname, "system-sampler.ps1");
const IDLE_STOP_MS = 60 * 1000; // stop sampling a minute after the rail last asked (window hidden or closed)

const CORES = os.cpus().length;

let sampler = null, slow = null, lastAsked = 0, cpuPercent = 0;

// Returns a function giving the CPU % since its previous call (null if no time has passed). Each caller
// makes its own, so the rail's readings and the health checks don't disturb each other.
function cpuMeter() {
  let prev = os.cpus();
  return () => {
    const now = os.cpus();
    let busy = 0, all = 0;
    now.forEach((c, i) => {
      const p = prev[i]?.times, t = c.times;
      if (!p) return;
      const idle = t.idle - p.idle;
      const total = (t.user - p.user) + (t.nice - p.nice) + (t.sys - p.sys) + (t.irq - p.irq) + idle;
      busy += total - idle; all += total;
    });
    prev = now;
    return all > 0 ? busy / all * 100 : null;
  };
}
const readCpu = cpuMeter(); // called each time the rail asks, about every 2 s

function ensureSampler() {
  if (sampler) return;
  sampler = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT],
    { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  readline.createInterface({ input: sampler.stdout }).on("line", line => {
    try { slow = JSON.parse(line); } catch { /* partial line */ }
  });
  sampler.stdin.on("error", () => {});
  sampler.on("exit", () => { sampler = null; slow = null; }); // don't show old network/GPU numbers when it starts again
  sampler.on("error", () => { sampler = null; slow = null; }); // couldn't start: no crash, those gauges just stay empty
}

function getSystem() {
  lastAsked = Date.now();
  ensureSampler();
  cpuPercent = readCpu() ?? cpuPercent;
  return {
    cpu: cpuPercent,
    cores: CORES,
    mem: { total: os.totalmem(), used: os.totalmem() - os.freemem() },
    net: slow?.net || null,
    disk: slow?.disk || null,
    gpu: slow?.gpu || null,
    topCpu: slow?.topCpu || [],
    topMem: slow?.topMem || [],
  };
}

setInterval(() => { if (sampler && Date.now() - lastAsked > IDLE_STOP_MS) sampler.kill(); }, 15 * 1000).unref();
process.on("exit", () => sampler?.kill());

module.exports = { getSystem, cpuMeter };
