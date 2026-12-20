// The rail's GIT lamp (option A of drafts/git-lamp-draft.html): a LED, green / amber / red, and a short readout
// (+3 files waiting, ↑2 not pushed, or days since the last commit). Its card lists the waiting files, Jarvis's line and
// the commands to run next, each with a COPY button, so you learn them instead of just being nagged.
// The helper reads git (git-status.js); everything from it is set with textContent (file names and commit messages).
import { el } from "./dom.js";

const COPIED_MS = 1200;
const LAMP = { ok: "#39f27a", warn: "#ffb52e", hot: "#ff5d4d" };
const HOUR = 3600 * 1000;
const ago = ms => { const h = (Date.now() - ms) / HOUR; return h < 1 ? Math.round(h * 60) + "m ago" : h < 24 ? Math.round(h) + "h ago" : Math.floor(h / 24) + "d ago"; };
const commands = g => g.count ? ["git status", "git add -A", 'git commit -m "feat: "'] : g.ahead ? ["git log --oneline origin/main..main", "git push"] : [];

export function gitTag() {
  const tag = el("div", "tag tag-git off");
  tag.append(el("span", "lb", "GIT"), el("span", "led"), el("span", "v", "–"));
  return tag;
}

export function renderGitTag(tag, g) {
  const ok = g && !g.error;
  tag.classList.toggle("off", !ok);
  tag.classList.toggle("warn", ok && g.level === "warn");
  tag.classList.toggle("hot", ok && g.level === "hot");
  tag.querySelector(".v").textContent = ok ? g.short : "–";
}

function copyButton(text) {
  const b = el("button", "since-btn", "COPY");
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = "COPIED"; } catch { b.textContent = "FAILED"; }
    setTimeout(() => { b.textContent = "COPY"; }, COPIED_MS);
  };
  return b;
}

const row = (k, val, title) => { const r = el("div", "row"); r.append(el("span", null, k), el("b", null, val)); if (title) r.title = title; return r; };

export function gitDetails(g, pinned) {
  const t = el("div", "t");
  const led = el("span", "led");
  led.style.setProperty("--c", LAMP[g?.level] || LAMP.ok);
  t.append(led, "GIT · JARVIS-DASHBOARD");
  const hint = el("div", "hint", pinned ? "click GIT again to close" : "click to pin (then COPY works)");
  if (!g || g.error) return [t, el("div", "cond", g?.error || "Reading git…"), hint];
  const big = el("div", "big", String(g.count || g.ahead || g.days));
  big.append(el("small", null, g.count ? " uncommitted" : g.ahead ? " not pushed" : "d since last commit"));
  const kids = [t, big, row("Branch", g.branch || "–"), row("Last commit", g.last ? ago(g.last) : "–"), row("↳", g.message || "–", g.message)];
  if (g.count) {
    const ul = el("ul", "git-files");
    for (const [code, file] of g.files) { const li = el("li"); li.append(el("i", code === "??" ? "new" : null, code === "??" ? "+" : code.trim()[0] || "M"), file); li.title = file; ul.append(li); }
    if (g.more) ul.append(el("li", "more", `+${g.more} more`));
    kids.push(ul);
  }
  kids.push(el("div", "git-say", g.say));
  const cmds = commands(g);
  if (cmds.length) {
    const box = el("div", "git-cmds");
    for (const c of cmds) { const r = el("div", "git-cmd"); r.append(el("code", null, c), copyButton(c)); box.append(r); }
    kids.push(box);
  }
  kids.push(el("div", "hint", "Red after 24 h waiting or 5 quiet days"), hint);
  return kids;
}
