// What the Claude card's command tool is allowed to rest on. Each session gets its own token, good only while that
// session is answering, and is watched for what it reads. Once a chat has read something a stranger could have
// written (a mail, an invite, a shared page), Claude can't reliably tell those words from yours, so from then on its
// commands wait for a click until you start a new chat. This is called taint tracking.
const crypto = require("crypto");

const MAX_REMEMBERED = 200;
const OWN_TOOL = /^mcp__jarvis__/;
// Strangers name songs and playlists, so Spotify's answers make commands wait too. Music itself still plays: "play
// something calm" has to look a song up first, and all a poisoned title can do from there is open Spotify.
const MUSIC_TOOL = /^mcp__claude_ai_Spotify__/;
const BEARER = /^Bearer ([0-9a-f]{64})$/;

function createCardGuard() {
  const byToken = new Map();
  const remembered = new Map(); // chat id -> { tainted, holdMusic }. A chat that's not in here counts as having read anything.

  function remember(entry) {
    if (!entry.chatId) return;
    remembered.delete(entry.chatId);
    remembered.set(entry.chatId, { tainted: entry.tainted, holdMusic: entry.holdMusic });
    if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value);
  }

  return {
    // A brand-new chat is clean. A resumed one we know nothing about (the helper restarted) isn't: it may have read anything.
    open(resumeId) {
      const known = resumeId ? remembered.get(resumeId) ?? { tainted: true, holdMusic: true } : { tainted: false, holdMusic: false };
      const entry = { token: crypto.randomBytes(32).toString("hex"), chatId: resumeId || null, ...known, answering: false };
      byToken.set(entry.token, entry);
      return entry;
    },
    close(entry) { byToken.delete(entry.token); },
    setChatId(entry, chatId) { entry.chatId = chatId; remember(entry); },
    // Anything that isn't known counts as outside text, including connectors added later
    sawTool(entry, name) {
      const tool = String(name);
      if (OWN_TOOL.test(tool)) return;
      entry.tainted = true;
      if (!MUSIC_TOOL.test(tool)) entry.holdMusic = true;
      remember(entry);
    },
    // Not a tool name but what came back: the recall tool is our own, yet a pinned clipboard item can say anything
    sawOutsideText(entry) {
      entry.tainted = true;
      entry.holdMusic = true;
      remember(entry);
    },
    setAnswering(entry, answering) { entry.answering = answering; },
    // The entry behind an Authorization header, only while that session is answering a question
    forHeader(header) {
      const match = BEARER.exec(typeof header === "string" ? header : "");
      const entry = match && byToken.get(match[1]);
      return entry?.answering ? entry : null;
    },
  };
}

module.exports = { createCardGuard };
