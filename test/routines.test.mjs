// The routines engine (routines.js), the Downloads sorter and the bill radar. Temp folders only, and the bill radar's
// mail scan is a stand-in, so no test reaches Gmail or Claude.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createRoutines } = require("../routines.js");
const { createDownloadsSorter, classify } = require("../downloads-sorter.js");
const { createBillRadar, clean, parseFound } = require("../bill-radar.js");

const NOW = Date.parse("2026-12-03T12:00:00Z");
const HOUR = 3600 * 1000;
let dir, downloads, clock;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-routines-test-"));
  downloads = path.join(dir, "Downloads");
  fs.mkdirSync(downloads);
  clock = { t: NOW };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

// A file in Downloads, last changed `ageMs` ago. A .pdf gets a real PDF's first bytes unless `content` says otherwise.
function drop(name, ageMs = HOUR, content = /\.pdf$/i.test(name) ? "%PDF-1.7 " + name : name) {
  const file = path.join(downloads, name);
  fs.writeFileSync(file, content);
  fs.utimesSync(file, new Date(NOW - ageMs), new Date(NOW - ageMs));
  return file;
}
const engine = (routines, file = path.join(dir, "routines.json")) => createRoutines({ file, routines, now: () => clock.t });

test("the sorter knows invoices, receipts and old installers, and leaves the rest", () => {
  assert.equal(classify("Faktura_Fjordkraft.pdf", NOW - HOUR, NOW), "bills");
  assert.equal(classify("kvittering-elkjop.pdf", NOW - HOUR, NOW), "receipts");
  assert.equal(classify("setup.exe", NOW - 40 * 24 * HOUR, NOW), "installers");
  assert.equal(classify("setup.exe", NOW - 2 * 24 * HOUR, NOW), null, "a new installer stays");
  assert.equal(classify("faktura.pdf", NOW - 60 * 1000, NOW), null, "still settling");
  assert.equal(classify("faktura.pdf.crdownload", NOW - HOUR, NOW), null, "still downloading");
  assert.equal(classify("holiday.jpg", NOW - HOUR, NOW), null);
  assert.equal(classify("faktura\u202Etxt.exe.pdf", NOW - HOUR, NOW), null, "hidden direction characters");
});

test("a file named like an invoice PDF that isn't a PDF is never moved", async () => {
  drop("Faktura_Telenor.pdf", HOUR, "MZ: a program in disguise");
  drop("Faktura_Telenor.pdf.exe");
  const r = engine([createDownloadsSorter({ folder: downloads, now: () => clock.t })]);
  r.setMode("downloads", "auto");
  await r.tick();
  assert.deepEqual(r.view().receipts, []);
  assert.ok(fs.existsSync(path.join(downloads, "Faktura_Telenor.pdf")));
});

test("ask mode waits for APPLY, skip isn't asked again, and UNDO moves the file back", async () => {
  const bill = drop("faktura-1.pdf"), receipt = drop("receipt.pdf");
  const r = engine([createDownloadsSorter({ folder: downloads, now: () => clock.t })]);
  await r.tick();
  assert.equal(r.view().receipts.length, 0, "off by default");
  r.setMode("downloads", "ask");
  await r.tick();
  const waiting = r.view().receipts;
  assert.deepEqual(waiting.map(x => x.status), ["waiting", "waiting"]);
  assert.ok(fs.existsSync(bill), "nothing moved before APPLY");

  const forBill = waiting.find(x => x.text.startsWith("faktura")), forReceipt = waiting.find(x => x.text.startsWith("receipt"));
  assert.equal((await r.act(forBill.id, "apply")).ok, true);
  assert.ok(fs.existsSync(path.join(downloads, "Bills", "faktura-1.pdf")) && !fs.existsSync(bill));
  await r.act(forReceipt.id, "skip");
  clock.t += 11 * 60 * 1000;
  await r.tick();
  assert.equal(r.view().receipts.filter(x => x.status === "waiting").length, 0, "the skipped file isn't asked about again");

  assert.equal((await r.act(forBill.id, "undo")).ok, true);
  assert.ok(fs.existsSync(bill), "back in Downloads");
  assert.equal((await r.act(forBill.id, "undo")).ok, false, "only once");
  assert.ok(fs.existsSync(receipt));
});

test("auto mode moves at once, never overwrites, and survives a restart", async () => {
  fs.mkdirSync(path.join(downloads, "Bills"));
  fs.writeFileSync(path.join(downloads, "Bills", "faktura.pdf"), "older");
  drop("faktura.pdf");
  const file = path.join(dir, "routines.json");
  const r = engine([createDownloadsSorter({ folder: downloads, now: () => clock.t })], file);
  r.setMode("downloads", "auto");
  await r.tick();
  assert.equal(fs.readFileSync(path.join(downloads, "Bills", "faktura (2).pdf"), "utf8"), "%PDF-1.7 faktura.pdf");
  const again = engine([createDownloadsSorter({ folder: downloads, now: () => clock.t })], file);
  assert.equal(again.view().routines[0].mode, "auto");
  assert.equal(again.view().receipts[0].canUndo, true);
});

test("UNDO only moves between Downloads and its own folders, whatever receipts.json says", async () => {
  const sorter = createDownloadsSorter({ folder: downloads });
  const outside = path.join(dir, "secret.txt");
  fs.writeFileSync(outside, "x");
  assert.equal((await sorter.undo({ from: path.join(downloads, "x.txt"), to: outside })).ok, false);
  assert.ok(fs.existsSync(outside));
  assert.equal((await sorter.apply({ name: "../secret.txt", target: "bills" })).ok, false);
});

test("a bill needs a payee, an amount and a due date; a mail can't sneak more in", () => {
  const today = "2026-12-03";
  assert.deepEqual(clean({ payee: " Fjordkraft​ <b>AS</b> ", amount: "1234.567", due: "2026-12-12", kid: "1234 5678", mailId: "abc" }, today),
    { payee: "Fjordkraft bAS/b", amount: 1234.57, currency: "NOK", due: "2026-12-12", kid: "12345678", mailId: "abc", from: undefined, file: undefined });
  for (const bad of [{ amount: 1, due: "2026-12-12" }, { payee: "X", amount: -1, due: "2026-12-12" }, { payee: "X", amount: 1, due: "12.12.2026" },
    { payee: "X", amount: 1, due: "2029-01-01" }, { payee: "X", amount: 1, due: "2026-12-12", kid: "call me" }, null])
    assert.equal(clean(bad, today), null, JSON.stringify(bad));
  assert.deepEqual(parseFound('Here you go:\n[{"payee":"A"}]\n'), [{ payee: "A" }]);
  assert.deepEqual(parseFound("no bills"), []);
});

test("the bill radar adds found bills once, marks a price jump and warns once per stage", async () => {
  const notices = [];
  const found = [{ payee: "Fjordkraft", amount: 1500, due: "2026-12-05", mailId: "m2" }, { payee: "Fjordkraft", amount: 1000, due: "2026-11-05", mailId: "m1" }];
  const radar = createBillRadar({ file: path.join(dir, "bills.json"), billsDir: path.join(downloads, "Bills"), now: () => clock.t,
    scan: async () => found, notify: (title, body) => notices.push(body) });
  const r = engine([radar.routine]);
  r.setMode("bills", "auto");
  await r.tick();
  clock.t += 13 * HOUR;
  await r.tick();
  const { bills } = radar.view();
  assert.equal(bills.length, 2, "the second scan finds nothing new");
  assert.equal(bills[1].jump, 50);

  radar.set(bills[0].id, { paid: true }); // November's, or it would be warned about as late
  assert.equal(radar.dueTick(), 1);
  assert.match(notices[0], /^1 bill due within 3 days/);
  assert.equal(radar.dueTick(), 0, "not twice");
  radar.set(bills[1].id, { paid: true });
  clock.t += 2 * 24 * HOUR;
  assert.equal(radar.dueTick(), 0, "a paid bill is quiet");
  assert.equal(radar.add({ payee: "Fjordkraft", amount: 1500, due: "2026-12-05" }, "manual").ok, false, "already on the list");
});

test("a bill from a sender domain no earlier bill came from is marked NEW SENDER", () => {
  const radar = createBillRadar({ file: path.join(dir, "bills.json"), billsDir: downloads, now: () => clock.t });
  radar.add({ payee: "Fjordkraft", amount: 900, due: "2026-11-20", from: "Fjordkraft.no" }, "mail");
  clock.t += 1000;
  radar.add({ payee: "Fjordkraft", amount: 950, due: "2026-12-20", from: "fjordkraft.no" }, "mail");
  radar.add({ payee: "Fjordkraft", amount: 4990, due: "2026-12-21", from: "fjordkraft-billing.com" }, "mail");
  radar.add({ payee: "Power Co", amount: 300, due: "2026-12-22", from: "evil.no/../x" }, "manual");
  const flags = Object.fromEntries(radar.view().bills.map(b => [`${b.amount}`, [b.from, b.newSender]]));
  assert.deepEqual(flags, { 900: ["fjordkraft.no", true], 950: ["fjordkraft.no", false], 4990: ["fjordkraft-billing.com", true], 300: [undefined, false] });
});

test("UNDO on a found bill takes it off the card, and invoice files without a bill are listed", async () => {
  fs.mkdirSync(path.join(downloads, "Bills"));
  fs.writeFileSync(path.join(downloads, "Bills", "faktura.pdf"), "x");
  const radar = createBillRadar({ file: path.join(dir, "bills.json"), billsDir: path.join(downloads, "Bills"), now: () => clock.t,
    scan: async () => [{ payee: "Telia", amount: 399, due: "2026-12-20" }] });
  const r = engine([radar.routine]);
  r.setMode("bills", "auto");
  await r.tick();
  assert.equal(radar.view().bills.length, 1);
  await r.act(r.view().receipts[0].id, "undo");
  assert.equal(radar.view().bills.length, 0);
  assert.deepEqual(radar.view().files, ["faktura.pdf"]);
  radar.add({ payee: "Power Co", amount: 900, due: "2026-12-24", file: "faktura.pdf" }, "manual");
  assert.deepEqual(radar.view().files, [], "linked to a bill now");
});
