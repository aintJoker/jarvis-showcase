// Jarvis speaks first (option B of drafts/jarvis-speaks-draft.html): when you sit back down after a while away
// (host/presence.ps1 sends "away" after 5 minutes without mouse or keyboard, then "back"), Jarvis shows Core's current
// line at once in a toast over whatever you're doing (host/presence.ps1, only when the dashboard can't be seen), then
// says it out loud in the local voice (Kokoro) HEADPHONES_MS later, once your headphones are on. Its buttons work
// from the toast too.
// Rules, so it doesn't become noise: only after AWAY_MIN_MS away, at most one line per GAP_MS, never while the
// morning brief is about to play by itself, never over the voice already talking, and SHUT UP keeps it quiet
// for MUTE_MS. While it's fresh, Core shows the spoken line with SHUT UP next to its own buttons.
import { state, save, today } from "./store.js";
import { hhmm } from "./dom.js";
import { currentSay, addSpeaker, refreshSay, SAY } from "./core-say.js";
import { onHostCommand } from "./host.js";
import { showToast, closeToast } from "./toast.js";
import { announce } from "./talk.js";
import { stripEmoji, FROM_HOUR } from "./brief-text.js";
import { addSetting } from "./settings-registry.js";
import { refreshSettings } from "./settings.js";
import { row, toggle, hint } from "./settings-ui.js";

const AWAY_MIN_MS = 20 * 60 * 1000; // a coffee doesn't need a greeting; coming home or getting up does
const GAP_MS = 20 * 60 * 1000;
const MUTE_MS = 2 * 3600 * 1000;
const SHOW_MS = 2 * 60 * 1000;      // how long Core keeps SHUT UP next to the line it just said
const SETTLE_MS = 3000;             // let the window and the other speakers catch up after "back"
const HEADPHONES_MS = 15 * 1000;    // the toast comes first; the voice waits until the headphones are likely on

const opts = () => state.speakFirst || {};
const isOn = () => opts().on !== false; // on unless you switch it off in ⚙ → Voice
const outLoud = () => opts().voice !== false;

// Pure, so the rules can be tested: should Jarvis speak now?
export function shouldSpeak({ now, awayMs, lastAt = 0, mutedUntil = 0, briefDue = false, on = true, hasLine = true }) {
  return on && hasLine && awayMs >= AWAY_MIN_MS && now - lastAt >= GAP_MS && now >= mutedUntil && !briefDue;
}
// What Jarvis says: a short hello for how long you were gone, then Core's line
export function greeting(awayMs, line) {
  const h = awayMs / 3600000;
  const hello = h >= 6 ? "Oh, you're alive. Welcome back, Meatbag." : h >= 1 ? "Back again, Meatbag." : "There you are.";
  return `${hello} ${stripEmoji(line)}`;
}

let leftAt = null, spoken = null; // spoken: { said, until } while Core shows SHUT UP

async function comeBack(backAt) {
  const awayMs = leftAt == null ? 0 : backAt - leftAt;
  leftAt = null;
  await new Promise(r => setTimeout(r, SETTLE_MS));
  const said = currentSay();
  // With ⚙ → BRIEF → "Play by itself" on, the brief speaks on the first return of the morning: wait until it's been heard
  const briefDue = !!state.briefSet?.auto && new Date().getHours() >= FROM_HOUR && state.brief?.heard !== today();
  if (!shouldSpeak({ now: Date.now(), awayMs, lastAt: opts().lastAt, mutedUntil: opts().mutedUntil, briefDue, on: isOn(), hasLine: !!said })) return;
  state.speakFirst = { ...opts(), lastAt: Date.now() };
  save();
  spoken = { said, until: Date.now() + SHOW_MS };
  setTimeout(refreshSay, SHOW_MS + 50);
  refreshSay();
  // The toast has room for Core's first button next to SHUT UP; picking it there clears the spoken line from Core too
  showToast(said.text, { acts: (said.acts || []).slice(0, 1).map(a => ({ label: a.label, run: () => { spoken = null; refreshSay(); a.run(); } })), onShut: shutUp });
  await new Promise(r => setTimeout(r, HEADPHONES_MS));
  // Gone again, muted from the toast, or the line was handled meanwhile: nothing to say
  if (leftAt != null || spoken?.said !== said || !outLoud()) return;
  await announce(greeting(awayMs, said.text)); // false when the voice is busy: the line is still on Core and the toast
}
function shutUp() {
  state.speakFirst = { ...opts(), mutedUntil: Date.now() + MUTE_MS };
  spoken = null;
  save();
  refreshSay();
  closeToast();
}
function saySpoken() {
  if (!spoken || Date.now() > spoken.until) return (spoken = null);
  const { said } = spoken;
  return { key: said.key, text: said.text, acts: [...(said.acts || []), { label: "SHUT UP", run: shutUp }] };
}

export function setupSpeakFirst() {
  onHostCommand("away", arg => { leftAt = Number(arg) || Date.now(); });
  onHostCommand("back", arg => { if (leftAt != null) comeBack(Number(arg) || Date.now()); });
  addSpeaker(SAY.ASK - 8, saySpoken);
  addSetting("voice", () => {
    const muted = (opts().mutedUntil || 0) > Date.now();
    return [
      row("Speak first when I come back", toggle(isOn(), on => { state.speakFirst = { ...opts(), on, mutedUntil: 0 }; save(); refreshSettings("voice"); })),
      row("Out loud too, after the toast", toggle(outLoud(), voice => { state.speakFirst = { ...opts(), voice }; save(); refreshSettings("voice"); }, !isOn())),
      hint(`After ${AWAY_MIN_MS / 60000}+ minutes away, Jarvis shows Core's line in a toast (when the dashboard is out of sight) and says it out loud ${HEADPHONES_MS / 1000} s later: at most once per ${GAP_MS / 60000} minutes, never over a brief that plays by itself, and SHUT UP on Core keeps him quiet for ${MUTE_MS / 3600000} hours.${muted ? ` Quiet until ${hhmm(opts().mutedUntil)}.` : ""}`),
    ];
  });
}
