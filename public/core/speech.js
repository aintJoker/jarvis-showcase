// The page side of hearing: starts core/speech-worker.js when it's needed, and stops it after a while unused, because
// the model holds a few hundred MB. The first answer after that takes a few seconds longer.
const IDLE_MS = 10 * 60 * 1000;

let worker = null, nextId = 0, idleTimer = null;
const jobs = new Map(); // id -> { resolve, reject }

function failAll(message) {
  for (const job of jobs.values()) job.reject(new Error(message));
  jobs.clear();
  worker?.terminate();
  worker = null;
}

function armIdle() {
  clearTimeout(idleTimer);
  if (jobs.size) return;
  idleTimer = setTimeout(() => { if (!jobs.size) { worker?.terminate(); worker = null; } }, IDLE_MS);
}

function ask(message, transfer = []) {
  clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker(new URL("./speech-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: m }) => {
      const job = jobs.get(m.id);
      if (!job) return;
      jobs.delete(m.id);
      if (m.type === "error") job.reject(new Error(m.message)); else job.resolve(m);
      armIdle();
    };
    worker.onerror = e => failAll(e.message || "Hearing stopped working");
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    worker.postMessage({ ...message, id }, transfer);
  });
}

export const loadSpeech = () => ask({ type: "load" });
// audio: mono Float32Array at 16 kHz. Resolves to { text, language }.
export const transcribe = audio => ask({ type: "hear", audio }, [audio.buffer]);
