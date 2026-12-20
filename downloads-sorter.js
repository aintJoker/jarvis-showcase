// The Downloads sorter, a routine for routines.js. It looks only at files lying directly in Downloads:
//   invoice PDFs (faktura, invoice, purring...)  → Downloads\Bills     (bill-radar.js lists these)
//   receipt PDFs (kvittering, receipt...)        → Downloads\Receipts
//   installers older than INSTALLER_DAYS         → Downloads\Old installers
//   the bank's statements (OversiktKonti-*.csv)  → Downloads\Bank         (money.js reads these)
// It only moves, never deletes, and never overwrites (a clash becomes "name (2).pdf"). Files still downloading or newer
// than SETTLE_MS are left alone. UNDO moves the file back if nothing has taken its place.
// Fake PDFs are a common way in for trojans, so a "PDF" only counts if its first bytes really are a PDF (%PDF-), and a
// name with hidden direction or control characters ("Faktura\u202Efdp.exe" shows as "Fakturaexe.pdf") is never touched.
// Moving within the same drive keeps Windows' "downloaded from the internet" mark, so readers still open it carefully.
const fs = require("fs");
const path = require("path");

const TARGETS = { bills: "Bills", receipts: "Receipts", installers: "Old installers", bank: "Bank" };
const SETTLE_MS = 5 * 60 * 1000;
const INSTALLER_DAYS = 30;
const EVERY_MS = 10 * 60 * 1000;
const PARTIAL = /\.(crdownload|part|partial|download|tmp)$/i;
const BILL_WORDS = /faktura|invoice|regning|purring|betalingsvarsel|inkasso|forfall/i;
const RECEIPT_WORDS = /kvittering|receipt|ordrebekreftelse|order.?confirmation/i;
const INSTALLER = /\.(exe|msi|msix|msixbundle|appx|appxbundle)$/i;
const BANK_NAME = /^OversiktKonti-[^\/]*\.csv$/i;
const BANK_HEADER = /^﻿?Dato;Beskrivelse;Rentedato;Inn;Ut;/;
const HIDDEN_CHARS = /[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

// Where a file belongs (a key of TARGETS), or null to leave it. Pure, for the tests.
function classify(name, mtimeMs, now) {
  const age = now - mtimeMs;
  if (age < SETTLE_MS || PARTIAL.test(name) || name.startsWith(".") || HIDDEN_CHARS.test(name)) return null;
  if (BANK_NAME.test(name)) return "bank";
  if (/\.pdf$/i.test(name)) return RECEIPT_WORDS.test(name) ? "receipts" : BILL_WORDS.test(name) ? "bills" : null;
  return INSTALLER.test(name) && age > INSTALLER_DAYS * 864e5 ? "installers" : null;
}

// Whether a file starts like a real PDF, whatever its name says
function isRealPdf(file) {
  const fd = fs.openSync(file, "r"), head = Buffer.alloc(5);
  try { fs.readSync(fd, head, 0, 5, 0); } finally { fs.closeSync(fd); }
  return head.toString("latin1") === "%PDF-";
}

// Whether a file starts like the bank's statement CSV
function isBankStatement(file) {
  const fd = fs.openSync(file, "r"), head = Buffer.alloc(40);
  try { fs.readSync(fd, head, 0, 40, 0); } finally { fs.closeSync(fd); }
  return BANK_HEADER.test(head.toString("utf8"));
}

// "name.pdf", or "name (2).pdf" and up if that's taken
function freeName(dir, name) {
  const { name: base, ext } = path.parse(name);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${base} (${n})${ext}`;
    if (!fs.existsSync(path.join(dir, candidate))) return candidate;
  }
}

function createDownloadsSorter({ folder, now = Date.now }) {
  const targetDirs = Object.values(TARGETS).map(t => path.join(folder, t).toLowerCase());
  return {
    id: "downloads",
    name: "Downloads sorter",
    about: "Moves invoice and receipt PDFs into Bills and Receipts, bank statements into Bank, and month-old installers into Old installers",
    everyMs: EVERY_MS,
    async plan() {
      const actions = [];
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = path.join(folder, entry.name), stat = fs.statSync(file);
        const target = classify(entry.name, stat.mtimeMs, now());
        if (target === "bank" ? !isBankStatement(file) : target && target !== "installers" && !isRealPdf(file)) continue; // named like one, but isn't
        if (target) actions.push({ key: `${entry.name}|${stat.mtimeMs}`, text: `${entry.name} → ${TARGETS[target]}`, data: { name: entry.name, target } });
      }
      return actions;
    },
    async apply({ name, target }) {
      const from = path.join(folder, name);
      if (!TARGETS[target] || path.basename(name) !== name || !fs.existsSync(from)) return { ok: false, error: "The file isn't in Downloads any more" };
      const dir = path.join(folder, TARGETS[target]);
      fs.mkdirSync(dir, { recursive: true });
      const to = path.join(dir, freeName(dir, name));
      fs.renameSync(from, to);
      return { ok: true, undo: { from, to } };
    },
    async undo({ from, to }) {
      // receipts.json is a file on disk: only move between Downloads and its own folders, whatever it says
      if (path.dirname(from).toLowerCase() !== folder.toLowerCase() || !targetDirs.includes(path.dirname(to).toLowerCase())) return { ok: false, error: "Jarvis only moves files inside Downloads" };
      if (!fs.existsSync(to)) return { ok: false, error: "The file has moved since" };
      if (fs.existsSync(from)) return { ok: false, error: "Another file with that name is in Downloads now" };
      fs.renameSync(to, from);
      return { ok: true };
    },
  };
}

module.exports = { createDownloadsSorter, classify, isBankStatement, freeName, BANK_NAME, BANK_HEADER };
