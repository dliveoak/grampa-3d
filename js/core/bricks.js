// Rebuilds a model out of standard studded bricks.
//
// 1. The model is measured on a grid of brick-sized cells (8 x 8 x 9.6 mm at the finished size).
// 2. Each layer is tiled with bricks, preferring big ones that straddle the joints in the layer below.
// 3. Bricks only hold together through their studs, so the set is checked as a network. Loose groups are
//    re-tiled where they touch the rest, and if that fails a tying brick is added above or below the joint.
import { boundsOfPoints } from './measure.js';
import { packPlates } from './splitter.js';

export const PITCH = 8, TALL = 9.6;
const SIZES = [[2, 6], [2, 4], [2, 3], [2, 2], [1, 6], [1, 4], [1, 3], [1, 2], [1, 1]];
const SHAPES = SIZES.flatMap(([a, b]) => (a === b ? [[a, b]] : [[b, a], [a, b]]));
export const sizeName = (w, d) => `${Math.min(w, d)}x${Math.max(w, d)}`;

function randomFrom(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------- measuring the model ---------- */

// objects: [{ positions (world, xyz), tris, colorAt(x, y, z) }]
function measure(objects, studs) {
  const { min, max } = boundsOfPoints(objects.map((o) => o.positions)), size = [0, 1, 2].map((i) => max[i] - min[i]);
  const scale = Math.max(...size) / (studs * PITCH), cx = PITCH * scale, cz = TALL * scale;              // model mm per finished mm
  const cells = (len, c) => Math.max(1, Math.ceil(len / c - 0.2));
  const nx = cells(size[0], cx), ny = cells(size[1], cx), nz = cells(size[2], cz), S = 4;
  const x0 = (min[0] + max[0]) / 2 - nx * cx / 2, y0 = (min[1] + max[1]) / 2 - ny * cx / 2, z0 = min[2], RX = nx * S, RY = ny * S, step = cx / S;
  const best = new Float32Array(nx * ny * nz), owner = new Int32Array(nx * ny * nz).fill(-1);
  objects.forEach(({ positions: p, tris }, oi) => {
    // Vertical rays on a fine grid; each crossing notes whether the ray enters or leaves.
    const hits = Array.from({ length: RX * RY }, () => null); let vol = 0, area = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => { const o = tris[i + k] * 3; return [(p[o] - x0) / step - 0.5003, (p[o + 1] - y0) / step - 0.5007, p[o + 2]]; });
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const ux = (b[0] - a[0]) * step, uy = (b[1] - a[1]) * step, uz = b[2] - a[2], vx = (c[0] - a[0]) * step, vy = (c[1] - a[1]) * step, vz = c[2] - a[2];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; vol += cross * step * step / 2 * ((a[2] + b[2] + c[2]) / 3 - z0);
      if (Math.abs(cross) < 1e-12) continue;
      const u1 = Math.min(RX - 1, Math.floor(Math.max(a[0], b[0], c[0]))), v0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))), v1 = Math.min(RY - 1, Math.floor(Math.max(a[1], b[1], c[1])));
      for (let u = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); u <= u1; u++) for (let v = v0; v <= v1; v++) {
        const wb = ((u - a[0]) * (c[1] - a[1]) - (v - a[1]) * (c[0] - a[0])) / cross, wc = ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / cross;
        if (wb < 0 || wc < 0 || wb + wc > 1) continue;
        (hits[v * RX + u] ??= []).push([a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2]), cross > 0 ? -1 : 1]);
      }
    }
    const cover = new Float32Array(nx * ny * nz);
    hits.forEach((list, r) => {
      if (!list) return; list.sort((a, b) => a[0] - b[0]);
      const x = Math.floor((r % RX) / S), y = Math.floor(Math.floor(r / RX) / S); let depth = 0;
      for (let k = 0; k < list.length - 1; k++) {
        depth += list[k][1]; if (depth <= 0) continue;
        const lo = (list[k][0] - z0) / cz, hi = (list[k + 1][0] - z0) / cz;
        for (let z = Math.max(0, Math.floor(lo)); z < Math.min(nz, hi); z++) cover[(z * ny + y) * nx + x] += (Math.min(hi, z + 1) - Math.max(lo, z)) / (S * S);
      }
    });
    // Thin-walled models never fill a cell, so they are judged more generously.
    const wall = area ? 2 * Math.abs(vol) / area : 1, need = Math.min(0.42, Math.max(0.08, 0.45 * wall / cx)), thin = wall < cx * 0.6;
    const mine = new Uint8Array(cover.length); for (let i = 0; i < cover.length; i++) mine[i] = cover[i] >= need ? 1 : 0;
    // Sails, wings and antennae: keep a partly filled cell if it is the fullest one across a thin feature,
    // with next to nothing on either side of it.
    const solid = mine.slice(), row = [1, nx, nx * ny], len = [nx, ny, nz];
    for (let i = 0; i < cover.length; i++) {
      if (solid[i] || cover[i] < 0.14) continue; const at = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))];
      const over = (a, s, share) => { const p = at[a] + s; if (p < 0 || p >= len[a]) return true; const j = i + s * row[a]; return !solid[j] && cover[j] <= cover[i] * share + 1e-6; };
      // The drop must be sharp. A sheet lying across two cells counts too, as long as it ends right after.
      if ([0, 1, 2].some((a) => [-1, 1].every((s) => over(a, s, 0.55) || (over(a, s, 1) && over(a, 2 * s, 0.55))))) mine[i] = 1;
    }
    if (thin) fillShell(mine, nx, ny, nz);
    for (let i = 0; i < cover.length; i++) if (mine[i] && (owner[i] < 0 || cover[i] > best[i])) { owner[i] = oi; best[i] = cover[i]; }
  });
  const colors = [], index = new Map(), fill = new Uint8Array(owner.length);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = (z * ny + y) * nx + x; if (owner[i] < 0) continue;
    const c = objects[owner[i]].colorAt(x0 + (x + 0.5) * cx, y0 + (y + 0.5) * cx, z0 + (z + 0.5) * cz);
    if (!index.has(c)) { index.set(c, colors.length + 1); colors.push(c); }
    fill[i] = index.get(c);
  }
  // A single layer has no studs to hold it together, so a flat sheet is built two bricks thick.
  if (nz === 1) { const two = new Uint8Array(fill.length * 2); two.set(fill); two.set(fill, fill.length); return { fill: two, nx, ny, nz: 2, colors, scale }; }
  return { fill, nx, ny, nz, colors, scale };
}

// A hollow shell (a car body) becomes solid where it is closed in above and on all four sides.
function fillShell(f, nx, ny, nz) {
  const src = f.slice(), at = (x, y, z) => src[(z * ny + y) * nx + x];
  const sees = (x, y, z, dx, dy, dz) => { for (x += dx, y += dy, z += dz; x >= 0 && y >= 0 && x < nx && y < ny && z < nz; x += dx, y += dy, z += dz) if (at(x, y, z)) return true; return false; };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++)
    if (!at(x, y, z) && sees(x, y, z, 0, 0, 1) && sees(x, y, z, 1, 0, 0) && sees(x, y, z, -1, 0, 0) && sees(x, y, z, 0, 1, 0) && sees(x, y, z, 0, -1, 0)) f[(z * ny + y) * nx + x] = 1;
}

/* ---------- the builder ---------- */

// Lays the set, starting over with a different shuffle in the rare case that some part will not hold.
export function brickify(objects, options = {}) {
  let best = null;
  for (let seed = 1961; seed < 1969; seed++) { const set = lay(objects, options, seed); if (!best || set.groups < best.groups) best = set; if (best.groups === 1) break; }
  return best;
}
function lay(objects, { studs = 24, hollow = true }, seed) {
  if (!(studs >= 6 && studs <= 60)) throw new Error('The set must be between 6 and 60 studs long.');
  const grid = measure(objects, studs), { fill, nx, ny, nz } = grid, id = (x, y, z) => (z * ny + y) * nx + x, rand = randomFrom(seed);
  const inGrid = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz;
  const SIDE = [[1, 0], [-1, 0], [0, 1], [0, -1]], cellsOf = (i) => [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))];
  if (!fill.some(Boolean)) throw new Error('The model is too thin to build at this size. Use more studs.');

  joinIslands();
  if (hollow) {
    // Two bricks of wall is plenty; deeper cells are left out.
    const src = fill.slice(); const deep = (x, y, z) => { for (let c = -2; c <= 2; c++) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (!inGrid(x + a, y + b, z + c) || !src[id(x + a, y + b, z + c)]) return false; return true; };
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (src[id(x, y, z)] && deep(x, y, z)) fill[id(x, y, z)] = 0;
  }

  // Bits that ended up floating: drop crumbs, run a bridge of bricks to anything bigger.
  function joinIslands() {
    for (let guard = 0; guard < 200; guard++) {
      const seen = new Int32Array(fill.length).fill(-1), groups = [];
      for (let s = 0; s < fill.length; s++) if (fill[s] && seen[s] < 0) {
        const g = [s]; seen[s] = groups.length;
        for (let k = 0; k < g.length; k++) { const [x, y, z] = cellsOf(g[k]); for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { if (!inGrid(x + a, y + b, z + c)) continue; const j = id(x + a, y + b, z + c); if (fill[j] && seen[j] < 0) { seen[j] = groups.length; g.push(j); } } }
        groups.push(g);
      }
      if (groups.length < 2) return;
      groups.sort((a, b) => b.length - a.length); const total = groups.reduce((n, g) => n + g.length, 0), small = groups[groups.length - 1];
      if (small.length <= Math.max(2, total * 0.004)) { for (const i of small) fill[i] = 0; continue; }
      const mine = new Set(small), from = new Map(small.map((i) => [i, -1])), queue = [...small]; let end = -1;
      for (let k = 0; k < queue.length && end < 0; k++) { const [x, y, z] = cellsOf(queue[k]); for (const [a, b, c] of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) { if (!inGrid(x + a, y + b, z + c)) continue; const j = id(x + a, y + b, z + c); if (from.has(j)) continue; from.set(j, queue[k]); if (fill[j] && !mine.has(j)) { end = j; break; } queue.push(j); } }
      if (end < 0) return;
      for (let j = from.get(end); j >= 0 && !mine.has(j); j = from.get(j)) fill[j] = fill[small[0]];
    }
  }

  const bricks = new Map(), owner = new Int32Array(fill.length).fill(-1); let serial = 0, group = new Map();
  const cellsIn = (b) => { const out = []; for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) out.push(id(x, y, b.z)); return out; };
  const put = (b) => { const k = serial++; bricks.set(k, b); for (const i of cellsIn(b)) owner[i] = k; return k; };
  const take = (k) => { for (const i of cellsIn(bricks.get(k))) owner[i] = -1; bricks.delete(k); };
  const layer = nx * ny;

  function tile(z, cells) {
    const open = new Set(cells.filter((i) => owner[i] < 0 && fill[i]));
    const held = (i) => (z > 0 && fill[i - layer] ? 1 : 0);
    // Awkward cells first: those with nothing underneath, then the ones with fewest free neighbours.
    const order = [...open].map((i) => { const [x, y] = cellsOf(i); return [i, held(i) * 4 + SIDE.filter(([a, b]) => inGrid(x + a, y + b, z) && open.has(id(x + a, y + b, z))).length + rand() * 0.9]; }).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
    for (const i of order) {
      if (!open.has(i)) continue;
      const [x, y] = cellsOf(i); let best = null;
      for (const [w, d] of SHAPES) for (let oy = 0; oy < d; oy++) for (let ox = 0; ox < w; ox++) {
        const bx = x - ox, by = y - oy; if (bx < 0 || by < 0 || bx + w > nx || by + d > ny) continue;
        let ok = true, up = 0; const under = new Set(), groups = new Set();
        for (let b = 0; b < d && ok; b++) for (let a = 0; a < w; a++) {
          const j = id(bx + a, by + b, z); if (!open.has(j) || fill[j] !== fill[i]) { ok = false; break; }
          if (z > 0 && owner[j - layer] >= 0) { under.add(owner[j - layer]); up++; groups.add(group.get(owner[j - layer])); }
          if (z < nz - 1 && owner[j + layer] >= 0) groups.add(group.get(owner[j + layer]));
        }
        if (!ok) continue; groups.delete(undefined);
        const score = w * d + Math.min(under.size, 4) * 2.5 + (z > 0 && !up ? -6 : 0) + (up && up < w * d ? 3 : 0) + Math.max(0, groups.size - 1) * 9 + (w > d === (z % 2 === 0) ? 0.8 : 0) + rand();
        if (!best || score > best.score) best = { score, x: bx, y: by, w, d };
      }
      const b = { x: best.x, y: best.y, z, w: best.w, d: best.d, color: fill[i] - 1 }; put(b); for (const j of cellsIn(b)) open.delete(j);
    }
  }
  for (let z = 0; z < nz; z++) tile(z, Array.from({ length: layer }, (_, k) => z * layer + k));

  // Which bricks hang together through studs? Returns the number of separate groups.
  function network(limit = nz) {
    const root = new Map([...bricks.keys()].map((k) => [k, k])), top = (k) => { while (root.get(k) !== k) { root.set(k, root.get(root.get(k))); k = root.get(k); } return k; };
    for (let i = 0; i < layer * (Math.min(limit, nz) - 1); i++) if (owner[i] >= 0 && owner[i + layer] >= 0) root.set(top(owner[i]), top(owner[i + layer]));
    const map = new Map([...bricks.keys()].map((k) => [k, top(k)])); return { map, count: new Set(map.values()).size };
  }
  let now = network(), tries = 0, tied = 0, stuck = 0; group = now.map;
  for (let guard = 0; guard < 1500 && now.count > 1; guard++) {
    const sizes = new Map(); for (const g of group.values()) sizes.set(g, (sizes.get(g) ?? 0) + 1);
    const least = [...sizes].sort((a, b) => a[1] - b[1])[0][0], joints = [];
    for (const [k, b] of bricks) if (group.get(k) === least) for (const i of cellsIn(b)) { const [x, y, z] = cellsOf(i); for (const [a, c] of SIDE) if (inGrid(x + a, y + c, z)) { const j = id(x + a, y + c, z); if (owner[j] >= 0 && group.get(owner[j]) !== least) joints.push([i, j]); } }
    if (!joints.length) break;
    const same = joints.filter(([i, j]) => fill[i] === fill[j]);
    if (same.length && tries < 14) {
      // Lift the bricks around one joint and lay them again.
      const [i, j] = same[Math.floor(rand() * same.length)], z = Math.floor(i / layer), lift = new Set([owner[i], owner[j]]);
      for (const k of [...lift]) for (const c of cellsIn(bricks.get(k))) { const [x, y] = cellsOf(c); for (const [a, b] of SIDE) if (inGrid(x + a, y + b, z)) { const n = owner[id(x + a, y + b, z)]; if (n >= 0 && rand() < 0.5) lift.add(n); } }
      const old = [...lift].map((k) => bricks.get(k)), cells = old.flatMap(cellsIn), mark = serial; for (const k of lift) take(k); tile(z, cells);
      const next = network();
      if (next.count > now.count) { for (const k of [...bricks.keys()]) if (k >= mark) take(k); old.forEach(put); now = network(); } else { if (next.count < now.count) tries = -1; now = next; }
      tries++; group = now.map; continue;
    }
    // Tie the two sides with a brick across the joint, in the layer below or above. Hidden spots first. A tie
    // means lifting what was there, which can loosen something else, so each one is tried and kept only if it helps.
    tries = 0; let done = false, fallback = null;
    const spots = joints.flatMap(([i, j]) => [-layer, layer].map((s) => [i + s, j + s, i])).filter(([a, b]) => a >= 0 && a < fill.length && b >= 0 && b < fill.length).map((s) => [s, (fill[s[0]] ? 0 : 1) + (fill[s[1]] ? 0 : 1) + rand() * 0.9]).sort((a, b) => a[1] - b[1]);
    const tie = ([a, b, i]) => {
      const color = fill[a] || fill[b] || fill[i], z = Math.floor(a / layer), lift = new Set([owner[a], owner[b]].filter((k) => k >= 0)), old = [...lift].map((k) => bricks.get(k)), cells = old.flatMap(cellsIn), was = [fill[a], fill[b]], mark = serial;
      for (const k of lift) take(k); fill[a] = fill[b] = color; const [ax, ay] = cellsOf(a), [bx, by] = cellsOf(b);
      put({ x: Math.min(ax, bx), y: Math.min(ay, by), z, w: ax === bx ? 1 : 2, d: ay === by ? 1 : 2, color: color - 1 }); tile(z, cells);
      return { net: network(), undo() { for (const k of [...bricks.keys()]) if (k >= mark) take(k); [fill[a], fill[b]] = was; old.forEach(put); } };
    };
    for (const [spot] of spots.slice(0, 30)) {
      const t = tie(spot); if (t.net.count < now.count) { now = t.net; done = true; break; }
      t.undo(); if (!fallback || t.net.count < fallback.count) fallback = { spot, count: t.net.count };
    }
    if (!done) { if (!fallback || ++stuck > 12) break; tie(fallback.spot); now = network(); }
    tied++; group = now.map;
  }

  /* ---- build order: note parts that hang free until a later layer catches them ---- */
  const list = [...bricks.values()].sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x); list.forEach((b, i) => { b.n = i; });
  const own = new Int32Array(fill.length).fill(-1); for (const b of list) for (const i of cellsIn(b)) own[i] = b.n;
  const root = list.map((_, i) => i), top = (k) => { while (root[k] !== k) k = root[k] = root[root[k]]; return k; }, grounded = list.map((b) => b.z === 0), waiting = new Map();
  for (let z = 0; z < nz; z++) {
    if (z) for (let i = z * layer; i < (z + 1) * layer; i++) if (own[i] >= 0 && own[i - layer] >= 0) { const a = top(own[i]), b = top(own[i - layer]); if (a !== b) { root[a] = b; grounded[b] = grounded[a] || grounded[b]; } }
    for (const b of list) if (b.z <= z && b.joins === undefined && grounded[top(b.n)]) b.joins = z;
  }
  for (const b of list) { b.joins ??= nz - 1; if (b.joins > b.z) waiting.set(b.z, (waiting.get(b.z) ?? 0) + 1); }
  const parts = new Map();
  for (const b of list) { const k = `${sizeName(b.w, b.d)}|${b.color}`; parts.set(k, (parts.get(k) ?? 0) + 1); }
  return {
    bricks: list, nx, ny, nz, colors: grid.colors, groups: now.count, tied, scale: grid.scale, size: [nx * PITCH, ny * PITCH, nz * TALL],
    parts: [...parts].map(([k, count]) => { const [size, color] = k.split('|'); return { size, color: +color, count }; }).sort((a, b) => a.color - b.color || b.size.split('x').reduce((x, y) => x * y) - a.size.split('x').reduce((x, y) => x * y)),
  };
}

/* ---------- print plates ---------- */

const footprint = (size) => { const [d, w] = size.split('x').map(Number); return [w * PITCH - 0.2, d * PITCH - 0.2, TALL + 1.8]; };

// Lays every brick flat, studs up, on as few printer beds as it can. With byColor, no plate mixes colours.
// Returns [{ color (index, or null when mixed), items: [{ n, size, x, y }] }]; x, y are the brick's centre on the bed.
export function layoutPlates(set, bed, { byColor = true, margin = 3, gap = 3 } = {}) {
  const need = footprint([...set.parts].sort((a, b) => footprint(b.size)[0] - footprint(a.size)[0])[0].size)[0] + 2 * margin;
  if (Math.min(bed[0], bed[1]) < Math.max(need, 16 + 2 * margin) || bed[2] < TALL + 2) throw new Error('The printer bed is too small for these bricks.');
  const plates = [], groups = byColor ? set.colors.map((_, c) => set.bricks.filter((b) => b.color === c)) : [set.bricks];
  groups.forEach((list, c) => {
    if (!list.length) return;
    const items = list.map((b) => { const size = sizeName(b.w, b.d); return { key: b.n, name: size, size: footprint(size) }; }), packed = packPlates(items, bed, margin, gap), base = plates.length;
    for (let i = 0; i < packed.count; i++) plates.push({ color: byColor ? c : null, items: [] });
    for (const it of items) { const at = packed.at.get(it.key); plates[base + at.plate].items.push({ n: it.key, size: it.name, x: at.x + it.size[0] / 2, y: at.y + it.size[1] / 2 }); }
  });
  return plates;
}

/* ---------- printable parts ---------- */

// Eight levels of tightness, loosest first: mm added to the stud and tube diameters. Level 3 is the standard size.
// The fit test marks each level with that many dots, so these numbers and the dots must stay in step.
export const FIT_LEVELS = [-0.1, -0.05, 0, 0.05, 0.1, 0.15, 0.2, 0.25];
export const THIN = 3.2;                     // a third of a brick: the height of a plate

// fit: added to every gripping surface, in mm. Positive grips tighter. dots: marks pressed into the front.
export function brickPart({ Manifold, CrossSection }, size, fit = 0, { tall = TALL, dots = 0 } = {}) {
  const [d, w] = size.split('x').map(Number), gap = 0.1, wall = 1.5, roof = tall < TALL ? 1.3 : 1.5, W = w * PITCH - 2 * gap, D = d * PITCH - 2 * gap, stud = 2.4 + fit / 2;
  const centres = (n, off) => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * PITCH + off);
  let b = Manifold.cube([W, D, tall], true).translate(0, 0, tall / 2).subtract(Manifold.cube([W - 2 * wall, D - 2 * wall, tall], true).translate(0, 0, tall / 2 - roof));
  if (dots) {
    // Seven or eight dots only fit on a short brick if they are a little smaller and closer.
    const step = Math.min(2.3, (W - 2.5) / Math.max(1, dots - 1)), r = 0.8 * step / 2.3;
    b = b.subtract(Manifold.union(Array.from({ length: dots }, (_, i) => Manifold.cylinder(1.6, r, r, 20).rotate(90, 0, 0).translate((i - (dots - 1) / 2) * step, -D / 2 + 0.6, tall / 2))));
  }
  const add = [];
  for (const x of centres(w, 0)) for (const y of centres(d, 0)) add.push(Manifold.cylinder(1.8 + 0.01, stud, stud - 0.1, 28).translate(x, y, tall - 0.01));
  const inner = tall - roof + 0.01;
  if (d > 1 && w > 1) for (const x of centres(w - 1, 0)) for (const y of centres(d - 1, 0)) add.push(CrossSection.circle(3.255 + fit / 2, 28).subtract(CrossSection.circle(2.4, 28)).extrude(inner).translate(x, y, 0));
  else for (const x of centres(Math.max(w, d) - 1, 0)) add.push(Manifold.cylinder(inner, 1.55 + fit / 2, 1.55 + fit / 2, 24).translate(w > 1 ? x : 0, w > 1 ? 0 : x, 0));
  return b.add(Manifold.union(add));
}

// A sampler to print once and try by hand: each row is one tightness, in several sizes and two thicknesses.
export const TEST_ROW = [['2x4', TALL, 0, 0], ['2x2', TALL, 27, 0], ['1x2', TALL, 46, -5.4], ['1x2', THIN, 46, 5.4], ['2x2', THIN, 65, 0], ['2x4', THIN, 92, 0]];
// from, to: which levels to print, in dots.
export function fitTest(wasm, { from = 1, to = FIT_LEVELS.length } = {}) {
  if (![from, to].every((n) => Number.isInteger(n) && n >= 1 && n <= FIT_LEVELS.length) || from > to) throw new Error(`Choose whole numbers of dots from 1 to ${FIT_LEVELS.length}, loosest first.`);
  const row = 21.6, parts = FIT_LEVELS.slice(from - 1, to).flatMap((fit, i) => TEST_ROW.map(([size, tall, x, y]) => brickPart(wasm, size, fit, { tall, dots: from + i }).translate(x - 46, y + (i - (to - from) / 2) * row, 0)));
  return wasm.Manifold.compose(parts);
}

// The finished set as one solid, studs and all, for printing in a single go.
export function brickSolid({ Manifold, CrossSection }, { bricks, nx, ny, nz }) {
  const full = new Set(), key = (x, y, z) => (z * ny + y) * nx + x, solids = [];
  for (const b of bricks) for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) full.add(key(x, y, b.z));
  for (let z = 0; z < nz; z++) {
    const here = bricks.filter((b) => b.z === z); if (!here.length) continue;
    solids.push(CrossSection.union(here.map((b) => CrossSection.square([b.w * PITCH + 0.02, b.d * PITCH + 0.02]).translate((b.x - nx / 2) * PITCH - 0.01, (b.y - ny / 2) * PITCH - 0.01))).extrude(TALL + (z < nz - 1 ? 0.02 : 0)).translate(0, 0, z * TALL));
    const studs = []; for (const b of here) for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) if (!full.has(key(x, y, z + 1)) || z === nz - 1) studs.push(CrossSection.circle(2.4, 24).translate((x + 0.5 - nx / 2) * PITCH, (y + 0.5 - ny / 2) * PITCH));
    if (studs.length) solids.push(CrossSection.compose(studs).extrude(1.9).translate(0, 0, (z + 1) * TALL - 0.1));
  }
  return Manifold.union(solids);
}
