// Money: reads the bank's account statements (OversiktKonti-*.csv, saved from the online bank) in Downloads\Bank, here on
// the PC, and finds the subscriptions, leaks and yearly charges for the MONEY card (option of drafts/jarvis-next-draft.html).
// Statement text is outside data: every field is checked and cut short, and none of it is ever logged, sent to Claude or
// put in the brief. Cash withdrawals are totalled apart (cashByMonth) and only reach ⚙'s private section.
// Several statements may overlap: a charge counts as often as it shows in the one statement that has it most.
// Labels say what a merchant is (sub, bill, leak, yearly, cancelled, ignore, oneoff): SEEDS below, then yours in
// money-labels.json, which win. Unlabeled monthly charges show as subscriptions until you say otherwise.
const fs = require("fs");
const path = require("path");
const { stripInvisible } = require("./public/core/command-list.js");
const { localDay, writeJsonAtomic } = require("./paths");
const { freeName, isBankStatement, classify, BANK_NAME, BANK_HEADER } = require("./downloads-sorter");

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 20000;
const MAX_FILES = 40;
const MONTH_GAP = [26, 35];     // days between charges for "monthly" (median)
const ACTIVE_DAYS = 45;         // no charge for this long: stopped
const JUMP = 1.1;               // a price this much over the last one is marked
const STEADY = 1.15;            // an unlabeled series counts only if its last 3 prices stay this close (shops vary more)
const LEAK_DAYS = 90;           // leaks are averaged over the last 3 months
const CASH = /\bATM\b|KONTANT I BUTIKK UTTAK|KONTANTUTTAK/i;
const KINDS = ["sub", "bill", "leak", "yearly", "cancelled", "ignore", "oneoff"];
const APPLE_HOW = "iPhone Settings → your name → Subscriptions";
const SEEDS = { // example labels; your own are added in the MONEY drawer
  spotify: { kind: "sub", name: "Spotify", how: "spotify.com/account → Manage plan" },
  claude: { kind: "sub", name: "Claude", how: "claude.ai → Settings → Billing" },
  gamehub: { kind: "sub", name: "GameHub", how: "Your GameHub account → Subscriptions" },
  "gamehub:999": { kind: "oneoff" },
  apple: { kind: "leak", name: "App Store buys", how: APPLE_HOW },
  "apple:59": { kind: "sub", name: "Password manager", how: APPLE_HOW },
  "apple:44": { kind: "sub", name: "Photo app", how: APPLE_HOW },
  "apple:12": { kind: "sub", name: "iCloud+", how: "iPhone Settings → your name → iCloud" },
  fanclub: { kind: "cancelled", name: "Fanclub" },
  pctuner: { kind: "yearly", name: "PC Tuner", cancel: true, how: "Cancel the auto-renewal in your PC Tuner account" },
  "visa-fee": { kind: "yearly", name: "Card fee" },
  rent: { kind: "bill", name: "Rent" }, power: { kind: "bill", name: "Power" }, sms: { kind: "bill", name: "Bank SMS" },
  mobile: { kind: "bill", name: "Mobile", watch: true },
};
const KNOWN = [[/apple\.com\/bill/i, "apple"], [/spotify/i, "spotify"], [/anthropic|claude/i, "claude"], [/gamehub/i, "gamehub"],
  [/fanclub/i, "fanclub"], [/pc ?tuner/i, "pctuner"], [/visa bankkort/i, "visa-fee"], [/power co/i, "power"],
  [/mobile co/i, "mobile"], [/sms varsling/i, "sms"], [/eiendom|husleie/i, "rent"]];

const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const addYear = day => { // 29 Feb → 28 Feb next year
  const y = Number(day.slice(0, 4)) + 1, md = day.slice(4);
  return md === "-02-29" && new Date(y, 1, 29).getMonth() !== 1 ? `${y}-02-28` : `${y}${md}`;
};
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const title = s => s.charAt(0).toUpperCase() + s.slice(1);

// One CSV line into fields: ";"-separated, fields may be "quoted" with "" for a quote
function fields(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ";") { out.push(cur); cur = ""; } else cur += c;
  }
  return [...out, cur];
}
function parseDate(s) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  if (!m) return null;
  const day = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(day + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === day ? day : null;
}
// "-1 234,50" → -1234.5; "" → 0; anything else → NaN
function parseAmount(s) {
  const t = s.replace(/[\s ]/g, "");
  if (!t) return 0;
  return /^-?\d{1,3}(\.\d{3})*(,\d{1,2})?$|^-?\d+(,\d{1,2})?$/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : NaN;
}

// A statement's text → [{ date: "YYYY-MM-DD", text, amount }] (amount < 0 is money out); [] if it isn't one
function parseStatement(text) {
  const lines = String(text).split(/\r?\n/);
  if (!BANK_HEADER.test(lines[0])) return [];
  const rows = [];
  for (const line of lines.slice(1, MAX_ROWS + 1)) {
    const f = fields(line);
    const date = parseDate(f[0]), inn = parseAmount(f[3] ?? ""), out = parseAmount(f[4] ?? "");
    const desc = stripInvisible(f[1] ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
    const amount = inn || out;
    if (date && desc && Number.isFinite(inn) && Number.isFinite(out) && amount && Math.abs(amount) < 1e7) rows.push({ date, text: desc, amount });
  }
  return rows;
}

// Several statements' rows → one list without double counting the overlap
function mergeStatements(lists) {
  const best = new Map();
  for (const rows of lists) {
    const counts = new Map();
    for (const r of rows) {
      const key = `${r.date}|${r.text}|${r.amount}`, c = counts.get(key) || { row: r, n: 0 };
      c.n++;
      counts.set(key, c);
    }
    for (const [key, c] of counts) if (c.n > (best.get(key)?.n || 0)) best.set(key, c);
  }
  return [...best.values()].flatMap(c => Array(c.n).fill(c.row)).sort((a, b) => a.date.localeCompare(b.date));
}

// "SPOTIFY*P49EE04D61" → "spotify"; unknown: the first two words without numbers ("Some Shop AS 12345" → "some shop")
function merchantOf(text) {
  const known = KNOWN.find(([re]) => re.test(text));
  if (known) return known[1];
  const words = text.toLowerCase().replace(/^[a-z]{2,4}\*/, "").split("*")[0].split(/\s+/)
    .filter(w => !/\d/.test(w)).map(w => w.replace(/[^a-zæøå&-]/g, "")).filter(Boolean);
  return words.slice(0, 2).join(" ") || null;
}

const isCash = r => r.amount < 0 && CASH.test(r.text);
function cashByMonth(rows) {
  const months = new Map();
  for (const r of rows.filter(isCash)) months.set(r.date.slice(0, 7), (months.get(r.date.slice(0, 7)) || 0) - r.amount);
  return [...months].sort().reverse().slice(0, 12).map(([month, total]) => ({ month, total: Math.round(total) }));
}

// Rows + labels → what the card shows
function analyse(rows, userLabels, today) {
  const labels = Object.assign(Object.create(null), SEEDS, userLabels); // a merchant called "constructor" finds nothing
  const series = new Map(), leakRows = [];
  for (const r of rows) {
    if (r.amount >= 0 || isCash(r)) continue;
    const m = merchantOf(r.text), amount = Math.round(-r.amount);
    if (!m) continue;
    const own = labels[`${m}:${amount}`], label = own || labels[m];
    if (label?.kind === "ignore" || label?.kind === "oneoff") continue;
    const key = own || m === "apple" ? `${m}:${amount}` : m;
    if (!series.has(key)) series.set(key, { key, merchant: m, label, charges: [] });
    series.get(key).charges.push({ date: r.date, amount: -r.amount });
  }
  const subs = [], bills = [], leaks = [], yearly = [], cancelled = [];
  for (const s of series.values()) {
    const { charges, label, merchant } = s, last = charges.at(-1), kind = label?.kind;
    const gaps = charges.slice(1).map((c, i) => days(c.date, charges[i].date));
    const recent = charges.slice(-3).map(c => c.amount), steady = !!label || Math.max(...recent) <= Math.min(...recent) * STEADY;
    const isMonthly = steady && charges.length >= 3 && median(gaps) >= MONTH_GAP[0] && median(gaps) <= MONTH_GAP[1];
    const active = days(today, last.date) <= ACTIVE_DAYS, amount = Math.round(last.amount);
    const name = label?.name && !(kind === "leak" && isMonthly) ? label.name : merchant === "apple" ? `Apple ${amount} kr` : title(merchant);
    if (kind === "yearly") {
      let next = addYear(last.date);
      while (next < today) next = addYear(next);
      yearly.push({ key: s.key, name, amount, next, daysLeft: days(next, today), cancel: !!label.cancel, how: label.how });
    } else if (kind === "cancelled") {
      if (active) leaks.push({ key: s.key, name, text: `charged ${amount} kr on ${last.date}, but it was cancelled`, warn: true });
      else if (charges.length > 1 && last.date.slice(0, 4) === today.slice(0, 4)) cancelled.push({ key: s.key, name, amount, until: last.date });
    } else if (kind === "bill") {
      if (!active) continue;
      bills.push({ name, day: Number(last.date.slice(8)) });
      const usual = charges.length > 1 && median(charges.slice(-4, -1).map(c => c.amount));
      if (label.watch && usual && last.amount > usual * JUMP) leaks.push({ key: s.key, name, text: `${amount} kr last time, usually ${Math.round(usual)}`, warn: false });
    } else if (isMonthly || (kind === "sub" && active)) {
      if (active) {
        const prev = charges.at(-2)?.amount;
        subs.push({ key: s.key, name, amount, day: Number(last.date.slice(8)), tag: merchant === "apple" ? "APPLE" : label?.tag, how: label?.how,
          last3: charges.slice(-3).reverse().map(c => ({ date: c.date, amount: c.amount })), labeled: !!label && kind !== "leak",
          jump: prev && last.amount > prev * JUMP ? Math.round((last.amount / prev - 1) * 100) : 0 });
      } else if (last.date.slice(0, 4) === today.slice(0, 4)) cancelled.push({ key: s.key, name, amount, until: last.date });
    } else if (kind === "leak") leakRows.push(...charges.filter(c => days(today, c.date) <= LEAK_DAYS).map(c => ({ ...c, name: label.name })));
  }
  for (const name of new Set(leakRows.map(r => r.name))) {
    const perMonth = Math.round(leakRows.filter(r => r.name === name).reduce((sum, r) => sum + r.amount, 0) / 3);
    leaks.unshift({ key: name, name, perMonth, warn: true });
  }
  const strip = new Map();
  for (const c of [...subs, ...bills]) strip.set(c.day, [...(strip.get(c.day) || []), c.name]);
  subs.sort((a, b) => b.amount - a.amount);
  return {
    subs, total: subs.reduce((sum, s) => sum + s.amount, 0), leaks, cancelled, saving: cancelled.reduce((sum, c) => sum + c.amount, 0),
    yearly: yearly.filter(y => y.daysLeft <= 366).sort((a, b) => a.daysLeft - b.daysLeft),
    strip: [...strip].map(([day, names]) => ({ day, names })).sort((a, b) => a.day - b.day),
  };
}

// bankDir: Downloads\Bank. downloads: where IMPORT looks for new statements. labelsFile: your labels.
// phoneFile: the private ⚙ switch "money on the phone" (off unless you turn it on)
function createMoney({ bankDir, downloads, labelsFile, phoneFile, now = Date.now, readOnly = false }) {
  let labels = {}, cache = null;
  try { labels = JSON.parse(fs.readFileSync(labelsFile, "utf8")); } catch { /* none yet */ }

  function read() {
    let names = [];
    try { names = fs.readdirSync(bankDir).filter(n => BANK_NAME.test(n)).slice(0, MAX_FILES); } catch { /* no Bank folder yet */ }
    const files = names.flatMap(n => { try { return [{ n, stat: fs.lstatSync(path.join(bankDir, n)) }]; } catch { return []; } }) // gone mid-scan
      .filter(f => f.stat.isFile() && f.stat.size <= MAX_FILE_BYTES);
    const sign = files.map(f => `${f.n}|${f.stat.size}|${f.stat.mtimeMs}`).join("/");
    if (cache?.sign !== sign) {
      const lists = files.map(f => parseStatement(fs.readFileSync(path.join(bankDir, f.n), "utf8"))).filter(l => l.length);
      const rows = mergeStatements(lists);
      cache = { sign, rows, files: lists.length, from: rows[0]?.date, to: rows.at(-1)?.date };
    }
    return cache;
  }

  function view() {
    const { rows, files, from, to } = read();
    return { ...analyse(rows, labels, localDay(new Date(now()))), files, lines: rows.length, from, to, folder: bankDir };
  }
  const cash = () => cashByMonth(read().rows);

  // { key, kind, name? }; kind "auto" forgets your label
  function label({ key, kind, name } = {}) {
    key = String(key ?? "");
    if (!/^[a-z0-9æøå &.-]{1,40}(:\d{1,7})?$/.test(key)) return { ok: false, error: "That isn't a merchant Jarvis knows" };
    if (kind !== "auto" && !KINDS.includes(kind)) return { ok: false, error: "Unknown kind" };
    const rest = Object.fromEntries(Object.entries(labels).filter(([k]) => k !== key));
    const clean = stripInvisible(String(name ?? "")).replace(/[<>]/g, "").trim().slice(0, 30);
    labels = kind === "auto" ? rest : { ...rest, [key]: { ...SEEDS[key], kind, ...(clean && { name: clean }) } };
    if (!readOnly) writeJsonAtomic(labelsFile, labels);
    return { ok: true };
  }

  // Moves statements lying in Downloads into Bank (never overwrites), then reads again. Same name checks as the sorter
  // (no symlinks, partial downloads or hidden characters), without its 5-minute wait: you pressed IMPORT.
  function importStatements() {
    if (readOnly) return { ok: false, error: "This copy is read-only" };
    let moved = 0, entries = [];
    try { entries = downloads ? fs.readdirSync(downloads, { withFileTypes: true }) : []; } catch { /* no Downloads folder */ }
    for (const entry of entries) {
      const n = entry.name, from = path.join(downloads, n);
      if (!entry.isFile() || classify(n, 0, Date.now()) !== "bank" || !isBankStatement(from)) continue;
      fs.mkdirSync(bankDir, { recursive: true });
      fs.renameSync(from, path.join(bankDir, freeName(bankDir, n)));
      moved++;
    }
    cache = null;
    return { ok: true, moved };
  }

  // The phone's glance (drafts/phone-more-draft.html, C), only while the switch is on: the monthly total, how many
  // subscriptions and the next yearly renewal. No transactions, no merchants' rows, never cash.
  let onPhone = false;
  try { onPhone = JSON.parse(fs.readFileSync(phoneFile, "utf8")).on === true; } catch { /* off */ }
  const phone = () => onPhone;
  function setPhone(on) {
    if (typeof on !== "boolean") return { ok: false, error: "on must be true or false" };
    onPhone = on;
    if (!readOnly && phoneFile) writeJsonAtomic(phoneFile, { on });
    return { ok: true, on };
  }
  function glance() {
    if (!onPhone) return null;
    try {
      const v = view(), y = v.yearly[0];
      return v.files ? { total: Number(v.total), count: v.subs.length, ...(y && { next: { name: String(y.name).slice(0, 40), daysLeft: Number(y.daysLeft) } }) } : null;
    } catch { return null; } // no Bank folder yet
  }

  return { view, cash, label, importStatements, phone, setPhone, glance };
}

module.exports = { parseStatement, mergeStatements, merchantOf, analyse, cashByMonth, createMoney };
