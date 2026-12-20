// Creates drafts/<name>-draft.html from template.html with the app's current Instrument styles copied in.
// Usage: node .claude/skills/jarvis-draft/new-draft.js <name> "<Title>"
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../../..");
const BASE_CSS = path.join(ROOT, "public/styles/base.css");
const TEMPLATE = path.join(__dirname, "template.html");
const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/; // kebab-case, so the file name matches the others in drafts/

const [name, title] = process.argv.slice(2);
if (!name || !title || !NAME_PATTERN.test(name)) {
  console.error('Usage: node new-draft.js <kebab-name> "<Title>"   e.g. node new-draft.js focus-stats "Focus stats"');
  process.exit(1);
}

const out = path.join(ROOT, "drafts", `${name.replace(/-draft$/, "")}-draft.html`);
// Never overwrite: an existing draft holds the user's picks and tweaks
if (fs.existsSync(out)) {
  console.error(`Already exists: ${out}`);
  process.exit(1);
}

// Function replacers, so a "$" in the CSS or title isn't read as a replacement pattern
const html = fs.readFileSync(TEMPLATE, "utf8")
  .replace("{{BASE_CSS}}", () => fs.readFileSync(BASE_CSS, "utf8").trim())
  .replace("{{DATE}}", () => new Date().toISOString().slice(0, 10))
  .replaceAll("{{TITLE}}", () => title.replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]));

fs.writeFileSync(out, html);
console.log(out);
