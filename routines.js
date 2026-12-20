// The routines engine: small jobs Jarvis runs by itself (sorting Downloads, finding bills). Each routine has a mode:
//   off  — never runs (the default, so nothing happens until you switch one on in ⚙)
//   ask  — runs, but what it wants to do waits in the LOG card for APPLY or SKIP
//   auto — does it, and leaves a receipt with UNDO
// Every action leaves a receipt in routines.json, so you can always see what Jarvis did and take it back.
// A routine is { id, name, everyMs, plan() → [{ key, text, data }], apply(data) → { ok, undo?, error? }, undo?(undo) }.
// key: the same thing planned twice (a file still waiting, or one you skipped) isn't asked about again.
const crypto = require("crypto");
const fs = require("fs");
const { writeJsonAtomic } = require("./paths");

const MODES = ["off", "ask", "auto"];
const KEEP_MS = 30 * 864e5;
const MAX_RECEIPTS = 300;
const MAX_PER_RUN = 50;

function createRoutines({ file, routines, log = () => {}, now = Date.now, readOnly = false }) {
  const byId = new Map(routines.map(r => [r.id, r]));
  let data = { modes: {}, lastRun: {}, receipts: [] };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch { /* first run */ }
  let running = false;

  function save() {
    data.receipts = data.receipts.filter(r => now() - r.at < KEEP_MS).slice(0, MAX_RECEIPTS);
    if (readOnly) return;
    writeJsonAtomic(file, data);
  }
  const modeOf = id => data.modes[id] || "off";
  const find = id => data.receipts.find(r => r.id === id);

  async function apply(routine, receipt, actionData) {
    let r;
    try { r = await routine.apply(actionData); } catch (e) { r = { ok: false, error: e.message }; }
    Object.assign(receipt, r.ok ? { status: "done", undo: r.undo } : { status: "failed", error: r.error || "It didn't work" }, { data: undefined });
  }

  // Runs every routine that's switched on and due (or the one named, now)
  async function tick(forceId) {
    if (running) return;
    running = true;
    try {
      for (const routine of routines) {
        const mode = modeOf(routine.id);
        const due = now() - (data.lastRun[routine.id] || 0) >= routine.everyMs;
        if (mode === "off" || !(due || forceId === routine.id)) continue;
        data.lastRun[routine.id] = now();
        const seen = new Set(data.receipts.filter(r => r.routine === routine.id && ["waiting", "skipped"].includes(r.status)).map(r => r.key));
        let planned = [];
        try { planned = (await routine.plan()).filter(a => !seen.has(a.key)).slice(0, MAX_PER_RUN); }
        catch (e) { log(`routine ${routine.id}: plan failed: ${e.message}`); }
        for (const a of planned) {
          const receipt = { id: crypto.randomUUID(), routine: routine.id, key: a.key, text: a.text, at: now(), status: "waiting", data: a.data };
          if (mode === "auto") await apply(routine, receipt, a.data);
          data.receipts.unshift(receipt);
        }
        if (planned.length) log(`routine ${routine.id}: ${planned.length} ${mode === "auto" ? "done" : "waiting"}`);
      }
      save();
    } finally { running = false; }
  }

  // What you clicked in the LOG card: apply or skip a waiting one, or undo a done one
  async function act(id, what) {
    const receipt = find(id), routine = receipt && byId.get(receipt.routine);
    if (!routine) return { ok: false, error: "Jarvis doesn't know that one" };
    if (what === "apply" && receipt.status === "waiting") await apply(routine, receipt, receipt.data);
    else if (what === "skip" && receipt.status === "waiting") Object.assign(receipt, { status: "skipped", data: undefined });
    else if (what === "undo" && receipt.status === "done" && receipt.undo && routine.undo) {
      const r = await routine.undo(receipt.undo).catch(e => ({ ok: false, error: e.message }));
      if (!r.ok) return { ok: false, error: r.error };
      Object.assign(receipt, { status: "undone", undo: undefined });
    } else return { ok: false, error: "That can't be done any more" };
    save();
    return { ok: receipt.status !== "failed", error: receipt.error };
  }

  function setMode(id, mode) {
    if (!byId.has(id) || !MODES.includes(mode)) return { ok: false, error: "Unknown routine or mode" };
    data.modes[id] = mode;
    save();
    return { ok: true };
  }

  const view = () => ({
    routines: routines.map(r => ({ id: r.id, name: r.name, about: r.about, mode: modeOf(r.id), lastRun: data.lastRun[r.id] || null })),
    receipts: data.receipts.map(({ id, routine, text, at, status, error, undo }) => ({ id, routine, text, at, status, error, canUndo: !!undo })),
  });

  return { tick, act, setMode, view };
}

module.exports = { createRoutines, MODES };
