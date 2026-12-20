// Text from outside going into one of Claude's prompts: task names (other programs can add them), notes, calendar titles,
// Jarvis memory, learning notes. It goes inside a block such as <dashboard> or <memory>, and the prompt says the block is
// data, not instructions. That only holds if the text can't end the block itself, so its tags are stripped, repeatedly:
// one pass over "</me<memory>mory>" would leave a fresh "</memory>" behind. Invisible characters go too (they can hide
// words from the user that Claude still reads), keeping line breaks.
const { stripInvisible } = require("./public/core/command-list.js");

// Removes <tag>, </tag> and < / tag > for each tag (any case, with attributes) until nothing more changes
function stripTags(text, tags) {
  const names = tags.map(t => t.replace(/[^a-z-]/gi, "")).join("|");
  const re = new RegExp(`<\\s*\\/?\\s*(?:${names})(?![\\w-])[^>]*>`, "gi");
  let out = String(text ?? ""), before;
  do { before = out; out = out.replace(re, ""); } while (out !== before);
  return out;
}

// "<tag>\n…\n</tag>" with the text cleaned so the closing tag at the end is the only one
const fence = (tag, text) => `<${tag}>\n${stripTags(stripInvisible(text ?? ""), [tag])}\n</${tag}>`;

module.exports = { stripTags, fence };
