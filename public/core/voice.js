// The page side of Jarvis's voice: starts core/voice-worker.js when something needs saying, turns lines of
// text into audio clips, and stops the worker after a while unused (the voice model holds a few hundred MB).
const VOICE = "af_heart"; // Kokoro's "Heart", American female
const IDLE_MS = 10 * 60 * 1000;

let worker = null, nextId = 0, idleTimer = null;
const jobs = new Map(); // id -> { onClip, onStatus, resolve, reject }

function failAll(message) {
  for (const job of jobs.values()) job.reject(new Error(message));
  jobs.clear();
  worker?.terminate();
  worker = null;
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./voice-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data: m }) => {
    const job = jobs.get(m.id);
    if (!job) return;
    if (m.type === "clip") job.onClip?.(m.i, { audio: m.audio, rate: m.rate });
    else if (m.type === "status") job.onStatus?.(m.text);
    else {
      jobs.delete(m.id);
      if (m.type === "done") job.resolve(); else job.reject(new Error(m.message));
      armIdle();
    }
  };
  worker.onerror = e => failAll(e.message || "The voice stopped working");
  return worker;
}

function armIdle() {
  clearTimeout(idleTimer);
  if (jobs.size) return;
  idleTimer = setTimeout(() => { if (!jobs.size) { worker?.terminate(); worker = null; } }, IDLE_MS);
}

// Makes one clip per line; onClip(i, {audio: Float32Array, rate}) is called as each is ready.
// Resolves when all are made.
export function speak(lines, { onClip, onStatus } = {}) {
  clearTimeout(idleTimer);
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    jobs.set(id, { onClip, onStatus, resolve, reject });
    ensureWorker().postMessage({ type: "speak", id, lines, voice: VOICE });
  });
}
