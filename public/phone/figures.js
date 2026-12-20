// The phone's exercise figures (drafts/phone-workout-draft.html): a mannequin that moves smoothly between the mail's
// two poses for each move (side view, exercise-poses.js), and for some moves a hand-made front view (exercises.js).
// SVG built with the DOM only (the page's content policy allows no inline styles or scripts).
import { SIDE } from "/phone/exercise-poses.js";
import { FRONT } from "/phone/exercises.js";

const NS = "http://www.w3.org/2000/svg";
const C = { near: "#cfd2d8", far: "#80858d", edge: "#0b0c0e", joint: "#9aa0a8", prop: "#3d4047", propLine: "#5a5e67", head: "#39f27a", towel: "#ffb52e", wall: "#202227", wallEdge: "#2c2e34" };
const HOLD_MS = 550, MOVE_MS = 950, CYCLE_MS = 2 * (HOLD_MS + MOVE_MS); // a short hold at each end, then ease across

const hasFront = key => Object.hasOwn(FRONT, key);
const hasFigure = key => Object.hasOwn(SIDE.moves, key);

const ease = t => (t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function phase(ms) { // 0 = first pose, 1 = second
  const t = ms % CYCLE_MS;
  if (t < HOLD_MS) return 0;
  if (t < HOLD_MS + MOVE_MS) return ease((t - HOLD_MS) / MOVE_MS);
  if (t < 2 * HOLD_MS + MOVE_MS) return 1;
  return 1 - ease((t - 2 * HOLD_MS - MOVE_MS) / MOVE_MS);
}
function lerpPose(a, b, t) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const va = a[k] ?? b[k], vb = b[k] ?? a[k];
    if (!va) { out[k] = null; continue; }
    out[k] = typeof va[0] === "number" ? mix(va, vb, t) : va.map((p, i) => mix(p, vb[i] || p, t));
  }
  return out;
}

function svgEl(tag, attrs) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
// A limb with volume: a dark edge under a lighter fill, round ends
function bone(g, a, b, w, color) {
  for (const [width, stroke] of [[w + 2, C.edge], [w, color]]) g.append(svgEl("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke, "stroke-width": width, "stroke-linecap": "round" }));
}
function chain(g, pts, widths, color) {
  for (let i = 0; i < pts.length - 1; i++) bone(g, pts[i], pts[i + 1], widths[i] ?? widths.at(-1), color);
  for (const p of pts.slice(1, -1)) g.append(svgEl("circle", { cx: p[0], cy: p[1], r: 1.3, fill: C.joint }));
}
function head(g, p) {
  g.append(svgEl("circle", { cx: p[0], cy: p[1], r: 7.2, fill: C.edge }));
  g.append(svgEl("circle", { cx: p[0], cy: p[1], r: 6.2, fill: C.head }));
  g.append(svgEl("circle", { cx: p[0] - 2, cy: p[1] - 2, r: 2, fill: "#fff", opacity: .35 })); // a little shine, so it reads as round
}
function scene(g, props, cx) {
  g.append(svgEl("ellipse", { cx, cy: SIDE.floor + 1, rx: 26, ry: 2.6, fill: "#000", opacity: .45 }));
  g.append(svgEl("line", { x1: 4, y1: SIDE.floor, x2: SIDE.w - 4, y2: SIDE.floor, stroke: C.propLine, "stroke-width": 1.5 }));
  for (const [a, b] of props) bone(g, a, b, 3.4, C.prop);
}

function drawSide(g, key, t) {
  const { props, poses } = SIDE.moves[key];
  const p = lerpPose(poses[0], poses[1] || poses[0], t);
  scene(g, props, p.hip[0]);
  chain(g, [p.hip, ...p.fl], [7, 6], C.far); // far leg and arm first, darker
  chain(g, [p.neck, ...p.fa], [5, 4.5], C.far);
  const spine = [p.neck, ...(p.spine ? [p.spine] : []), p.hip];
  for (let i = 0; i < spine.length - 1; i++) bone(g, spine[i], spine[i + 1], 10, C.near); // the torso: thick
  chain(g, [p.hip, ...p.nl], [7.5, 6], C.near);
  chain(g, [p.neck, ...p.na], [5.5, 4.5], C.near);
  if (p.held) bone(g, p.held[0], p.held[1], 3, C.towel);
  head(g, mix(p.head, p.neck, .12));
}
function drawFront(g, key, t) {
  const { props, poses, wall } = FRONT[key];
  const p = lerpPose(poses[0], poses[1], t);
  if (wall) g.append(svgEl("rect", { x: 28, y: 0, width: 64, height: SIDE.floor, rx: 2, fill: C.wall, stroke: C.wallEdge }));
  scene(g, props, (p.pl[0] + p.pr[0]) / 2);
  g.append(svgEl("polygon", { points: [p.sl, p.sr, p.pr, p.pl].map(q => q.join(",")).join(" "), fill: C.near, stroke: C.edge, "stroke-width": 2, "stroke-linejoin": "round" }));
  chain(g, [p.pl, p.kl, p.fl], [7, 6], C.near);
  chain(g, [p.pr, p.kr, p.fr], [7, 6], C.near);
  bone(g, p.neck, [p.neck[0], p.neck[1] - 4], 4, C.near);
  head(g, p.head);
  chain(g, [p.sl, p.el, p.hl], [5, 4.5], C.near); // arms after the head: raised hands stay in front of it
  chain(g, [p.sr, p.er, p.hr], [5, 4.5], C.near);
}

// Every figure on screen moves in one animation loop, which stops while there are none (or the app is in the background)
const figures = new Set();
let running = false;
function paint(svg, now) {
  const g = svgEl("g", {});
  (svg.dataset.view === "front" ? drawFront : drawSide)(g, svg.dataset.key, phase(now));
  svg.replaceChildren(g);
}
function loop(now) {
  for (const svg of figures) { if (!svg.isConnected) figures.delete(svg); else paint(svg, now); }
  running = figures.size > 0;
  if (running) requestAnimationFrame(loop);
}

// One move's figure. view "front" falls back to the side view when the move has none.
export function figure(key, cls, view = "side") {
  const svg = svgEl("svg", { viewBox: `0 0 ${SIDE.w} ${SIDE.h}`, role: "img" });
  if (cls) svg.setAttribute("class", cls);
  svg.dataset.key = key;
  svg.dataset.view = view === "front" && hasFront(key) ? "front" : "side";
  if (!hasFigure(key)) return svg; // unknown move: an empty box rather than a crash
  paint(svg, performance.now());
  figures.add(svg);
  if (!running) { running = true; requestAnimationFrame(loop); }
  return svg;
}

// A big figure with a SIDE / FRONT switch (only for moves with a front view) and the front view's cue under it
export function viewer(key) {
  const box = document.createElement("div");
  let svg = figure(key, "ph-fig");
  box.append(svg);
  if (!hasFront(key)) return box;
  const seg = document.createElement("div"), note = document.createElement("p");
  seg.className = "ph-views";
  note.className = "ph-viewnote";
  for (const view of ["side", "front"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = view.toUpperCase();
    b.className = view === "side" ? "on" : "";
    b.onclick = () => {
      seg.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
      const next = figure(key, "ph-fig", view);
      svg.replaceWith(next);
      svg = next;
      note.textContent = view === "front" ? FRONT[key].note : "";
    };
    seg.append(b);
  }
  box.prepend(seg);
  box.append(note);
  return box;
}
