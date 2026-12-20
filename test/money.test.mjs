// Money (money.js): bank statements read on the PC → subscriptions, leaks, yearly charges. Synthetic statements only.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseStatement, mergeStatements, merchantOf, analyse, cashByMonth, createMoney } = require("../money.js");
const { classify } = require("../downloads-sorter.js");

const HEAD = "﻿Dato;Beskrivelse;Rentedato;Inn;Ut;Til konto;Fra konto;";
const line = (date, text, amount) => {
  const [y, m, d] = date.split("-");
  const money = Math.abs(amount).toFixed(2).replace(".", ",");
  return `"${d}.${m}.${y}";"${text}";"${d}.${m}.${y}";${amount > 0 ? `"${money}"` : ""};${amount < 0 ? `"-${money}"` : ""};;"1234";`;
};
const csv = rows => [HEAD, ...rows.map(r => line(...r))].join("\r\n");
const monthly = (text, amount, day, months) => months.map(m => [`2026-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`, text, -amount]);
const TODAY = "2026-12-03";
const R = list => list.map(([date, text, amount]) => ({ date, text, amount }));

test("parses the bank's CSV: BOM, quoted fields, decimal comma, in and out", () => {
  const rows = parseStatement(csv([["2026-12-02", "SpotifySE", -189], ["2026-11-30", "Lønn", 30000.5]]));
  assert.deepEqual(rows, [{ date: "2026-12-02", text: "SpotifySE", amount: -189 }, { date: "2026-11-30", text: "Lønn", amount: 30000.5 }]);
});

test("bad rows are dropped, and a file without the bank's header gives nothing", () => {
  const text = [HEAD, `"31.02.2026";"X";;;"-5,00";;;`, `"01.12.2026";"";;;"-5,00";;;`, `"01.12.2026";"Y";;;"abc";;;`, `"01.12.2026";"Ok";;;"-1 234,50";;;`].join("\n");
  assert.deepEqual(parseStatement(text), [{ date: "2026-12-01", text: "Ok", amount: -1234.5 }]);
  assert.deepEqual(parseStatement("a;b;c\n1;2;3"), []);
});

test("text from the statement loses invisible characters and is cut short", () => {
  const [row] = parseStatement(csv([["2026-12-01", "Evil‮exe" + "x".repeat(200), -1]]));
  assert.ok(!row.text.includes("‮") && row.text.length <= 80);
});

test("overlapping statements don't count a charge twice, but two equal charges in one statement stay two", () => {
  const a = parseStatement(csv([["2026-12-01", "Kiosk", -20], ["2026-12-01", "Kiosk", -20], ["2026-11-01", "Spotify", -189]]));
  const b = parseStatement(csv([["2026-12-01", "Kiosk", -20], ["2026-11-01", "Spotify", -189]]));
  const merged = mergeStatements([a, b]);
  assert.equal(merged.filter(r => r.text === "Kiosk").length, 2);
  assert.equal(merged.filter(r => r.text === "Spotify").length, 1);
});

test("merchant names are normalised across the bank's spellings", () => {
  for (const t of ["SPOTIFY*P49EE04D61", "Spotify P3CE57FCD6", "SpotifySE"]) assert.equal(merchantOf(t), "spotify");
  assert.equal(merchantOf("CBA*PC Tuner Ltd"), "pctuner");
  assert.equal(merchantOf("Some Shop AS 12345"), "some shop");
});

test("finds the monthly subscriptions, splits Apple by price and totals them", () => {
  const rows = [...monthly("SpotifySE", 189, 1, [9, 10, 11, 12]), ...monthly("APPLE.COM/BILL", 59, 1, [9, 10, 11, 12]),
    ...monthly("APPLE.COM/BILL", 44, 2, [9, 10, 11, 12]), ["2026-11-14", "APPLE.COM/BILL", -49], ["2026-10-20", "APPLE.COM/BILL", -129]];
  const v = analyse(R(rows), {}, TODAY);
  const names = v.subs.map(s => s.name).sort();
  assert.deepEqual(names, ["Password manager", "Photo app", "Spotify"]);
  assert.equal(v.total, 189 + 59 + 44);
  assert.equal(v.subs.find(s => s.name === "Photo app").tag, "APPLE");
  assert.ok(v.leaks.some(l => l.name === "App Store buys" && l.perMonth === Math.round((49 + 129) / 3)));
});

test("a subscription that stopped is listed as cancelled this year, with what it saves", () => {
  const rows = monthly("APPLE.COM/BILL", 249, 5, [1, 2, 3, 4, 5, 6, 7]);
  const v = analyse(R(rows), {}, TODAY);
  assert.equal(v.subs.length, 0);
  assert.deepEqual(v.cancelled.map(c => [c.amount, c.until]), [[249, "2026-07-05"]]);
  assert.equal(v.saving, 249);
});

test("a price jump over 10 % is marked", () => {
  const rows = [...monthly("SpotifySE", 189, 1, [9, 10, 11]), ["2026-12-01", "SpotifySE", -219]];
  assert.equal(analyse(R(rows), {}, TODAY).subs[0].jump, 16);
});

test("a cancelled subscription that charges again is a leak, and one-offs and bills stay out of subscriptions", () => {
  const rows = [["2026-11-20", "Fanclub* Membership", -210], ["2026-02-10", "GameHub Store", -999],
    ...monthly("GameHub Store", 150, 2, [9, 10, 11, 12]), ...monthly("Power Co AS", 1200, 30, [8, 9, 10, 11])];
  const v = analyse(R(rows), {}, TODAY);
  assert.deepEqual(v.subs.map(s => [s.name, s.amount]), [["GameHub", 150]]);
  assert.ok(v.leaks.some(l => l.name === "Fanclub" && l.warn));
  assert.ok(v.strip.some(d => d.day === 30 && d.names.includes("Power")));
});

test("yearly charges show when they come next, with the cancel warning", () => {
  const v = analyse(R([["2026-08-03", "CBA*PC Tuner Ltd", -449]]), {}, "2027-07-10");
  assert.deepEqual(v.yearly.map(y => [y.name, y.next, y.daysLeft, !!y.cancel]), [["PC Tuner", "2027-08-03", 24, true]]);
});

test("your labels win over the seeds: 'not a subscription' takes a series off the card", () => {
  const rows = monthly("Gym Club AS", 399, 4, [8, 9, 10, 11]);
  assert.equal(analyse(R(rows), {}, TODAY).subs[0].labeled, false);
  assert.equal(analyse(R(rows), { "gym club": { kind: "ignore" } }, TODAY).subs.length, 0);
  assert.equal(analyse(R(rows), { "gym club": { kind: "sub", name: "Gym" } }, TODAY).subs[0].name, "Gym");
});

test("cash withdrawals are totalled per month, apart from everything else", () => {
  const rows = [["2026-11-02", "Loomis ATM Oslo 01:05 1 123", -500], ["2026-11-20", "KONTANT I BUTIKK UTTAK 2 TRANS(ER) TYPE 1", -300], ["2026-11-21", "KONTANT I BUTIKK INNSKUDD 1 TRANS(ER)", 200]];
  assert.deepEqual(cashByMonth(R(rows)), [{ month: "2026-11", total: 800 }]);
  assert.ok(!analyse(R(rows), {}, TODAY).subs.length);
});

test("the sorter sends the bank's statements to Downloads\\Bank", () => {
  const old = Date.parse("2026-12-01");
  assert.equal(classify("OversiktKonti-01.12.2025-03.12.2026.csv", old, Date.parse(TODAY)), "bank");
  assert.equal(classify("OversiktKonti-30.09.2026-09.10.2026 (1).csv", old, Date.parse(TODAY)), "bank");
  assert.equal(classify("other.csv", old, Date.parse(TODAY)), null);
});

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-money-test-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test("reads every statement in the Bank folder, skips files that aren't statements, and saves labels", () => {
  const bank = path.join(dir, "Bank");
  fs.mkdirSync(bank);
  fs.writeFileSync(path.join(bank, "OversiktKonti-a.csv"), csv(monthly("SpotifySE", 189, 1, [9, 10, 11, 12])));
  fs.writeFileSync(path.join(bank, "OversiktKonti-b.csv"), csv(monthly("SpotifySE", 189, 1, [11, 12])));
  fs.writeFileSync(path.join(bank, "OversiktKonti-c.csv"), "not a statement");
  const money = createMoney({ bankDir: bank, labelsFile: path.join(dir, "labels.json"), now: () => Date.parse(TODAY) });
  const v = money.view();
  assert.equal(v.subs.length, 1);
  assert.equal(v.files, 2);
  assert.equal(money.label({ key: "spotify", kind: "ignore" }).ok, true);
  assert.equal(money.view().subs.length, 0);
  assert.equal(money.label({ key: "<script>", kind: "sub" }).ok, false);
  assert.equal(money.label({ key: "spotify", kind: "nonsense" }).ok, false);
  assert.equal(money.label({ key: "spotify", kind: "auto" }).ok, true);
  assert.equal(money.view().subs.length, 1);
});

test("the phone's glance is off by default, and when on it carries only the total, the count and the next yearly", () => {
  const bank = path.join(dir, "Bank2"), phoneFile = path.join(dir, "money-phone.json");
  fs.mkdirSync(bank);
  fs.writeFileSync(path.join(bank, "OversiktKonti-a.csv"), csv(monthly("SpotifySE", 189, 1, [9, 10, 11, 12])));
  const make = () => createMoney({ bankDir: bank, labelsFile: path.join(dir, "labels2.json"), phoneFile, now: () => Date.parse(TODAY) });
  const money = make();
  assert.equal(money.glance(), null);
  assert.equal(money.setPhone("yes").ok, false);
  money.setPhone(true);
  assert.deepEqual(money.glance(), { total: 189, count: 1 });
  assert.equal(make().phone(), true); // the switch survives a restart
  money.setPhone(false);
  assert.equal(make().glance(), null);
});

test("import moves statements lying in Downloads into Bank, never anything else", () => {
  const bank = path.join(dir, "Bank");
  fs.writeFileSync(path.join(dir, "OversiktKonti-x.csv"), csv(monthly("SpotifySE", 189, 1, [11, 12])));
  fs.writeFileSync(path.join(dir, "OversiktKonti-fake.csv"), "MZ not a csv");
  fs.writeFileSync(path.join(dir, "notes.csv"), HEAD);
  const money = createMoney({ bankDir: bank, downloads: dir, labelsFile: path.join(dir, "labels.json"), now: () => Date.parse(TODAY) });
  assert.equal(money.importStatements().moved, 1);
  assert.deepEqual(fs.readdirSync(bank), ["OversiktKonti-x.csv"]);
  assert.ok(fs.existsSync(path.join(dir, "notes.csv")) && fs.existsSync(path.join(dir, "OversiktKonti-fake.csv")));
});
