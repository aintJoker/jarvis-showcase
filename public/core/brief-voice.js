// The morning brief's voice: Cartesia's Archie through the helper (cartesia.js), which saves each line, so hearing it
// again costs nothing. When the helper says no (no key, monthly guard, Cartesia refusing) or can't be reached, the
// lines not yet voiced go to Kokoro (core/voice.js) instead, so the brief is never silent.
import { speak } from "./voice.js";
import { postJson } from "./api.js";

// Asks for one line. Resolves with { audio, rate } or { fallback }.
async function askLine(day, text) {
  try {
    const r = await postJson("/api/brief-voice", { day, text });
    if (!r.ok) return { fallback: (await r.json().catch(() => ({}))).fallback || "refused" };
    return { audio: new Float32Array(await r.arrayBuffer()), rate: Number(r.headers.get("X-Sample-Rate")) };
  } catch {
    return { fallback: "unreachable" };
  }
}

// Makes one clip per line; onClip(i, {audio, rate}) is called as each is ready, onVoice("cartesia" | "kokoro", why)
// says who is reading. shouldStop() = a newer brief is on its way, so don't spend characters on this one.
export async function voiceBrief(lines, day, { onClip, onStatus, onVoice, shouldStop = () => false } = {}) {
  for (let i = 0; i < lines.length; i++) {
    if (shouldStop()) return;
    const line = await askLine(day, lines[i]);
    if (line.fallback) {
      onVoice?.("kokoro", line.fallback);
      await speak(lines.slice(i), { onStatus, onClip: (j, clip) => onClip?.(i + j, clip) });
      return;
    }
    if (i === 0) onVoice?.("cartesia");
    onClip?.(i, line);
  }
}
