// Spoken morning brief: the "☀ BRIEF" chip in the timer card's heading opens a player under the timer that
// reads today's brief aloud in Cartesia's "Archie" voice, once its key is saved in settings, else in Kokoro's "Heart"
// (core/brief-voice.js; audio is saved, so replays are free). The brief is written once a day, the first time you're
// at the PC after 06:00 (at start, or your first input after the window said you were away), by
// Claude (brief.js: calendar, weather, tasks, today's Jarvis mail, who any other important mail is from) or by the
// template below, cut to MAX_BRIEF_CHARS, and made into audio in the background. Pressing the chip opens the brief
// and plays it at once (or as soon as it's voiced); there's no play button, PLAY AGAIN replays it.
// The weather says "outside", never the place: the English voice mangles Norwegian names.
// The chip glows until today's brief has been heard. The settings panel sets the nickname, who writes it, and
// auto-play (the first time you're at the PC after 06:00, i.e. when the window says you're back or at start).
import { state, save, onChange, today } from "../core/store.js";
import { shownTasks } from "../core/secret-tasks.js";
import { el, dayKey } from "../core/dom.js";
import { postJson } from "../core/api.js";
import { onHostCommand } from "../core/host.js";
import { onCalendar } from "../core/calendar-feed.js";
import { describe } from "../core/weather-icons.js";
import { voiceBrief } from "../core/brief-voice.js";
import { sentences, charCount, fitLength, stripEmoji, spokenTime, templateBrief, isBriefDue, FROM_HOUR } from "../core/brief-text.js";
import { addSetting, onSettingsOpen } from "../core/settings-registry.js";
import { refreshSettings } from "../core/settings.js";
import { row, seg, toggle, hint, sub, stateText, miniButton, lineForm } from "../core/settings-ui.js";

const MAX_BRIEF_CHARS = 550;         // keeps a 31-day month well inside Cartesia's free plan, with room for remakes
const SHOW_USAGE_AT = 0.8;           // share of the monthly guard from which the player shows the usage too
const CHECK_MS = 5 * 60 * 1000;      // how often to look for a new day (the window can live in the tray for days)
const CALENDAR_WAIT_MS = 20 * 1000;  // at start, how long to wait for the calendar before writing without it
const METER_BARS = 28;
const NICK = "Meatbag";
const ROTATION = ["Sir", "Dude", "Bro", "Coolguy", "Meatbag"];
const SUN = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.2" fill="currentColor"/><path d="M8 1.2v1.8M8 13v1.8M1.2 8h1.8M13 8h1.8M3.2 3.2l1.3 1.3M11.5 11.5l1.3 1.3M3.2 12.8l1.3-1.3M11.5 4.5l1.3-1.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
const NICK_HINT = { fixed: "Always Meatbag.", rotate: "A different one each day: Sir, Dude, Bro, Coolguy, Meatbag." };
const SRC_HINT = {
  claude: "Claude (Haiku) writes it from your calendar, weather, tasks and today's Jarvis mail, roast included. Takes ~20 s and a little of your plan, once a day.",
  template: "Filled in on this PC from the same data (no Jarvis mail). Instant and free, but the same lines every day.",
};
const BACKUP_NOTICE = { // why Kokoro is reading; no key is the normal state before Cartesia is set up, so it says nothing
  guard: "This month's Cartesia allowance is used up, so Heart reads until the new month.",
  unreachable: "Cartesia can't be reached right now, so Heart is reading it.",
  refused: "Cartesia refused the request, so Heart is reading it. Check the key in settings.",
  "no-voice": "Couldn't find Archie on Cartesia, so Heart is reading it.",
};

const settings = () => (state.briefSet ??= { nick: "fixed", source: "claude", auto: false });
const morning = () => new Date().getHours() >= FROM_HOUR;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function nicknames() {
  if (settings().nick !== "rotate") return [NICK, NICK];
  const day = new Date().getDate();
  return [ROTATION[day % ROTATION.length], ROTATION[(day + 2) % ROTATION.length]];
}

export function mountBrief(card) {
  let calendar = null, clips = [], making = false, redo = false, status = "", playing = false, waiting = false, autoPending = false;
  let wantPlay = false; // the panel was opened: play as soon as there is something to play
  let voice = null, whyBackup = "", usage = null; // who read the current clips, why Kokoro did, and /api/brief-voice/status
  let ctx = null, analyser = null, source = null, index = 0, clipStart = 0, rafId = 0;

  // ---- chip and panel ----
  const chip = el("button", "wu-chip br-chip");
  chip.type = "button";
  chip.title = "Morning brief";
  chip.innerHTML = SUN;
  chip.append(el("span", "word", "BRIEF")); // the word only shows while today's brief is unheard (room for the tally later)
  card.querySelector(".h-actions").prepend(chip);
  const panel = el("div", "brief");
  panel.hidden = true;
  card.append(panel); // makeCollapsible (core/collapse.js) moves it into the card body after mount

  const title = el("div", "t"), titleDay = el("span"), titleBy = el("span");
  title.append(titleDay, titleBy);
  // No play button: opening the brief plays it (as soon as it's ready); PLAY AGAIN replays it
  const meter = el("div", "meter"), pos = el("span"), player = el("div", "player");
  for (let i = 0; i < METER_BARS; i++) meter.append(el("i"));
  const bars = [...meter.children], meta = el("div", "meta"), who = el("span");
  meta.append(who, pos);
  const playerUsage = el("div"), notice = el("div", "notice");
  player.append(meter, meta, playerUsage);
  const script = el("div", "script");
  const acts = el("div", "acts"), again = el("button", "btn ghost", "Play again"), fresh = el("button", "btn ghost", "Make a new one"), close = el("button", "btn ghost", "Close");
  fresh.title = "Write and voice today's brief again (e.g. after the calendar changed)";
  acts.append(again, fresh, close);
  panel.append(title, player, notice, script, acts);

  // ---- Cartesia: usage and key (the key stays in the helper, never in saved state or backups) ----
  const pretty = n => n.toLocaleString("en-GB");
  const isLow = () => usage.used >= usage.guard * SHOW_USAGE_AT;
  function usageBar() {
    const box = document.createDocumentFragment(), bar = el("div", "usage"), fill = el("i"), line = el("div", "usage-line");
    fill.style.width = Math.min(100, usage.used / usage.limit * 100) + "%";
    bar.classList.toggle("low", isLow());
    bar.append(fill);
    line.append(el("span", null, "CARTESIA THIS MONTH"), el("span", null, `${pretty(usage.used)} / ${pretty(usage.limit)}`));
    box.append(bar, line);
    return box;
  }
  function renderUsage() {
    if (!usage) return;
    playerUsage.replaceChildren(...(usage.hasKey && isLow() ? [usageBar()] : []));
  }
  async function refreshUsage() {
    try {
      usage = await (await fetch("/api/brief-voice/status")).json();
      render();
      refreshSettings("brief");
    } catch { /* the helper is restarting: the next refresh catches up */ }
  }

  // ---- in the settings panel ----
  let keyMessage = "";
  const redrawBrief = () => refreshSettings("brief", { force: true });
  async function sendKey(key) {
    keyMessage = "Checking with Cartesia…";
    redrawBrief();
    try {
      const r = await postJson("/api/brief-voice/key", { key });
      const body = await r.json();
      if (body.error) keyMessage = body.error;
      else {
        usage = body;
        keyMessage = "";
        prepare(false); // read today's brief again in the new voice
      }
    } catch { keyMessage = "Couldn't reach the helper"; }
    redrawBrief();
  }
  function usageSetting() {
    if (!usage) return [];
    const bar = el("div", "set-usage" + (isLow() ? " low" : "")), fill = el("i");
    fill.style.width = Math.min(100, usage.used / usage.limit * 100) + "%";
    bar.append(fill);
    return [bar, hint(`${pretty(usage.used)} of ${pretty(usage.limit)} characters this month. This brief is ${charCount(state.brief?.lines || [])} of ${MAX_BRIEF_CHARS}. Replays are free. At ${pretty(usage.guard)} a month, Heart takes over.`)];
  }
  function keySetting() {
    const message = keyMessage ? [hint(keyMessage)] : [];
    if (usage?.hasKey) return [row("Key", stateText("SAVED"), miniButton("REMOVE", () => sendKey(null), true)), ...message, ...usageSetting()];
    return [
      lineForm({ placeholder: "Paste your Cartesia API key", label: "SAVE", type: "password", onSubmit: key => sendKey(key) }),
      ...message,
      hint("Kept on this PC by the helper and never put in saved data or backups. Without a key, Heart reads for free."),
    ];
  }
  addSetting("jarvis", () => {
    const s = settings();
    return [
      row("Jarvis calls you", seg([["fixed", "MEATBAG"], ["rotate", "ROTATE"]], s.nick, v => { s.nick = v; save(); refreshSettings("jarvis"); prepare(true); })),
      hint(NICK_HINT[s.nick]),
    ];
  });
  addSetting("brief", () => {
    const s = settings();
    return [
      row("Who writes it", seg([["claude", "CLAUDE"], ["template", "TEMPLATE"]], s.source, v => { s.source = v; save(); redrawBrief(); prepare(true); })),
      hint(SRC_HINT[s.source]),
      row("Play by itself after 06:00", toggle(s.auto, on => { s.auto = on; save(); redrawBrief(); })),
    ];
  });
  // Private: whether a paid voice account is linked, and how much of it you've used
  addSetting("brief", () => [sub("CARTESIA VOICE (ARCHIE)"), ...keySetting()], { private: true });
  onSettingsOpen(refreshUsage);

  function renderScript() {
    const lines = making && state.brief?.day !== today() ? [] : state.brief?.lines || []; // not yesterday's while today's is being written
    script.replaceChildren(...lines.map((s, i) => el("span", i === index && playing ? "now" : null, s + " ")));
    if (!lines.length) script.append(el("span", "none", making ? "Writing today's brief…" : "No brief yet today."));
  }
  function render() {
    const fresh = morning() && state.brief?.heard !== today();
    chip.classList.toggle("fresh", fresh && panel.hidden);
    chip.classList.toggle("worded", fresh && panel.hidden && !state.done); // no room for the word next to a tally
    chip.classList.toggle("on", !panel.hidden);
    titleDay.textContent = "☀ MORNING BRIEF · " + new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).toUpperCase();
    titleBy.textContent = state.brief?.by === "claude" ? "BY CLAUDE" : state.brief?.by === "template" ? "TEMPLATE" : "";
    const archie = voice ? voice === "cartesia" : usage?.hasKey;
    who.innerHTML = archie ? "VOICE · <b>ARCHIE</b> · CARTESIA" : `VOICE · <b>HEART</b> · KOKORO${BACKUP_NOTICE[whyBackup] ? " BACKUP" : ""}`;
    const trimmed = state.brief?.trimmed;
    const notes = [voice === "kokoro" && BACKUP_NOTICE[whyBackup], trimmed && `Too long: dropped ${trimmed} sentence${trimmed > 1 ? "s" : ""} to stay under ${MAX_BRIEF_CHARS} characters.`].filter(Boolean);
    notice.textContent = notes.join(" ");
    notice.hidden = !notes.length;
    renderUsage();
    renderPos();
  }
  function renderPos() {
    const lines = state.brief?.lines || [];
    const ready = lines.length && clips.filter(Boolean).length === lines.length;
    const total = clips.reduce((a, c) => a + (c ? c.audio.length / c.rate : 0), 0);
    if (playing && waiting || wantPlay) pos.textContent = status || "GETTING READY…"; // plays as soon as the next line is voiced
    else if (playing) {
      const done = clips.slice(0, index).reduce((a, c) => a + c.audio.length / c.rate, 0) + (ctx ? ctx.currentTime - clipStart : 0);
      pos.textContent = `${clock(done)} / ${clock(total)}`;
    } else pos.textContent = status || (ready ? `READY · ${clock(total)}` : lines.length ? "" : "—");
  }

  // ---- writing the brief ----
  async function facts() {
    const now = new Date(), out = [`Today: ${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}`, `Time now: ${spokenTime(now)}`];
    try {
      const w = await (await fetch("/api/weather")).json();
      if (!w.error) out.push(`Weather outside: ${Math.round(w.temp)} degrees, ${describe(w.code).toLowerCase()}, high ${Math.round(w.high)}, low ${Math.round(w.low)}` +
        (w.hours?.some(h => h.rain >= 50) ? ", rain likely later" : ""));
    } catch { /* no weather today */ }
    const events = calendar?.events || [];
    const allDay = events.filter(e => e.allDay && new Date(e.start) <= now && new Date(e.end) > now).map(e => stripEmoji(e.title));
    const timed = events.filter(e => !e.allDay && dayKey(new Date(e.start)) === dayKey(now) && new Date(e.end) > now);
    if (allDay.length) out.push(`All day today: ${allDay.join("; ")}`);
    out.push(timed.length ? `Calendar today: ${timed.map(e => `${spokenTime(new Date(e.start))} ${stripEmoji(e.title)}`).join("; ")}` : "Calendar today: nothing timed");
    const open = shownTasks().filter(t => !t.done), active = open.find(t => t.id === state.activeId) || open[0];
    if (active) out.push(`Main task: ${active.name}`);
    if (open.length > 1) out.push(`Other open tasks: ${open.length - 1}`);
    return out;
  }
  async function write() {
    const f = await facts(), names = nicknames();
    if (settings().source === "claude") {
      try {
        const r = await postJson("/api/brief", { facts: f.join("\n"), nicknames: names });
        const body = await r.json();
        if (body.text) return { ...fitLength(sentences(body.text), MAX_BRIEF_CHARS), by: "claude" };
        console.warn("brief: Claude didn't write it:", body.error);
      } catch (e) { console.warn("brief: Claude failed:", e); }
    }
    return { ...fitLength(templateBrief(f, names), MAX_BRIEF_CHARS), by: "template" };
  }

  // Writes today's brief if there isn't one (or force), then makes the audio in the background. The voice
  // model is only loaded when the brief will be played (not heard yet, or the panel was opened).
  async function prepare(force, withVoice = true) {
    if (making) { if (force) redo = true; return; } // a setting changed mid-way: write it again once this one is done
    making = true;
    stop(true);
    if (!panel.hidden) wantPlay = true; // remade while open (a setting, MAKE A NEW ONE): play the new one
    try {
      if (force || state.brief?.day !== today() || !state.brief.lines?.length) {
        status = "WRITING…"; clips = []; renderScript(); render();
        const { lines, by, trimmed } = await write();
        state.brief = { day: today(), lines, by, trimmed, heard: state.brief?.day === today() ? state.brief.heard : null };
        save();
        withVoice = true;
      }
      clips = [];
      voice = null; whyBackup = "";
      renderScript(); render();
      if (!withVoice) return;
      tryPlay(); // the panel is open: start now, each line plays as soon as it's voiced
      const lines = state.brief.lines;
      await voiceBrief(lines, state.brief.day, {
        shouldStop: () => redo,
        onVoice: (who, why = "") => { voice = who; whyBackup = why; render(); },
        onStatus: text => { status = text; render(); },
        onClip: (i, clip) => {
          if (state.brief.lines !== lines) return; // a newer brief replaced this one
          clips[i] = clip;
          status = clips.filter(Boolean).length < lines.length ? `PREPARING ${clips.filter(Boolean).length}/${lines.length}` : "";
          if (waiting && i === index) playClip();
          render();
        },
      });
      status = "";
      refreshUsage();
    } catch (e) {
      console.error("brief:", e);
      status = "VOICE FAILED";
      wantPlay = false;
      if (waiting) stop(true);
    } finally {
      making = false;
      if (redo) { redo = false; prepare(true); return; }
      render();
      maybeAutoPlay();
    }
  }

  // ---- playing ----
  function playClip() {
    const clip = clips[index];
    if (!clip) { waiting = true; return; } // still being made; onClip starts it
    waiting = false;
    const buf = ctx.createBuffer(1, clip.audio.length, clip.rate);
    buf.copyToChannel(clip.audio, 0);
    source = ctx.createBufferSource();
    source.buffer = buf;
    source.connect(analyser);
    source.onended = () => {
      if (!playing || source?.buffer !== buf) return;
      index++;
      if (index >= state.brief.lines.length) stop(true); else playClip();
      renderScript();
    };
    clipStart = ctx.currentTime;
    source.start();
    renderScript();
  }
  function start() {
    if (!state.brief?.lines?.length) return;
    if (!ctx) {
      ctx = new AudioContext();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.connect(ctx.destination);
    }
    ctx.resume().catch(() => {});
    playing = true;
    panel.classList.add("speaking");
    if (state.brief.heard !== today()) { state.brief.heard = today(); save(); }
    playClip();
    tick();
    render();
  }
  function tryPlay() {
    // Only today's: opened while a new day's brief is being written, it waits for that one (prepare calls this again)
    if (!wantPlay || state.brief?.day !== today() || !state.brief.lines?.length || panel.hidden) return;
    wantPlay = false;
    start();
  }
  function stop(reset) {
    playing = false; waiting = false;
    cancelAnimationFrame(rafId);
    if (source) { source.onended = null; try { source.stop(); } catch { /* not started */ } source = null; }
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
    panel.classList.remove("speaking");
    bars.forEach(b => { b.style.height = ""; });
    if (reset) index = 0;
    renderScript();
    renderPos();
  }
  // The bars follow the real sound: loudness of a slice of the spectrum per bar
  function tick() {
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    bars.forEach((b, i) => { b.style.height = (4 + data[Math.floor(i * data.length / METER_BARS / 1.6)] / 255 * 26) + "px"; });
    renderPos();
    rafId = requestAnimationFrame(tick);
  }

  // Opening plays the brief: right away if it's voiced, else as soon as the first line is
  function setOpen(on) {
    panel.hidden = !on;
    wantPlay = on;
    if (!on) stop(true);
    else if ((!clips.length || state.brief?.day !== today()) && !making) prepare(false); // e.g. already heard this morning, so it wasn't voiced at start
    else tryPlay();
    render();
  }
  chip.onclick = e => { e.stopPropagation(); setOpen(panel.hidden); }; // the heading also folds the card
  again.onclick = () => { stop(true); start(); };
  fresh.onclick = () => prepare(true);
  close.onclick = () => setOpen(false);

  // ---- when to write and when to play by itself ----
  function maybeAutoPlay() {
    if (!autoPending || !settings().auto || !morning() || state.brief?.heard === today() || playing) return;
    const lines = state.brief?.lines || [];
    if (state.brief?.day !== today() || !lines.length || !clips[0]) return; // starts again when prepare finishes
    autoPending = false;
    setOpen(true);
  }
  const heardToday = () => state.brief?.day === today() && state.brief.heard === today();
  // Someone's at the PC unless the window says otherwise (5 minutes with no mouse or keyboard, host/presence.ps1).
  // Starts true: starting the dashboard, or working straight through 06:00, sends no "back".
  let atPC = true;
  function checkDay() {
    if (isBriefDue({ hour: new Date().getHours(), atPC, briefDay: state.brief?.day, today: today() })) prepare(false, !heardToday());
    render();
  }
  onHostCommand("away", () => { atPC = false; });
  onHostCommand("back", () => { atPC = true; autoPending = true; checkDay(); maybeAutoPlay(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { atPC = true; checkDay(); } }); // showing the window takes a person
  onChange(render); // the tally decides whether the chip has room for its word
  setInterval(checkDay, CHECK_MS);

  // At start: wait for the calendar (or give up after a while), then write today's brief or voice the saved one.
  // Being at the PC when it starts counts as "first time at the PC" for auto-play.
  let started = false;
  const begin = () => {
    if (started) return;
    started = true;
    autoPending = true;
    if (morning()) prepare(false, !heardToday()); else render();
  };
  onCalendar(d => { calendar = d; begin(); });
  setTimeout(begin, CALENDAR_WAIT_MS);
  renderScript();
  render();
  refreshUsage();
}
