// Turns any solid into a 3D jigsaw puzzle.
//
// 1. The model is resized, and a hollow shell (a car body) is filled so its pieces are chunky.
// 2. It is sliced into flat layers. Each layer is cut into jigsaw pieces with knobs that lock sideways.
// 3. Pegs on top of each layer fit sockets in the layer above, and seams are staggered between layers.
//
// Every cut is either level or straight up and down, so every piece goes in by moving straight down, or straight
// up if it hangs with nothing under it, like a hand. That is what makes the puzzle certain to go together.
// The order is worked out from which piece lies above which.
import { toMesh } from './kernel.js';
import { bodies, bestPose } from './splitter.js';

export const PUZZLE = { size: 140, pieces: 16, gap: 0.15, fill: true, seed: 1, bed: [180, 180, 180] };
const LEAST = 13;                          // narrowest useful piece, mm
const PEGS = [32, 4, 3, 6];                // round, square, triangle, hexagon

const randomFrom = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const areaOf = (cs) => (cs.isEmpty() ? 0 : cs.area());
const touching = (a, b, by = 0.5) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + by && b.min[i] <= a.max[i] + by);

// Vertical rays through a mesh on a grid. Returns, per ray, a list of [bottom, top] stretches of solid.
function rays({ positions: p, tris }, x0, y0, step, nx, ny) {
  const hits = Array.from({ length: nx * ny }, () => null);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const o = tris[i + k] * 3; return [(p[o] - x0) / step - 0.50031, (p[o + 1] - y0) / step - 0.50073, p[o + 2]]; });
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(cross) < 1e-12) continue;
    const u1 = Math.min(nx - 1, Math.floor(Math.max(a[0], b[0], c[0]))), v0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))), v1 = Math.min(ny - 1, Math.floor(Math.max(a[1], b[1], c[1])));
    for (let u = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); u <= u1; u++) for (let v = v0; v <= v1; v++) {
      const wb = ((u - a[0]) * (c[1] - a[1]) - (v - a[1]) * (c[0] - a[0])) / cross, wc = ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / cross;
      if (wb >= 0 && wc >= 0 && wb + wc <= 1) (hits[v * nx + u] ??= []).push([a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2]), cross > 0 ? -1 : 1]);
    }
  }
  return hits.map((list) => {
    if (!list) return null; list.sort((a, b) => a[0] - b[0]); const out = []; let depth = 0;
    for (let k = 0; k < list.length - 1; k++) { depth += list[k][1]; if (depth > 0 && list[k + 1][0] > list[k][0]) { if (out.length && out.at(-1)[1] >= list[k][0] - 1e-6) out.at(-1)[1] = list[k + 1][0]; else out.push([list[k][0], list[k + 1][0]]); } }
    return out.length ? out : null;
  });
}

/* ---------- filling hollow models ---------- */

const withoutVoids = ({ Manifold }, solid) => { const all = solid.decompose(), outer = all.filter((c) => c.volume() > 0); return outer.length === all.length ? solid : outer.length === 1 ? outer[0] : Manifold.union(outer); };

// Fills every place that is closed in above and on all four sides, such as the inside of a car body.
export function fillHollow(wasm, solid) {
  const { Manifold, CrossSection } = wasm, plain = withoutVoids(wasm, solid), { min, max } = plain.boundingBox(), size = max.map((v, i) => v - min[i]);
  const h = Math.max(0.3, Math.cbrt(size[0] * size[1] * size[2] / 3e6)), nx = Math.ceil(size[0] / h) + 2, ny = Math.ceil(size[1] / h) + 2, nz = Math.ceil(size[2] / h), x0 = min[0] - h, y0 = min[1] - h, z0 = min[2], row = nx, slab = nx * ny;
  const g = new Uint8Array(slab * nz);     // 0 air, 1 solid, 2 to be filled
  rays(toMesh(plain), x0, y0, h, nx, ny).forEach((list, r) => { for (const [lo, hi] of list ?? []) for (let z = Math.max(0, Math.ceil((lo - z0) / h - 0.5)); z < nz && z0 + (z + 0.5) * h < hi; z++) g[z * slab + r] = 1; });
  const seen = new Uint8Array(g.length), sweep = (start, step, n, bit) => { let on = 0; for (let k = 0, i = start; k < n; k++, i += step) { if (g[i]) on = 1; else if (on) seen[i] |= bit; } };
  for (let r = 0; r < slab; r++) sweep((nz - 1) * slab + r, -slab, nz, 1);
  for (let z = 0; z < nz; z++) { for (let y = 0; y < ny; y++) { const s = z * slab + y * row; sweep(s, 1, nx, 2); sweep(s + nx - 1, -1, nx, 4); } for (let x = 0; x < nx; x++) { const s = z * slab + x; sweep(s, row, ny, 8); sweep(s + (ny - 1) * row, -row, ny, 16); } }
  let filled = 0, had = 0; for (let i = 0; i < g.length; i++) { if (g[i]) had++; else if (seen[i] === 31) { g[i] = 2; filled++; } }
  if (filled < had * 0.08) return { solid: plain, filled: plain.volume() / solid.volume() > 1.08 };
  // Reach into the wall so the filling grips it, but never as far as its outside.
  const use = new Uint8Array(g.length), near = []; for (const a of [-slab, 0, slab]) for (const b of [-row, 0, row]) for (const c of [-1, 0, 1]) if (a || b || c) near.push(a + b + c);
  for (let i = 0; i < g.length; i++) {
    if (g[i] === 2) use[i] = 1; else if (g[i] === 1) { let grip = false, open = false; for (const d of near) { const v = g[i + d] ?? (i + d < 0 ? 1 : 0); if (v === 2) grip = true; else if (v === 0) open = true; } if (grip && !open) use[i] = 1; }
  }
  const slabs = [];
  for (let z = 0; z < nz;) {
    const here = use.subarray(z * slab, (z + 1) * slab); let end = z + 1; while (end < nz && here.every((v, i) => v === use[end * slab + i])) end++;
    const boxes = [], open = new Map();    // runs along x that repeat in the next row grow into one box
    for (let y = 0; y <= ny; y++) {
      const runs = new Set(); if (y < ny) for (let x = 0; x < nx; x++) if (here[y * row + x]) { const s = x; while (x < nx && here[y * row + x]) x++; runs.add(`${s},${x}`); }
      for (const [k, from] of open) if (!runs.has(k)) { const [a, b] = k.split(',').map(Number); boxes.push(CrossSection.square([(b - a) * h, (y - from) * h]).translate(x0 + a * h, y0 + from * h)); open.delete(k); }
      for (const k of runs) if (!open.has(k)) open.set(k, y);
    }
    if (boxes.length) slabs.push(CrossSection.union(boxes).extrude((end - z) * h + 0.01).translate(0, 0, z0 + z * h));
    z = end;
  }
  // The filling may stand a hair higher than the model at an open top or bottom.
  const block = Manifold.union(slabs).trimByPlane([0, 0, 1], min[2]).trimByPlane([0, 0, -1], -max[2]);
  return { solid: withoutVoids(wasm, plain.add(block)), filled: true };
}

/* ---------- one layer ---------- */

// Where a layer has material, looking down: share(x, y) is how much of its height is solid there.
function footprint(solid, height) {
  const { min, max } = solid.boundingBox(), w = max[0] - min[0], d = max[1] - min[1], step = Math.max(0.6, Math.sqrt(w * d) / 70), nx = Math.ceil(w / step), ny = Math.ceil(d / step);
  const share = Float32Array.from(rays(toMesh(solid), min[0], min[1], step, nx, ny), (l) => (l ? l.reduce((s, [a, b]) => s + b - a, 0) / height : 0)), spots = [];
  share.forEach((s, i) => { if (s > 0.02) spots.push([min[0] + (i % nx + 0.5) * step, min[1] + (Math.floor(i / nx) + 0.5) * step, s]); });
  return { spots, at: (x, y) => { const u = Math.floor((x - min[0]) / step), v = Math.floor((y - min[1]) / step); return u < 0 || v < 0 || u >= nx || v >= ny ? 0 : share[v * nx + u]; }, box: [min[0] - 5, min[1] - 5, max[0] + 5, max[1] + 5], area: spots.length * step * step };
}
const nearest = (sites, x, y) => { let k = 0, best = Infinity; sites.forEach(([a, b], i) => { const d = (a - x) ** 2 + (b - y) ** 2; if (d < best) { best = d; k = i; } }); return k; };

// Spreads n centres evenly over the material. Of several tries, keeps the one whose seams best miss those below.
function spread(foot, n, random, below) {
  let best = null;
  for (let t = 0; t < (n > 1 ? 9 : 1); t++) {
    let sites = Array.from({ length: n }, () => { const s = foot.spots[Math.floor(random() * foot.spots.length)]; return [s[0], s[1]]; });
    for (let round = 0; round < 9; round++) {
      const sum = sites.map(() => [0, 0, 0]); for (const [x, y, w] of foot.spots) { const s = sum[nearest(sites, x, y)]; s[0] += x * w; s[1] += y * w; s[2] += w; }
      sites = sites.map((s, i) => (sum[i][2] ? [sum[i][0] / sum[i][2], sum[i][1] / sum[i][2]] : s));
    }
    const load = sites.map(() => 0), under = sites.map(() => new Map());
    for (const [x, y, w] of foot.spots) { const i = nearest(sites, x, y), b = below(x, y); load[i] += w; if (b !== null) under[i].set(b, (under[i].get(b) ?? 0) + w); }
    const mean = load.reduce((a, b) => a + b, 0) / n, even = Math.min(...load) / mean, over = under.reduce((s, m, i) => s + (m.size && load[i] ? 1 - Math.max(...m.values()) / load[i] : 0), 0) / n, score = Math.min(0.6, even) + over;
    if (!best || score > best.score) best = { score, sites };
  }
  return best.sites;
}

const clip = (poly, a, b, c) => poly.flatMap((p, i) => { // keep a·x + b·y <= c
  const q = poly[(i + 1) % poly.length], u = a * p[0] + b * p[1] - c, v = a * q[0] + b * q[1] - c, out = u <= 0 ? [p] : [];
  if ((u < 0 && v > 0) || (u > 0 && v < 0)) { const t = u / (u - v); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); } return out;
});
const toLine = ([x, y], [[ax, ay], [bx, by]]) => { const l = (bx - ax) ** 2 + (by - ay) ** 2 || 1, t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)); return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)); };

// Jigsaw outlines round the centres. Returns one flat shape per centre, and which ones a knob joins.
function jigsaw({ CrossSection }, foot, sites, random, gap) {
  const [x0, y0, x1, y1] = foot.box, seams = [], polys = sites.map(([px, py], i) => sites.reduce((poly, [qx, qy], j) => (i === j ? poly : clip(poly, qx - px, qy - py, (qx * qx + qy * qy - px * px - py * py) / 2)), [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]));
  for (let i = 0; i < sites.length; i++) for (let j = i + 1; j < sites.length; j++) {
    const nx = sites[j][0] - sites[i][0], ny = sites[j][1] - sites[i][1], l = Math.hypot(nx, ny), c = (sites[j][0] ** 2 + sites[j][1] ** 2 - sites[i][0] ** 2 - sites[i][1] ** 2) / 2;
    const on = polys[i].filter(([x, y]) => Math.abs(nx * x + ny * y - c) / l < 1e-6); if (on.length > 1) seams.push({ i, j, line: [on[0], on.at(-1)], n: [nx / l, ny / l] });
  }
  const shapes = polys.map((p) => CrossSection.ofPolygons([p], 'NonZero')), knobs = [], joined = [];
  for (const seam of seams) {
    const [[ax, ay], [bx, by]] = seam.line, len = Math.hypot(bx - ax, by - ay), made = []; if (len < 6) continue;
    const places = Array.from({ length: 33 }, (_, k) => 0.08 + 0.84 * k / 32), want = len > 60 ? 2 : 1;
    for (const r of [5, 4, 3.2, 2.5, 2]) {
      if (r > len * 0.2 || r - r * 0.56 < 2 * gap + 0.25 || made.length >= want) continue;
      const list = places.flatMap((t) => [1, -1].map((side) => {
        const e = [ax + (bx - ax) * t, ay + (by - ay) * t], c = [e[0] + seam.n[0] * side * r * 1.15, e[1] + seam.n[1] * side * r * 1.15], back = [e[0] - seam.n[0] * side * r, e[1] - seam.n[1] * side * r];
        let room = Math.min(foot.at(...c), foot.at(...back), foot.at(...e)); for (let a = 0; a < 12; a++) room = Math.min(room, foot.at(c[0] + (r + 1.3) * Math.cos(a * Math.PI / 6), c[1] + (r + 1.3) * Math.sin(a * Math.PI / 6)));
        const clear = seams.every((s) => s === seam || toLine(c, s.line) > r + 1.5) && knobs.every((k) => Math.hypot(k.c[0] - c[0], k.c[1] - c[1]) > k.r + r + 1.6);
        return { e, c, r, side, score: clear && room > 0.5 ? Math.min(room, 0.9) + random() * 0.25 : -1 };
      })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
      for (const x of list) if (made.length < want && made.every((m) => Math.hypot(m.e[0] - x.e[0], m.e[1] - x.e[1]) > len * 0.35)) { made.push(x); knobs.push(x); }
    }
    for (const { e, c, r, side } of made) {
      const turn = Math.atan2(seam.n[1] * side, seam.n[0] * side) * 180 / Math.PI, knob = CrossSection.circle(r, 40).translate(...c).add(CrossSection.square([r * 1.35, r * 1.12]).translate(-r * 0.2, -r * 0.56).rotate(turn).translate(...e));
      const [to, from] = side > 0 ? [seam.i, seam.j] : [seam.j, seam.i]; shapes[to] = shapes[to].add(knob); shapes[from] = shapes[from].subtract(knob);
    }
    if (made.length) joined.push([seam.i, seam.j]);
  }
  return { shapes, joined };
}

/* ---------- the whole puzzle ---------- */

export function makePuzzle(wasm, source, options = {}, progress = () => {}) {
  const o = { ...PUZZLE, ...options };
  if (!(o.size >= 40 && o.size <= 1000)) throw new Error('The finished size must be between 40 and 1000 mm.');
  if (!(o.pieces >= 2 && o.pieces <= 120)) throw new Error('Choose between 2 and 120 pieces.');
  if (!(o.gap >= 0 && o.gap <= 0.6)) throw new Error('The gap must be between 0 and 0.6 mm.');
  const b = source.boundingBox(), scale = o.size / Math.max(...b.max.map((v, i) => v - b.min[i]));
  let solid = source.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]).scale(scale), filled = false;
  if (o.fill) { progress('Filling the inside…'); ({ solid, filled } = wasm.scope(() => fillHollow(wasm, solid))); }
  // A rare shape can wrap round itself so that no order works. Another cut usually solves it.
  for (let t = 0; t < 4; t++) { const r = wasm.scope(() => cutPuzzle(wasm, solid, { ...o, seed: o.seed * 101 + t }, progress)); if (r) return { ...r, scale, notes: { ...r.notes, filled }, options: o }; }
  throw new Error('No way was found to put this shape together piece by piece. Try fewer pieces, or turn the model another way up.');
}

function cutPuzzle(wasm, solid, { pieces: want, gap, seed, bed }, progress) {
  const { Manifold, CrossSection } = wasm, random = randomFrom(seed), H = solid.boundingBox().max[2], volume = solid.volume(), share = volume / want, side = Math.cbrt(share);
  const nl = Math.max(1, Math.min(Math.round(H / Math.max(side, LEAST * 0.75)), Math.floor(H / 8))), deep = H / nl, levels = Array.from({ length: nl + 1 }, (_, i) => i * deep);
  const prism = (cs, k) => cs.extrude(deep + 2).translate(0, 0, levels[k] - 1);
  let parts = [], bits = [], links = [], old = () => null;            // parts: { solid, layer }, bits: too small to stand alone

  for (let k = 0; k < nl; k++) {
    progress(`Cutting layer ${k + 1} of ${nl}…`);
    let slab = solid; if (k) slab = slab.trimByPlane([0, 0, 1], levels[k]); if (k < nl - 1) slab = slab.trimByPlane([0, 0, -1], -levels[k + 1]);
    const maps = [];
    for (const body of bodies(wasm, slab)) {
      const v = body.volume(); if (v < share * 0.3) { bits.push({ solid: body, layer: k }); continue; }
      const foot = footprint(body, deep), n = Math.max(1, Math.min(Math.round(v / share), Math.floor(foot.area / LEAST ** 2))); if (!foot.spots.length) { bits.push({ solid: body, layer: k }); continue; }
      const sites = spread(foot, n, random, old), { shapes, joined } = jigsaw(wasm, foot, sites, random, gap); maps.push({ foot, sites, base: parts.length });
      // Where a cut leaves crumbs, hand them to the neighbour they touch.
      for (let round = 0; round < 4; round++) {
        let moved = 0;
        shapes.slice().forEach((_, i) => {
          const found = bodies(wasm, body.intersect(prism(shapes[i], k))).sort((a, c) => c.volume() - a.volume());
          for (const crumb of found.slice(1)) {
            const print = crumb.project().offset(0.02, 'Miter'), ring = print.offset(0.25, 'Miter'), big = crumb.volume() > share * 0.35;
            const touch = big ? [] : shapes.map((s, j) => [j === i ? 0 : areaOf(s.intersect(ring)), j]).sort((a, c) => c[0] - a[0]);
            if (big) { shapes[i] = shapes[i].subtract(print); shapes.push(print); moved++; } else if (touch[0]?.[0] > 0.05) { shapes[i] = shapes[i].subtract(print); shapes[touch[0][1]] = shapes[touch[0][1]].add(print); moved++; }
          }
        });
        if (!moved) break;
      }
      const ids = shapes.map((s) => {
        const found = bodies(wasm, body.intersect(prism(s.offset(-gap, 'Round', 2, 24), k))).sort((a, c) => c.volume() - a.volume()); let id = -1;
        found.forEach((x, i) => { const vol = x.volume(); if (i === 0 && vol >= share * 0.12) { id = parts.length; parts.push({ solid: x, layer: k }); } else if (vol >= share * 0.3) parts.push({ solid: x, layer: k }); else if (vol > 0.5) bits.push({ solid: x, layer: k }); }); return id;
      });
      for (const [i, j] of joined) if (ids[i] >= 0 && ids[j] >= 0) links.push([ids[i], ids[j]]);
    }
    old = (x, y) => { for (const m of maps) if (m.foot.at(x, y) > 0.3) return m.base + nearest(m.sites, x, y); return null; };
  }

  // Small bits join whichever piece they touch most, above or below.
  const face = (s, z) => s.slice(z), prints = new Map(), print = (p) => { if (prints.get(p)?.solid !== p.solid) prints.set(p, { solid: p.solid, cs: p.solid.project() }); return prints.get(p).cs; };
  // A bit hanging from the piece above would trap that piece if its own layer leans out over the bit.
  const trapped = (bit) => [...parts, ...bits].some((q) => q !== bit && q.layer === bit.layer && touching(q.solid.boundingBox(), bit.solid.boundingBox()) && areaOf(print(q).intersect(print(bit))) > 0.3);
  for (let go = true; go;) {
    go = false;
    for (const bit of [...bits]) {
      let best = null;
      for (const p of [...parts, ...bits]) {
        if (p === bit || Math.abs(p.layer - bit.layer) > 3) continue; const pb = p.solid.boundingBox(), bb = bit.solid.boundingBox(); if (!touching(pb, bb, 0.01)) continue;
        for (const [z, up] of [[bb.max[2], 1], [bb.min[2], -1]]) {
          if (!levels.some((l) => Math.abs(l - z) < 1e-4) || z < 1e-3 || z > H - 1e-3) continue;
          const shared = face(bit.solid, z - up * 1e-3).intersect(face(p.solid, z + up * 1e-3)), a = areaOf(shared); if (a > 0.3 && !(up > 0 && bit.solid.volume() > share * 0.05 && (bit.trapped ??= trapped(bit))) && (!best || (a > best.a && !(best.whole && bits.includes(p))) || (!best.whole && parts.includes(p)))) best = { p, z, shared, a, whole: parts.includes(p) };
        }
      }
      if (!best) continue;
      const bond = best.shared.extrude(0.2).translate(0, 0, best.z - 0.1).intersect(solid); best.p.solid = Manifold.union([best.p.solid, bit.solid, bond]); bits = bits.filter((x) => x !== bit); go = true;
    }
  }
  // Leftovers beside a seam are joined back across it, to the piece they were cut from.
  for (const bit of [...bits]) {
    if (bit.solid.volume() > share * 0.12) continue; const near = 2 * gap + 0.15, reach = print(bit).offset(near, 'Round', 2, 16), bb = bit.solid.boundingBox();
    const options = parts.filter((p) => Math.abs(p.layer - bit.layer) < 2 && touching(p.solid.boundingBox(), bb, near)).map((p) => { const link = reach.intersect(print(p).offset(near, 'Round', 2, 16)).extrude(bb.max[2] - bb.min[2]).translate(0, 0, bb.min[2]).intersect(solid); return { p, link, v: link.volume() }; }).filter((x) => x.v > 0.2).sort((a, c) => c.v - a.v);
    for (const best of options) {
      const others = parts.filter((p) => p !== best.p && touching(p.solid.boundingBox(), bb, near * 2)).map((p) => p.solid.trimByPlane([0, 0, 1], bb.min[2]).trimByPlane([0, 0, -1], -bb.max[2]).project().offset(gap, 'Round', 2, 16).extrude(H + 2).translate(0, 0, -1).intersect(solid)), joined = Manifold.union([best.p.solid, bit.solid, others.length ? best.link.subtract(Manifold.union(others)) : best.link]);
      if (bodies(wasm, joined).length === 1) { best.p.solid = joined; bits = bits.filter((x) => x !== bit); break; }
    }
  }
  let lost = 0; for (const x of bits) if (x.solid.volume() > Math.max(60, share * 0.012)) parts.push(x); else lost += x.solid.volume();
  if (parts.length > 200) throw new Error('This model breaks into too many small parts. Try fewer pieces.');

  // Pegs up into the layer above. Four shapes, turned at random, so only the right piece drops on.
  progress('Adding pegs…'); let pegs = 0;
  for (const top of parts.filter((p) => p.layer > 0)) {
    const z = levels[top.layer], roof = face(top.solid, z + 1e-3); if (roof.isEmpty()) continue;
    const under = parts.filter((p) => p !== top && p.layer < top.layer && touching(p.solid.boundingBox(), top.solid.boundingBox(), 0.01)).map((p) => ({ p, area: face(p.solid, z - 1e-3).intersect(roof) })).filter((x) => areaOf(x.area) > 12).sort((a, c) => areaOf(c.area) - areaOf(a.area));
    let made = 0;
    for (const { p, area } of under) {
      if (made >= 2) break;
      let spot = null;
      // Usually the peg stands on the lower piece. If the upper one is too thin for a socket, the peg hangs from it instead.
      for (const r of [4.5, 3.6, 2.8, 2.1, 1.7]) {
        const middle = area.offset(-(r + (r < 2 ? 0.9 : 1.1)), 'Round', 2, 16); if (middle.isEmpty()) continue;
        const high = Math.min(5, deep * 0.4, r * 1.6);
        // Try the roomiest places first.
        const at = [...middle.decompose()].sort((a, c) => areaOf(c) - areaOf(a)).slice(0, 4).map((m) => { let q = m; for (const s of [4, 2, 1, 0.5]) { const t = q.offset(-s, 'Round', 2, 16); if (!t.isEmpty()) q = t; } const l = q.decompose().sort((a, c) => areaOf(c) - areaOf(a))[0].toPolygons()[0]; const c = [0, 1].map((i) => l.reduce((t, v) => t + v[i], 0) / l.length); return Math.min(...l.map((v) => Math.hypot(v[0] - c[0], v[1] - c[1]))) < 60 && areaOf(CrossSection.circle(0.05, 8).translate(...c).subtract(middle)) < 1e-6 ? c : l[0]; });
        const inside = (s, c, rad, from, to) => Manifold.cylinder(to - from, rad, rad, 24).translate(c[0], c[1], from).subtract(s).volume() < 1e-3, wall = r + gap + 0.7;
        spot = [1, -1].flatMap((up) => at.map((c) => ({ c, r, high, up }))).find(({ c, up }) => (up > 0 ? inside(top.solid, c, wall, z + 0.01, z + high + 1.4) && inside(p.solid, c, r, z - 1, z - 0.01) : inside(p.solid, c, wall, z - high - 1.4, z - 0.01) && inside(top.solid, c, r, z + 0.01, z + 0.8))); if (spot) break;
      }
      if (!spot) continue;
      const { c, r, high, up } = spot, sides = r < 2.5 ? 32 : PEGS[Math.floor(random() * PEGS.length)], shape = CrossSection.circle(r, sides).rotate(random() * 360), tip = 0.6;
      const peg = Manifold.union([shape.extrude(high - tip + 0.4), shape.extrude(tip, 0, 0, [0.78, 0.78]).translate(0, 0, high - tip + 0.4)]).translate(0, 0, -0.4), hole = shape.offset(gap, 'Miter').extrude(high + 0.5 + 1).translate(0, 0, -1), put = (s) => (up > 0 ? s : s.rotate(180, 0, 0)).translate(c[0], c[1], z);
      if (up > 0) { p.solid = p.solid.add(put(peg)); top.solid = top.solid.subtract(put(hole)); } else { top.solid = top.solid.add(put(peg)); p.solid = p.solid.subtract(put(hole)); } links.push([p, top]); made++; pegs++;
    }
  }

  // Which piece lies over which, column by column. Anything underneath has to go in first.
  progress('Checking that it goes together…');
  const n = parts.length, meshes = parts.map((p) => toMesh(p.solid)), boxes = parts.map((p) => p.solid.boundingBox()), all = solid.boundingBox(), step = Math.max(0.5, Math.max(all.max[0] - all.min[0], all.max[1] - all.min[1]) / 220);
  const nx = Math.ceil((all.max[0] - all.min[0]) / step), ny = Math.ceil((all.max[1] - all.min[1]) / step), stacks = Array.from({ length: nx * ny }, () => []), before = parts.map(() => new Set());
  meshes.forEach((m, i) => rays(m, all.min[0], all.min[1], step, nx, ny).forEach((l, r) => { for (const [lo, hi] of l ?? []) stacks[r].push([(lo + hi) / 2, i]); }));
  for (const s of stacks) { s.sort((a, c) => a[0] - c[0]); for (let i = 1; i < s.length; i++) if (s[i][1] !== s[i - 1][1]) before[s[i][1]].add(s[i - 1][1]); }
  // Pieces with nothing under them, and no knob to hold them, are pushed on from below once what is above them is in.
  const hung = new Set(parts.map((_, i) => i).filter((i) => boxes[i].min[2] > 0.5)), knobbed = links.filter(([a]) => typeof a === 'number');
  for (let go = true; go;) { go = false; for (const i of [...hung]) if ([...before[i]].some((j) => !hung.has(j)) || knobbed.some(([a, c]) => (a === i && !hung.has(c)) || (c === i && !hung.has(a)))) { hung.delete(i); go = true; } }
  const wait = parts.map((_, i) => (hung.has(i) ? parts.map((__, j) => j).filter((j) => before[j].has(i)) : [...before[i]].filter((j) => !hung.has(j))));
  const order = [], done = new Set(), mid = (i) => [0, 1, 2].map((a) => (boxes[i].min[a] + boxes[i].max[a]) / 2);
  while (order.length < n) {
    const ready = parts.map((_, i) => i).filter((i) => !done.has(i) && wait[i].every((j) => done.has(j))); if (!ready.length) return null;
    // Lowest first, then whatever is next to the last piece, so it grows in one place.
    const last = order.length ? mid(order.at(-1)) : [-1e3, -1e3, 0], cost = (i) => parts[i].layer * 1e5 + Math.hypot(mid(i)[0] - last[0], mid(i)[1] - last[1]);
    const below = ready.filter((i) => hung.has(i)), next = (below.length ? below : ready).reduce((a, i) => (cost(i) < cost(a) ? i : a)); order.push(next); done.add(next);
  }
  let clash = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (touching(boxes[i], boxes[j], 0)) clash = Math.max(clash, wasm.scope(() => parts[i].solid.intersect(parts[j].solid).volume()));
  if (clash > 0.5) return null;

  // Pieces that nothing holds sideways just rest in place.
  const held = new Set(links.flatMap(([a, c]) => (typeof a === 'number' ? [a, c] : [parts.indexOf(a), parts.indexOf(c)])));
  // Numbers are shuffled so they give nothing away.
  const ids = parts.map((_, i) => i + 1); for (let i = n - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const pieces = parts.map((p, i) => { const pose = bestPose(meshes[i], bed); return { id: ids[i], mesh: meshes[i], bounds: { min: [...boxes[i].min], max: [...boxes[i].max] }, layer: p.layer, volume: p.solid.volume(), pose, fits: pose.size.every((v, a) => v <= bed[a] + 1e-3) }; });
  return { pieces: pieces.sort((a, c) => a.id - c.id), order: order.map((i) => ids[i]), below: [...hung].map((i) => ids[i]), layers: nl, size: all.max.map((v, i) => v - all.min[i]), volume, notes: { pegs, knobs: links.length - pegs, loose: n - held.size, lost, clash }, pins: [], screws: [] };
}
