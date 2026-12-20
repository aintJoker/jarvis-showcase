// Draws the dial (the same design as the live tray/taskbar icon in host/tray.ps1, frozen three-quarters
// through a focus session) and writes build/icon.png plus build/icon.ico (the same 256px PNG inside an ICO wrapper).
// Pure Node, no dependencies. Run: node build/make-icon.js
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const S = 256;
const px = Buffer.alloc(S * S * 4);

function blend(x, y, [r, g, b], a) {
  if (a <= 0) return;
  const i = (y * S + x) * 4;
  const da = px[i + 3] / 255, oa = a + da * (1 - a);
  for (const [k, c] of [[0, r], [1, g], [2, b]]) px[i + k] = Math.round((c * a + px[i + k] * da * (1 - a)) / oa);
  px[i + 3] = Math.round(oa * 255);
}
// Anti-aliased shape fill: dist(x, y) returns signed distance (negative = inside).
function fill(dist, color, opacity = 1) {
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = dist(x + 0.5, y + 0.5);
    blend(x, y, color, opacity * Math.min(1, Math.max(0, 0.5 - d)));
  }
}
const C = S / 2;
const circle = r => (x, y) => Math.hypot(x - C, y - C) - r;
const ring = (r, w) => (x, y) => Math.abs(Math.hypot(x - C, y - C) - r) - w / 2;
// A round-capped arc of radius r and width w, from 12 o'clock clockwise through `sweep` radians
const arc = (r, w, sweep) => (x, y) => {
  let a = Math.atan2(x - C, C - y);
  if (a < 0) a += 2 * Math.PI;
  if (a <= sweep) return Math.abs(Math.hypot(x - C, y - C) - r) - w / 2;
  const cap = t => Math.hypot(x - (C + r * Math.sin(t)), y - (C - r * Math.cos(t)));
  return Math.min(cap(0), cap(sweep)) - w / 2;
};

// The tray icon's design, a little slimmer at this size: dark face, grey bezel, green progress ring, centre dot
const GREEN = [57, 242, 122], SWEEP = 1.5 * Math.PI, FACE = 118;
fill(circle(FACE), [23, 24, 27]);
fill(ring(92, 20), [58, 61, 68]);
const glow = arc(92, 54, SWEEP);
fill((x, y) => Math.max(glow(x, y), circle(FACE)(x, y)), GREEN, 0.14); // soft LED glow, kept inside the face
fill(arc(92, 30, SWEEP), GREEN);
fill(circle(26), GREEN);

// Encode PNG
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = ~0; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
]);

// Wrap in ICO
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4); // ICO, 1 image
header[6] = 0; header[7] = 0; // 0 means 256
header.writeUInt16LE(1, 10); header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(__dirname, "icon.ico"), Buffer.concat([header, png]));
fs.writeFileSync(path.join(__dirname, "icon.png"), png);
console.log("Wrote build/icon.ico and build/icon.png");
