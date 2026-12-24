// Splits a solid into interlocking pieces that fit a printer.
//
// 1. Binary space partition: any piece too big for the bed is cut by a plane, then each half is
//    looked at again. The history of cuts is a tree; read backwards it is the assembly order.
// 2. Every candidate plane is scored on: pieces needed, how well joints fit there, seam size, balance,
//    and whether it would slice off stray bits.
// 3. Dovetails: the cut is a jigsaw-shaped curtain extruded along the assembly direction, so the two
//    halves always slide together, whatever the shape. A "column map" (thickness and layer count
//    seen along that direction) finds places where the wall is continuous enough to hold a tab.
// 4. Pegs: round in thick material, flat tongues along thin walls, placed wherever the socket keeps
//    enough wall around it. "Loose pins" are the same connectors printed separately.
// 5. Tubes: for hollow shells. Short tubes are built onto the inside of the wall on both sides of the cut,
//    lined up so a loose pin runs through both. The outside of the model is not touched.
// 6. Screws: one piece is extended past the cut to overlap the other, with holes for screws and nuts (bolts.js).
// 7. Symmetry: if the model mirrors left to right, so do the cuts and joints. Arms and other side
//    limbs come off first, as matching pairs, and go back on with pins.
import { toMesh, toSolid } from './kernel.js';
import { boltPlan, boltsHold, cutBolts, reachOf } from './bolts.js';
import { SCREWS } from './screws.js';

const AXES = ['X', 'Y', 'Z'];
export const DEFAULTS = {
  bed: [180, 180, 180], margin: 2, joint: 'auto', clearance: 0.2, jointSize: 0, screw: 'M4', auto: true, symmetry: true, planes: [],
};
const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const MAX_PIECES = 150;

const size = (b) => [0, 1, 2].map((i) => b.max[i] - b.min[i]);
const unit = (a, s = 1) => { const v = [0, 0, 0]; v[a] = s; return v; };
const boxesTouch = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] && b.min[i] < a.max[i]);

// A piece fits if any of its six axis-aligned poses fits.
export const fits = (dims, room) => PERMS.some((p) => dims.every((d, i) => d <= room[p[i]] + 1e-3));
const estimate = (dims, room) => Math.min(...PERMS.map((p) =>
  dims.reduce((n, d, i) => n * Math.max(1, Math.ceil(d / room[p[i]] - 1e-4)), 1)));

// Matrix taking local (n, t, d) coordinates to world. May be a reflection; Manifold handles that.
function frame(n, t, d) {
  const m = new Array(16).fill(0);
  m[n] = 1; m[4 + t] = 1; m[8 + d] = 1; m[15] = 1;
  return m;
}

/* ---------- column map ---------- */

// Looks through the mesh along axis d, on a grid over (n, t). For each cell: how many layers of
// material there are and how thick they are in total. Cells next to a break are marked bad.
export function columnMap(mesh, bounds, n, t, d) {
  const span = Math.max(bounds.max[n] - bounds.min[n], bounds.max[t] - bounds.min[t]);
  const cell = Math.min(3, Math.max(0.75, span / 500));
  const n0 = bounds.min[n] - cell * 0.618, t0 = bounds.min[t] - cell * 0.382;
  const N = Math.ceil((bounds.max[n] - n0) / cell) + 1, T = Math.ceil((bounds.max[t] - t0) / cell) + 1;
  const count = new Uint16Array(N * T), thick = new Float32Array(N * T), low = new Float32Array(N * T).fill(Infinity);
  const { positions: p, tris } = mesh;
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
    const an = (p[a + n] - n0) / cell, at = (p[a + t] - t0) / cell, bn = (p[b + n] - n0) / cell, bt = (p[b + t] - t0) / cell,
      cn = (p[c + n] - n0) / cell, ct = (p[c + t] - t0) / cell;
    const area = (bn - an) * (ct - at) - (bt - at) * (cn - an);
    if (Math.abs(area) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(an, bn, cn))), i1 = Math.min(N - 1, Math.floor(Math.max(an, bn, cn)));
    const j0 = Math.max(0, Math.ceil(Math.min(at, bt, ct))), j1 = Math.min(T - 1, Math.floor(Math.max(at, bt, ct)));
    for (let u = i0; u <= i1; u++) for (let v = j0; v <= j1; v++) {
      const wb = ((u - an) * (ct - at) - (v - at) * (cn - an)) / area;
      const wc = ((bn - an) * (v - at) - (bt - at) * (u - an)) / area;
      if (wb < 0 || wc < 0 || wb + wc > 1) continue;
      const k = u * T + v, z = p[a + d] + wb * (p[b + d] - p[a + d]) + wc * (p[c + d] - p[a + d]);
      count[k]++;
      thick[k] += area > 0 ? z : -z;       // sign fixed up below
      if (z < low[k]) low[k] = z;
    }
  }
  // (n, t, d) is right-handed for cyclic axis orders; otherwise the area sign is reversed.
  const flip = (n + 1) % 3 === t ? 1 : -1;
  const minWall = 0.8, sat = new Uint32Array((N + 1) * (T + 1)), seam = new Float32Array(N), reach = new Float32Array(N);
  for (let u = 0; u < N; u++) {
    let row = 0;
    for (let v = 0; v < T; v++) {
      const k = u * T + v, c = count[k];
      thick[k] *= flip;
      let bad = c === 0 || c % 2 === 1 || thick[k] / (c / 2) < minWall ? 1 : 0;
      if (!bad) {
        if (u + 1 < N && (count[k + T] !== c || Math.abs(low[k + T] - low[k]) > 2.5 * cell)) bad = 1;
        if (v + 1 < T && (count[k + 1] !== c || Math.abs(low[k + 1] - low[k]) > 2.5 * cell)) bad = 1;
      }
      if (c) { seam[u] += Math.max(0, thick[k]) * cell; reach[u] += cell; }
      row += bad;
      sat[(u + 1) * (T + 1) + v + 1] = sat[u * (T + 1) + v + 1] + row;
    }
  }
  const iu = (x) => (x - n0) / cell, iv = (x) => (x - t0) / cell;
  return {
    // Is the wall unbroken over this whole rectangle?
    clear(a0, a1, b0, b1) {
      const u0 = Math.floor(iu(a0)), u1 = Math.ceil(iu(a1)), v0 = Math.floor(iv(b0)), v1 = Math.ceil(iv(b1));
      if (u0 < 0 || v0 < 0 || u1 >= N || v1 >= T) return false;
      const W = T + 1;
      return sat[(u1 + 1) * W + v1 + 1] - sat[u0 * W + v1 + 1] - sat[(u1 + 1) * W + v0] + sat[u0 * W + v0] === 0;
    },
    thicknessAt(a, b) {
      const u = Math.round(iu(a)), v = Math.round(iv(b));
      if (u < 0 || v < 0 || u >= N || v >= T) return 0;
      const k = u * T + v; return count[k] ? thick[k] / (count[k] / 2) : 0;
    },
    // Total material in the column at (a, b).
    total(a, b) { const u = Math.round(iu(a)), v = Math.round(iv(b)); return u < 0 || v < 0 || u >= N || v >= T ? 0 : thick[u * T + v]; },
    seamArea: (a) => seam[Math.min(N - 1, Math.max(0, Math.round(iu(a))))],
    seamReach: (a) => reach[Math.min(N - 1, Math.max(0, Math.round(iu(a))))],
  };
}

/* ---------- dovetails ---------- */

const dovetailShape = (s) => ({ head: s, neck: s * 0.6, depth: s * 0.6, rim: Math.max(1.6, s * 0.16) });

function dovetailLadder(opts) {
  const base = opts.jointSize || Math.min(20, Math.max(9, Math.min(...opts.bed) / 11));
  return [1, 0.8, 0.62, 0.48].map((k) => base * k).filter((s, i) => s >= 5.5 || i === 0);
}

// Finds tab positions along the seam at n = p. s = +1 when the tabs stick out towards +n.
function dovetailSites(map, part, n, t, d, p, s, ladder) {
  const { min, max } = part.bounds;
  const placed = [];
  for (const h of ladder) {
    const { head, depth, rim } = dovetailShape(h);
    const half = head / 2 + rim, a = p - s * rim, b = p + s * (depth + rim);
    const a0 = Math.min(a, b), a1 = Math.max(a, b), step = Math.max(0.75, head / 14);
    const blocked = (c) => {
      const lo = c - half, hi = c + half;
      if (placed.some((q) => Math.abs(q.c - c) < (q.head + head) * 1.05)) return true;
      const box = { min: [0, 0, 0], max: [0, 0, 0] };
      box.min[n] = a0; box.max[n] = a1; box.min[t] = lo; box.max[t] = hi; box.min[d] = min[d]; box.max[d] = max[d];
      return part.keep.some((k) => boxesTouch(k, box));
    };
    // Sample outward from the middle, so symmetric models get symmetric joints.
    const mirror = part.sym?.axis === t ? part.sym.at : null, open = (c) => map.clear(a0, a1, c - half, c + half) && !blocked(c);
    const mid = mirror ?? (min[t] + max[t]) / 2, reach = Math.floor(Math.max(max[t] - mid, mid - min[t]) / step);
    const runs = []; let run = null;
    for (let i = -reach; i <= reach; i++) {
      const c = mid + i * step;
      if (open(c) && (mirror === null || open(2 * mirror - c))) { if (run) run[1] = c; else runs.push(run = [c, c]); }
      else run = null;
    }
    for (const [r0, r1] of runs) {
      const k = Math.min(6, Math.floor((r1 - r0) / (head * 2.4)) + 1);
      for (let i = 0; i < k; i++) {
        const c = k === 1 ? (r0 + r1) / 2 : r0 + (r1 - r0) * (i + 0.5) / k;
        if (placed.length < (mirror === null ? 12 : 20) && !blocked(c)) placed.push({ c, head, wall: map.thicknessAt(p + s * depth / 2, c) });
      }
    }
  }
  return placed;
}

function dovetailPlan(maps, part, n, p, ladder) {
  let best = null;
  for (const d of [2, 1, 0]) {
    if (d === n) continue;
    const t = 3 - n - d, map = maps(n, t, d);
    for (const s of [1, -1]) {
      const sites = dovetailSites(map, part, n, t, d, p, s, ladder);
      if (!sites.length) continue;
      const held = sites.reduce((q, x) => q + x.head, 0) / Math.max(1, map.seamReach(p));
      // One tab locks but can rock; two or more hold square.
      const quality = Math.min(1, held / 0.3) * (sites.length > 1 ? 1 : 0.55);
      const wall = sites.reduce((q, x) => q + x.wall, 0) / sites.length;
      if (!best || quality > best.quality + 0.02) best = { type: 'dovetail', d, t, s, sites, quality, wall };
    }
  }
  return best;
}

function cutDovetail({ Manifold, CrossSection }, part, n, p, plan, clearance) {
  const { d, t, s, sites } = plan, { min, max } = part.bounds, far = 10;
  const tabs = CrossSection.union(sites.map(({ c, head }) => {
    const q = dovetailShape(head), r = head * 0.09;
    const pts = [[p - s, c - q.neck / 2], [p, c - q.neck / 2], [p + s * q.depth, c - head / 2], [p + s * q.depth, c + head / 2], [p, c + q.neck / 2], [p - s, c + q.neck / 2]];
    const poly = CrossSection.ofPolygons([s > 0 ? pts : pts.reverse()], 'NonZero');
    return poly.offset(-r, 'Round', 2, 24).offset(r, 'Round', 2, 24).add(CrossSection.square([2, q.neck]).translate(p - 1 - s, c - q.neck / 2));
  }));
  const span = max[t] - min[t] + 2 * far;
  const half = s > 0
    ? CrossSection.square([p - min[n] + far, span]).translate(min[n] - far, min[t] - far)
    : CrossSection.square([max[n] + far - p, span]).translate(p, min[t] - far);
  const curtain = (shape) => shape.extrude(max[d] - min[d] + 2 * far).translate(0, 0, min[d] - far).transform(frame(n, t, d));
  const owner = part.solid.intersect(curtain(half.add(tabs)));
  const other = part.solid.subtract(curtain(half.add(tabs.offset(clearance, 'Round', 2, 24))));
  const keep = sites.map(({ c, head }) => {
    const q = dovetailShape(head), b = { min: [0, 0, 0], max: [0, 0, 0] };
    b.min[n] = Math.min(p - s * q.rim, p + s * (q.depth + q.rim)); b.max[n] = Math.max(p - s * q.rim, p + s * (q.depth + q.rim));
    b.min[t] = c - head / 2 - q.rim; b.max[t] = c + head / 2 + q.rim; b.min[d] = min[d] - 1; b.max[d] = max[d] + 1;
    return b;
  });
  return { owner, other, keep, slide: d };
}

/* ---------- pegs, tongues and loose pins ---------- */

// Every connector is a straight bar rounded at both ends: `dia` thick, with its centre line running
// `seg` mm along direction `ang`. seg = 0 is a round peg; a long seg is a flat tongue for thin walls.
const pegLength = (dia) => Math.min(15, Math.max(4, dia * 1.5));
const tongueLength = (dia) => (dia < 1.6 ? 6 : 8);    // short in thin walls, so gently curving walls still hold it
const roundLadder = (opts) => (opts.jointSize ? [1, 0.75].map((k) => opts.jointSize * k) : [12, 9, 7]);
const TONGUES = [5, 4, 3.2, 2.5, 2, 1.6, 1.3, 1.1, 0.9, 0.8];   // thinnest is two 0.4 mm print lines
const SMALL_ROUND = [5, 4, 3];

function barOutline({ CrossSection }, { q, dia, seg, ang }, grow, sides) {
  const c = CrossSection.circle(dia / 2 + grow, sides);
  const bar = seg > 0 ? CrossSection.hull([c.translate(-seg / 2, 0), c.translate(seg / 2, 0)]).rotate(ang * 180 / Math.PI) : c;
  return bar.translate(q[0], q[1]);
}

// Longest straight line through q that stays inside the outline and is centred on q.
function longestChord(edges, [x, y], cap) {
  let best = { half: 0, ang: 0 };
  for (let k = 0; k < 36; k++) {
    const ang = Math.PI * k / 36, dx = Math.cos(ang), dy = Math.sin(ang);
    let half = cap;
    for (let i = 0; i < edges.length && half > best.half; i += 4) {
      const ax = edges[i] - x, ay = edges[i + 1] - y, ex = edges[i + 2], ey = edges[i + 3];
      const den = dx * ey - dy * ex; if (Math.abs(den) < 1e-12) continue;
      const s = (ax * dy - ay * dx) / den; if (s < 0 || s > 1) continue;
      half = Math.min(half, Math.abs((ax * ey - ay * ex) / den));
    }
    if (half > best.half) best = { half, ang };
  }
  return best;
}

// Centre points of the outline along horizontal and vertical scan lines. Unlike a grid, this always
// lands inside a sliver, however thin.
function scanCentres(polys, box) {
  const pts = [];
  for (const a of [0, 1]) {
    const b = 1 - a, span = box.max[a] - box.min[a], n = Math.min(90, Math.max(1, Math.floor(span / 1.5)));
    for (let i = 0; i <= n; i++) {
      const at = box.min[a] + span * (i + 0.5) / (n + 1), hits = [];
      for (const poly of polys) for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) {
        const p = poly[j], r = poly[k];
        if ((p[a] > at) !== (r[a] > at)) hits.push(p[b] + (r[b] - p[b]) * (at - p[a]) / (r[a] - p[a]));
      }
      hits.sort((s, t) => s - t);
      for (let h = 0; h + 1 < hits.length; h += 2) { const q = [0, 0]; q[a] = at; q[b] = (hits[h] + hits[h + 1]) / 2; pts.push(q); }
    }
  }
  return pts;
}

const pegPlan = (wasm, ...rest) => wasm.scope(() => layPegs(wasm, ...rest));
function layPegs(wasm, part, n, p, kind, opts) {
  const { Manifold } = wasm, c = opts.clearance;
  // Turn the cut axis onto z to take cross-sections; (u, v) are the other two axes.
  const u = (n + 1) % 3, v = (n + 2) % 3, M = frame(u, v, n);
  const back = frame(...[0, 1, 2].map((r) => [u, v, n].indexOf(r)));
  const local = part.solid.trimByPlane(unit(n), p - 25).trimByPlane(unit(n, -1), -(p + 25)).transform(back);
  const section = local.slice(p).simplify(0.04);
  if (section.isEmpty()) return null;
  const range = (L, wall) => [kind === 'dowel' ? -L - wall : -1.5, L + wall];
  // Material present at every depth a connector passes through. Shrinking this one outline by a
  // connector's radius, gap and wall leaves exactly the places its centre line may go.
  const cores = new Map();
  const core = (lo, hi) => {
    const key = `${lo.toFixed(2)}|${hi.toFixed(2)}`;
    if (!cores.has(key)) {
      let s = section;
      for (let i = 0; i <= 6 && !s.isEmpty(); i++) s = s.intersect(local.slice(p + lo + (hi - lo) * i / 6).simplify(0.04));
      cores.set(key, s.simplify(0.04));
    }
    return cores.get(key);
  };
  const sites = [];
  const gapTo = (q, half) => Math.min(Infinity, ...sites.map((o) => Math.hypot(o.q[0] - q[0], o.q[1] - q[1]) - (o.seg + o.dia) / 2 - half));
  const put = (site) => {
    const { q, dia, seg, ang, L, wall } = site, [lo, hi] = range(L, wall), r = dia / 2 + c + wall;
    const eu = r + Math.abs(Math.cos(ang)) * seg / 2, ev = r + Math.abs(Math.sin(ang)) * seg / 2;
    const box = { min: [0, 0, 0], max: [0, 0, 0] };
    box.min[u] = q[0] - eu; box.max[u] = q[0] + eu; box.min[v] = q[1] - ev; box.max[v] = q[1] + ev; box.min[n] = p + lo; box.max[n] = p + hi;
    if (part.keep.some((k) => boxesTouch(k, box))) return false;
    const need = barOutline(wasm, site, c + wall, 20).extrude(hi - lo).translate(0, 0, p + lo);
    if (need.subtract(local).volume() > need.volume() * 0.01) return false;
    sites.push({ ...site, box });
    return true;
  };
  // In a part that mirrors onto itself, place connectors in mirrored pairs or dead centre. Returns how many went in.
  const side = part.sym ? [u, v].indexOf(part.sym.axis) : -1;
  const accept = (site) => {
    if (side < 0) return put(site) ? 1 : 0;
    const { q, seg, dia, ang } = site, m = part.sym.at, wide = (dia + seg * Math.abs(side ? Math.sin(ang) : Math.cos(ang))) / 2, q2 = [...q];
    if (Math.abs(q[side] - m) < wide + 3) {
      q2[side] = m;
      return gapTo(q2, (seg + dia) / 2) > 2 && put({ ...site, q: q2, ang: Math.abs(Math.cos(ang)) > 0.707 ? 0 : Math.PI / 2 }) ? 1 : 0;
    }
    q2[side] = 2 * m - q[side];
    if (gapTo(q2, (seg + dia) / 2) < 2 || !put(site)) return 0;
    if (put({ ...site, q: q2, ang: -ang })) return 2;
    sites.pop(); return 0;
  };

  let roundRoom = null;
  const placeRound = (ladder) => {
    for (const dia of ladder) {
      const wall = Math.max(1.2, dia * 0.18), L = pegLength(dia);
      const safe = core(...range(L, wall)).offset(-(dia / 2 + c + wall), 'Round', 2, 24);
      if (safe.isEmpty()) continue;
      const room = safe.offset(dia / 2 + c + wall + 0.5, 'Round', 2, 24);
      for (const region of safe.decompose()) {
        const polys = region.toPolygons(), box = region.bounds(), area = region.area();
        const mid = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
        const step = Math.max(0.8, Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1]) / 40), pts = scanCentres(polys, box);
        const iu = Math.floor((mid[0] - box.min[0]) / step), iv = Math.floor((mid[1] - box.min[1]) / step);
        for (let i = -iu; i <= iu; i++) for (let j = -iv; j <= iv; j++) { const q = [mid[0] + i * step, mid[1] + j * step]; if (inside(polys, q)) pts.push(q); }
        const span = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1]);
        const want = Math.max(area < dia * dia ? 1 : area < dia * dia * 12 ? 2 : 4, Math.min(4, 1 + Math.floor(span / (dia * 4))));
        for (let tries = 0, got = 0; tries < want * 3 && got < want && pts.length; tries++) {
          // Farthest-point sampling: spread the pegs as wide as the section allows.
          let bi = 0, bd = -1;
          pts.forEach((q, i) => { const d = sites.length ? gapTo(q, dia / 2) : Math.hypot(q[0] - mid[0], q[1] - mid[1]); if (d > bd) { bd = d; bi = i; } });
          const [q] = pts.splice(bi, 1);
          if (sites.length && bd < dia) break;
          got += accept({ q, dia, seg: 0, ang: 0, L, wall });
        }
        if (sites.length) roundRoom = roundRoom ? roundRoom.add(room) : room;
      }
      if (sites.length >= 4) break;
    }
  };

  const placeTongues = () => {
    const wide = opts.jointSize || 16;
    for (const dia of TONGUES) {
      if (sites.length >= 12) break;
      const wall = Math.min(1.6, Math.max(0.7, dia * 0.5)), L = tongueLength(dia);
      let body = core(...range(L, wall));
      if (roundRoom) body = body.subtract(roundRoom);      // thick areas already have round pegs
      const safe = body.offset(-(dia / 2 + c + wall), 'Round', 2, 24);
      if (safe.isEmpty()) continue;
      const least = Math.max(5, dia * 2.2), cap = (wide - dia) / 2, found = [];
      for (const region of safe.decompose()) {
        const polys = region.toPolygons(), edges = [];
        for (const poly of polys) for (let j = 0, k = poly.length - 1; j < poly.length; k = j++) edges.push(poly[k][0], poly[k][1], poly[j][0] - poly[k][0], poly[j][1] - poly[k][1]);
        for (const q of scanCentres(polys, region.bounds())) {
          if (gapTo(q, least / 2) < 8) continue;
          const { half, ang } = longestChord(edges, q, cap), seg = half * 2 - 0.02;
          if (seg + dia >= least) found.push({ q, dia, seg, ang, L, wall });
        }
      }
      // Widest first, then as far from the others as possible, leaving solid wall in between.
      for (let tries = 0; tries < 40 && found.length && sites.length < 12; tries++) {
        let bi = -1, bs = -Infinity;
        found.forEach((s, i) => {
          const gap = gapTo(s.q, (s.seg + s.dia) / 2); if (gap < Math.max(8, wide * 0.8)) return;
          const score = (s.seg + s.dia) * 4 + Math.min(gap, 60); if (score > bs) { bs = score; bi = i; }
        });
        if (bi < 0) break;
        accept(found.splice(bi, 1)[0]);
      }
    }
  };

  placeRound(roundLadder(opts));
  placeTongues();
  if (!sites.length) placeRound(SMALL_ROUND);
  if (!sites.length) return null;
  let edge = 0;
  for (const poly of section.toPolygons()) poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; edge += Math.hypot(a[0] - b[0], a[1] - b[1]); });
  const round = sites.reduce((a, s) => a + (s.seg ? 0 : s.dia * s.dia), 0), flat = sites.reduce((a, s) => a + (s.seg ? s.seg + s.dia : 0), 0);
  const held = round / Math.max(1, section.area()) / 0.05 + flat / (edge / 2) / 0.25;
  return { type: kind, sites, frame: M, quality: Math.min(1, held) * (sites.length > 1 ? 1 : 0.6) };
}

function inside(polys, [x, y]) {
  let odd = false;
  for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

// Splits at n = p. Given a limb's bounds, only that limb comes off: other lumps beyond the plane rejoin the
// body, and slivers shaved off a limb that reaches back past the plane (a glove in front of the chest)
// rejoin the limb. Every fragment goes to the side it is really attached to.
const boxSolid = ({ Manifold }, b) => Manifold.cube([0, 1, 2].map((i) => b.max[i] - b.min[i])).translate(b.min);
function separate({ Manifold }, solid, n, p, limb) {
  const [beyond, within] = solid.splitByPlane(unit(n), p);
  if (!limb) return [beyond, within];
  const miss = (c) => { const b = c.boundingBox(); return [0, 1, 2].reduce((d, i) => d + Math.abs(b.min[i] - limb.min[i]) + Math.abs(b.max[i] - limb.max[i]), 0); };
  const [arm, ...others] = beyond.decompose().sort((x, y) => miss(x) - miss(y));
  const [body, ...strays] = within.decompose().sort((x, y) => y.volume() - x.volume());
  if (!strays.length) return [arm, others.length ? Manifold.union([body, ...others]) : body];
  const [whole, ...rest] = Manifold.union([arm, ...strays]).decompose().sort((x, y) => miss(x) - miss(y));
  return [whole, Manifold.union([body, ...others, ...rest])];
}

function cutPegs(wasm, part, n, p, plan, clearance, clip) {
  const { Manifold } = wasm;
  let [high, low] = separate(wasm, part.solid, n, p, clip);
  const pins = [], pegs = [], holesHigh = [], holesLow = [];
  for (const site of plan.sites) {
    const { dia, seg, L } = site;
    // A lone round peg becomes a hexagon so the joint cannot twist.
    const hex = plan.sites.length === 1 && !seg, sides = hex ? 6 : 40, flat = hex ? Math.cos(Math.PI / 6) : 1;
    const grow = hex ? clearance / flat : clearance, tip = Math.min(dia * 0.2, 1.2);
    const bar = (g, z0, z1) => barOutline(wasm, site, g, sides).extrude(z1 - z0).translate(0, 0, p + z0);
    const place = (m) => m.transform(plan.frame);
    holesHigh.push(place(bar(grow, -1, L + 0.5)));
    if (plan.type === 'dowel') {
      holesLow.push(place(bar(grow, -L - 0.5, 1)));
      const loose = Manifold.hull([bar(-tip, -L, L), bar(0, -L + tip, L - tip)]);
      pins.push({ solid: place(loose), dia, width: seg + dia, len: 2 * L });
    } else pegs.push(place(Manifold.hull([bar(-tip, -1.5, L), bar(0, -1.5, L - tip)])));
  }
  high = high.subtract(Manifold.union(holesHigh));
  if (plan.type === 'dowel') low = low.subtract(Manifold.union(holesLow));
  else low = low.add(Manifold.union(pegs));
  return { owner: low, other: high, keep: plan.sites.map((x) => x.box), pins, slide: n };
}

/* ---------- tubes on the inside wall ---------- */

// Tells the inside of a hollow model from the outside, for shells that may be open underneath.
// The surface is marked on a coarse 3D grid, then every cell looks out in 26 directions. Under a
// shell nearly everything above is blocked, and most of the way round. Beneath a spoiler the view up is
// blocked too, but it is open front and back.
export function cavityMap({ positions: p, tris }, { min, max }) {
  const dims = [0, 1, 2].map((i) => max[i] - min[i]), cell = Math.max(2, Math.cbrt(dims[0] * dims[1] * dims[2] / 1.2e6));
  const o = [...min].map((x) => x - cell), [X, Y, Z] = dims.map((d) => Math.ceil(d / cell) + 3), V = X * Y * Z, wall = new Uint8Array(V);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i] * 3, tris[i + 1] * 3, tris[i + 2] * 3];
    const long = Math.max(Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]), Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]), Math.hypot(p[c] - p[b], p[c + 1] - p[b + 1], p[c + 2] - p[b + 2]));
    const n = Math.max(1, Math.ceil(long / (cell * 0.6)));
    for (let s = 0; s <= n; s++) for (let t = 0; t <= n - s; t++) {
      const u = s / n, v = t / n, w = 1 - u - v, q = [0, 1, 2].map((k) => Math.floor((p[a + k] * w + p[b + k] * u + p[c + k] * v - o[k]) / cell));
      wall[(q[0] * Y + q[1]) * Z + q[2]] = 1;
    }
  }
  const above = new Uint8Array(V), level = new Uint8Array(V), around = new Uint8Array(V);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    if (!dx && !dy && !dz) continue;
    // Sweep against the direction of travel, so the next cell along is always already known.
    const hit = new Uint8Array(V), order = (n, d) => Array.from({ length: n }, (_, i) => (d > 0 ? n - 1 - i : i)), step = (dx * Y + dy) * Z + dz;
    const xs = order(X, dx), ys = order(Y, dy), zs = order(Z, dz);
    for (const x of xs) { if (x + dx < 0 || x + dx >= X) continue; for (const y of ys) { if (y + dy < 0 || y + dy >= Y) continue; for (const z of zs) {
      if (z + dz < 0 || z + dz >= Z) continue;
      const v = (x * Y + y) * Z + z, w = v + step;
      if (wall[w] || hit[w]) { hit[v] = 1; around[v]++; if (dz > 0) above[v]++; else if (!dz) level[v]++; }
    } } }
  }
  return (q) => {
    const [x, y, z] = [0, 1, 2].map((k) => Math.floor((q[k] - o[k]) / cell));
    if (x < 0 || y < 0 || z < 0 || x >= X || y >= Y || z >= Z) return false;
    const v = (x * Y + y) * Z + z; return (above[v] >= 8 && level[v] >= 6) || around[v] >= 21;       // of 9 upward, 8 level, 26 in all
  };
}

const TUBE_WALL = 1.6, THICK_WALL = 12;      // beyond this wall thickness, pins in the material itself are better
function tubeLadder(opts) {
  if (opts.jointSize) return [opts.jointSize, opts.jointSize * 0.75].map((d) => d - 2 * (opts.clearance + TUBE_WALL)).filter((d) => d >= 2.5);
  return [5, 4, 3];
}
const tubeSize = (dia, c) => ({ bore: dia / 2 + c, outer: dia / 2 + c + TUBE_WALL, L: Math.max(8, dia * 2) });

// The tube for one site, trimmed to the inside of the shell. A foot runs from the tube into the wall, so
// it stays attached where the wall slopes away. Whatever would poke through to the outside is separated
// from the tube by the wall itself, and is discarded. Returns null if the tube would not be sound.
function tubeBody(wasm, local, p, site, c) {
  const { Manifold, CrossSection } = wasm, { q, dia, nrm, thick } = site, { bore, outer: R, L } = tubeSize(dia, c), sink = 0.6, reach = 5, half = R * 0.85;
  const across = [-nrm[1], nrm[0]], far = [q[0] - nrm[0] * (R + reach), q[1] - nrm[1] * (R + reach)];
  const foot = CrossSection.hull([CrossSection.circle(half, 32).translate(q), ...[-1, 1].map((s) => CrossSection.circle(0.1, 6).translate(far[0] + across[0] * half * s, far[1] + across[1] * half * s))]);
  const raw = CrossSection.circle(R, 40).translate(q).add(foot).extrude(2 * L).translate(0, 0, p - L);
  const [low, high] = [[p - L, p], [p, p + L]].map(([a, b]) => raw.intersect(local).trimByPlane([0, 0, 1], a).trimByPlane([0, 0, -1], -b).volume());
  if (Math.min(low, high) < L * half * 2 * 0.8 * 0.6) return null;               // both halves need a firm hold on the wall
  const [tube, ...outside] = raw.subtract(local).decompose().sort((a, b) => b.volume() - a.volume());
  if (!tube) return null;
  // If the foot is long enough to come out the other side of the wall, some of it must have been cut off.
  const beyond = reach + sink - thick;
  if (beyond > 0.8 && outside.reduce((s, x) => s + x.volume(), 0) < beyond * half * 2 * 2 * L * 0.3) return null;
  const core = CrossSection.circle(bore + 0.8, 24).translate(q).extrude(2 * L).translate(0, 0, p - L);
  if (outside.some((x) => x.intersect(core).volume() > 0.02)) return null;       // the bore must never reach daylight
  return tube;
}

const tubePlan = (wasm, ...rest) => wasm.scope(() => layTubes(wasm, ...rest));
function layTubes(wasm, part, n, p, opts) {
  const u = (n + 1) % 3, v = (n + 2) % 3, M = frame(u, v, n), back = frame(...[0, 1, 2].map((r) => [u, v, n].indexOf(r)));
  const local = part.solid.trimByPlane(unit(n), p - 25).trimByPlane(unit(n, -1), -(p + 25)).transform(back), section = local.slice(p).simplify(0.04);
  if (section.isEmpty()) return null;
  const polys = section.toPolygons(), c = opts.clearance, sites = [];
  const world = (q, z) => { const w = [0, 0, 0]; w[u] = q[0]; w[v] = q[1]; w[n] = z; return part.flip ? w.map((x, i) => (i === part.flip.axis ? 2 * part.flip.at - x : x)) : w; };
  const side = part.sym ? [u, v].indexOf(part.sym.axis) : -1, { min, max } = part.bounds;
  let reachable = 0;
  for (const dia of tubeLadder(opts)) {
    const { outer: R, L } = tubeSize(dia, c), found = [];
    // Walk the outline of the cut. Material is on the left, so the open side is to the right.
    for (const poly of polys) for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.05) continue;
      const nrm = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len], count = Math.ceil(len / 4);
      if (len < 1 && i % 3) continue;
      for (let k = 0; k < count; k++) {
        const s = (k + 0.5) / count, w = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s], q = [w[0] + nrm[0] * (R - 0.6), w[1] + nrm[1] * (R - 0.6)];
        if (q[0] - R < min[u] || q[0] + R > max[u] || q[1] - R < min[v] || q[1] + R > max[v]) continue;
        const thick = wallBehind(polys, w, nrm); if (thick > THICK_WALL || inside(polys, q)) continue;
        if (![-0.6, 0, 0.6].every((z) => opts.isInside(world(q, p + z * L)))) continue;
        found.push({ q, dia, nrm, thick, L, R });
      }
    }
    reachable = Math.max(reachable, found.length * 4);
    const gap = (q) => Math.min(Infinity, ...sites.map((o) => Math.hypot(o.q[0] - q[0], o.q[1] - q[1])));
    const put = (site) => {
      const { q } = site, box = { min: [0, 0, 0], max: [0, 0, 0] }, r = R + 5;
      box.min[u] = q[0] - r; box.max[u] = q[0] + r; box.min[v] = q[1] - r; box.max[v] = q[1] + r; box.min[n] = p - L - 1; box.max[n] = p + L + 1;
      if (part.keep.some((k) => boxesTouch(k, box)) || !wasm.scope(() => !!tubeBody(wasm, local, p, site, c))) return false;
      sites.push({ ...site, box }); return true;
    };
    const want = Math.min(8, Math.max(2, Math.round(found.length * 4 / 55)));
    // Spread them out: start as far from the middle as possible, then always farthest from the rest.
    const mid = side >= 0 ? null : found.reduce((m, s) => [m[0] + s.q[0] / found.length, m[1] + s.q[1] / found.length], [0, 0]);
    for (let tries = 0; tries < want * 6 && sites.length < want && found.length; tries++) {
      let bi = 0, bd = -1;
      found.forEach((s, i) => { const d = sites.length ? gap(s.q) : mid ? Math.hypot(s.q[0] - mid[0], s.q[1] - mid[1]) : Math.abs(s.q[side] - part.sym.at); if (d > bd) { bd = d; bi = i; } });
      const [site] = found.splice(bi, 1);
      if (sites.length && bd < R * 4) break;
      if (side < 0) { put(site); continue; }
      // In a self-mirrored part, tubes go in as matching pairs.
      const q2 = [...site.q], n2 = [...site.nrm]; q2[side] = 2 * part.sym.at - q2[side]; n2[side] = -n2[side];
      if (Math.abs(q2[side] - site.q[side]) < R * 2.4 || gap(q2) < R * 2.4) continue;
      if (put(site) && !put({ ...site, q: q2, nrm: n2 })) sites.pop();
    }
    if (sites.length >= 2) break;
  }
  if (!sites.length) return null;
  return { type: 'tube', sites, frame: M, quality: Math.min(1, sites.length / Math.max(2, reachable / 90)) * (sites.length > 1 ? 1 : 0.5) };
}

// How thick the material is behind point w on an outline, measured straight in from the open side.
function wallBehind(polys, w, nrm) {
  let best = Infinity;
  for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], ex = poly[i][0] - a[0], ey = poly[i][1] - a[1], ax = a[0] - w[0], ay = a[1] - w[1], den = -nrm[0] * ey + nrm[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const s = (ax * -nrm[1] + ay * nrm[0]) / den, t = (ax * ey - ay * ex) / den;
    if (s >= 0 && s <= 1 && t > 0.05 && t < best) best = t;
  }
  return best;
}

function cutTubes(wasm, part, n, p, plan, c) {
  const { Manifold, CrossSection } = wasm, order = [(n + 1) % 3, (n + 2) % 3, n], back = frame(...[0, 1, 2].map((r) => order.indexOf(r)));
  const local = part.solid.trimByPlane(unit(n), p - 25).trimByPlane(unit(n, -1), -(p + 25)).transform(back), tubes = [], bores = [], pins = [];
  for (const site of plan.sites) {
    const tube = tubeBody(wasm, local, p, site, c); if (!tube) return null;
    const { bore, L } = tubeSize(site.dia, c), r = site.dia / 2, tip = Math.min(0.8, r * 0.3);
    const rod = (rad, a, b) => CrossSection.circle(rad, 40).translate(site.q).extrude(b - a).translate(0, 0, p + a);
    tubes.push(tube.transform(plan.frame)); bores.push(rod(bore, -L - 0.2, L + 0.2).transform(plan.frame));
    pins.push({ solid: Manifold.hull([rod(r - tip, -L, L), rod(r, -L + tip, L - tip)]).transform(plan.frame), dia: site.dia, width: site.dia, len: 2 * L });
  }
  const [high, low] = Manifold.union([part.solid, ...tubes]).subtract(Manifold.union(bores)).splitByPlane(unit(n), p);
  return { owner: low, other: high, keep: plan.sites.map((x) => x.box), pins, slide: n };
}

/* ---------- symmetry ---------- */

// Mirroring is done by flipping a part across the plane, treating it like its twin, and flipping back.
const reflection = ({ axis, at }) => { const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; m[axis * 5] = -1; m[12 + axis] = 2 * at; return m; };
function flipBox(b, { axis, at }) {
  const r = { min: [...b.min], max: [...b.max] };
  r.min[axis] = 2 * at - b.max[axis]; r.max[axis] = 2 * at - b.min[axis];
  return r;
}
const flipPart = (part, sym) => ({ flip: part.flip ? undefined : sym, solid: part.solid.transform(reflection(sym)), bounds: flipBox(part.bounds, sym), keep: part.keep.map((k) => flipBox(k, sym)) });
const straddles = (b, { axis, at }) => b.min[axis] < at - 1 && b.max[axis] > at + 1;

// Finds the upright plane the model mirrors across best, by comparing how thick it is on either side.
// 1 is a perfect match; anything over 0.8 (say, a figure with one arm raised) counts.
export function findSymmetry(maps, { min, max }) {
  let best = null;
  for (const axis of [0, 1]) {
    const width = max[axis] - min[axis], mid = (min[axis] + max[axis]) / 2;
    const views = [0, 1, 2].filter((d) => d !== axis).map((d) => ({ t: 3 - axis - d, map: maps(axis, 3 - axis - d, d) }));
    const score = (at) => {
      let off = 0, all = 0;
      for (const { t, map } of views) {
        const du = Math.max(0.8, width / 160), dv = Math.max(0.8, (max[t] - min[t]) / 80);
        for (let u = du / 2; u < width * 0.6; u += du) for (let v = min[t] + dv / 2; v < max[t]; v += dv) {
          const a = map.total(at + u, v), b = map.total(at - u, v); off += Math.abs(a - b); all += a + b;
        }
      }
      return all ? 1 - off / all : 0;
    };
    let at = mid, s = score(mid);
    for (let step = width * 0.02; step > 0.3; step /= 2.5) for (const k of [-3, -2, -1, 1, 2, 3]) {
      const q = score(at + k * step); if (q > s + 0.004) { s = q; at += k * step; }
    }
    if (!best || s > best.score + 0.02) best = { axis, at, score: s };
  }
  return best.score >= 0.8 ? best : null;
}

// Pairs parts up across the plane. Returns { part }, { part, twin }, or a self-mirrored part with part.sym set.
function pairUp(parts, sym) {
  const left = [...parts], out = [];
  const gap = (a, b) => Math.max(...[0, 1, 2].flatMap((i) => [Math.abs(a.min[i] - b.min[i]), Math.abs(a.max[i] - b.max[i])]));
  while (left.length) {
    const part = left.shift(); delete part.sym;
    if (!sym) { out.push({ part }); continue; }
    const f = flipBox(part.bounds, sym);
    if (straddles(part.bounds, sym) && gap(f, part.bounds) < Math.max(5, Math.max(...size(part.bounds)) * 0.08)) { part.sym = sym; out.push({ part }); continue; }
    // Tabs or pegs on one side of a centre cut make twins differ by a joint's depth.
    const vol = part.solid.volume();
    const twin = left.filter((q) => gap(f, q.bounds) < 18 && q.solid.volume() > vol * 0.6 && q.solid.volume() < vol / 0.6).sort((a, b) => gap(f, a.bounds) - gap(f, b.bounds))[0];
    if (twin) left.splice(left.indexOf(twin), 1);
    out.push(twin ? { part, twin } : { part });
  }
  return out;
}

// Looks for a matching pair of side limbs: a lump on each side joined on by a neck that is narrow
// both for its own length and compared with the body. Works in "right-hand" space; the left side is
// the flipped copy. Returns candidates { p, clips: [right, left] }, best first.
const findLimbs = (wasm, part, sym, maps) => wasm.scope(() => searchLimbs(wasm, part, sym, maps));
function searchLimbs(wasm, part, sym, maps) {
  const n = sym.axis, u = (n + 1) % 3, v = (n + 2) % 3, end = Math.min(part.bounds.max[n], 2 * sym.at - part.bounds.min[n]), half = end - sym.at;
  const map = maps(n, u, v), whole = part.solid.volume();
  let thickest = 0;
  for (let i = -10; i <= 10; i++) thickest = Math.max(thickest, map.seamArea(sym.at + half * i / 20));
  let sides = [part.solid, part.solid.transform(reflection(sym))].map((s) => s.trimByPlane(unit(n), sym.at + half * 0.1));
  const lumps = (solid, p) => solid.trimByPlane(unit(n), p).decompose().flatMap((s) => {
    const vol = s.volume(); if (vol < Math.max(400, whole * 0.004)) return [];
    const box = s.boundingBox(); if (box.max[n] - p < 8) return [];
    // The neck is the flat face the plane has just made.
    // It can come in several patches, say a shoulder plus the edge of a hand; the biggest is the neck.
    const { positions: q, tris } = toMesh(s), root = new Map(), faces = [];
    const top = (x) => { while (root.get(x) !== x) x = root.get(x); return x; };
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
      if (q[a + n] > p + 1e-3 || q[b + n] > p + 1e-3 || q[c + n] > p + 1e-3) continue;
      const w = Math.abs((q[b + u] - q[a + u]) * (q[c + v] - q[a + v]) - (q[b + v] - q[a + v]) * (q[c + u] - q[a + u])) / 2;
      for (const x of [a, b, c]) if (!root.has(x)) root.set(x, x);
      root.set(top(b), top(a)); root.set(top(c), top(a));
      faces.push([a, w, w * (q[a + u] + q[b + u] + q[c + u]) / 3, w * (q[a + v] + q[b + v] + q[c + v]) / 3]);
    }
    const patches = new Map(); let total = 0;
    for (const [a, w, x, y] of faces) { const k = top(a), g = patches.get(k) ?? [0, 0, 0]; g[0] += w; g[1] += x; g[2] += y; total += w; patches.set(k, g); }
    const [area, cu, cv] = [...patches.values()].sort((x, y) => y[0] - x[0])[0] ?? [0];
    return !(area >= 25) || total > thickest * 0.35 ? [] : [{ vol, box, area, cu: cu / area, cv: cv / area, reach: vol / area ** 1.5 }];
  });
  // The left side is only examined where the right side shows something limb-like.
  const match = (p) => wasm.scope(() => {
    const right = lumps(sides[0], p).filter((a) => a.reach >= 1);
    if (!right.length) return [];
    const left = lumps(sides[1], p);
    return right.flatMap((a) => {
      const b = left.filter((x) => Math.hypot(x.cu - a.cu, x.cv - a.cv) < Math.sqrt(a.area) && x.vol > a.vol * 0.4 && x.vol < a.vol / 0.4)[0];
      return b && Math.min(a.reach, b.reach) >= 1 ? [{ p, pair: [a, b], score: Math.min(a.reach, b.reach) }] : [];
    });
  });
  const found = [], steps = 24;
  for (let i = 0; i <= steps; i++) {
    const p = sym.at + half * (0.12 + 0.8 * i / steps);
    sides[0] = sides[0].trimByPlane(unit(n), p - 0.01);
    if (sides[0].volume() < whole * 0.004) break;
    found.push(...match(p));
  }
  found.sort((a, b) => b.score - a.score);
  // Slide the best cut inwards until just before the limb widens into the body.
  const full = [part.solid, part.solid.transform(reflection(sym))];
  const tight = found.slice(0, 2).map((f) => {
    let good = f, lo = f.p - half * 0.8 / steps, hi = f.p;
    sides = full.map((s) => s.trimByPlane(unit(n), lo - 0.01));
    for (let i = 0; i < 6; i++) {
      const p = (lo + hi) / 2, m = match(p).find((x) => Math.hypot(x.pair[0].cu - f.pair[0].cu, x.pair[0].cv - f.pair[0].cv) < 3 && x.pair[0].area < f.pair[0].area * 1.1);
      if (m) { good = m; hi = p; } else lo = p;
    }
    return good;
  });
  const clip = ({ box }, p) => { const c = { min: [...box.min].map((x) => x - 0.5), max: [...box.max].map((x) => x + 0.5) }; c.min[n] = p; return c; };
  return [...tight, ...found.slice(2, 6)].map(({ p, pair }) => ({ p, clips: pair.map((x) => clip(x, p)) }));
}

// Would a joint planned for one part also be sound in its twin?
const planHolds = (wasm, ...rest) => wasm.scope(() => testPlan(wasm, ...rest));
function testPlan(wasm, maps, part, n, p, plan, opts) {
  if (plan.type === 'dovetail') {
    const map = maps(n, plan.t, plan.d);
    return plan.sites.every(({ c, head }) => {
      const q = dovetailShape(head), a = p - plan.s * q.rim, b = p + plan.s * (q.depth + q.rim), h = head / 2 + q.rim;
      return map.clear(Math.min(a, b), Math.max(a, b), c - h, c + h);
    });
  }
  if (plan.type === 'tube') {
    const order = [(n + 1) % 3, (n + 2) % 3, n], local = part.solid.trimByPlane(unit(n), p - 25).trimByPlane(unit(n, -1), -(p + 25)).transform(frame(...[0, 1, 2].map((r) => order.indexOf(r))));
    return plan.sites.every((site) => !part.keep.some((k) => boxesTouch(k, site.box)) && !!tubeBody(wasm, local, p, site, opts.clearance));
  }
  if (plan.type === 'm4') return boltsHold(wasm, part, n, p, plan, opts);
  return plan.sites.every((site) => {
    if (part.keep.some((k) => boxesTouch(k, site.box))) return false;
    const lo = plan.type === 'dowel' ? -site.L - site.wall : -1.5;
    const need = barOutline(wasm, site, opts.clearance + site.wall, 20).extrude(site.L + site.wall - lo).translate(0, 0, p + lo).transform(plan.frame);
    return need.subtract(part.solid).volume() <= need.volume() * 0.01;
  });
}

/* ---------- choosing where to cut ---------- */

function chooseJoint(wasm, part, n, p, maps, opts) {
  const want = opts.joint;
  const dove = want === 'auto' || want === 'dovetail' ? dovetailPlan(maps, part, n, p, dovetailLadder(opts)) : null;
  if (want === 'dovetail') return dove;
  if (want === 'auto') {
    // Tabs suit walls and sheets. Through thick solid material hidden pegs are neater.
    if (dove && dove.wall <= 20 && dove.quality >= 0.3) return dove;
    const peg = pegPlan(wasm, part, n, p, 'peg', opts);
    return peg && (!dove || peg.quality >= dove.quality * 0.6 || dove.wall > 20) ? peg : dove;
  }
  // Solid parts have no inside wall to build on; there the pins go into the material itself.
  if (want === 'tube') return tubePlan(wasm, part, n, p, opts) ?? pegPlan(wasm, part, n, p, 'dowel', opts) ?? dovetailPlan(maps, part, n, p, dovetailLadder(opts));
  // Where there is no room for a screw, loose pins keep the pieces lined up.
  if (want === 'm4') return boltPlan(wasm, part, n, p, opts) ?? pegPlan(wasm, part, n, p, 'dowel', opts) ?? dovetailPlan(maps, part, n, p, dovetailLadder(opts));
  // Where a wall is too thin or too sloped for any peg, a dovetail beats a bare flat cut.
  return pegPlan(wasm, part, n, p, want, opts) ?? dovetailPlan(maps, part, n, p, dovetailLadder(opts));
}

const protrusion = (joint) => (joint?.type === 'dovetail' ? Math.max(...joint.sites.map((x) => dovetailShape(x.head).depth))
  : joint?.type === 'm4' ? joint.reach : joint?.type === 'peg' ? Math.max(...joint.sites.map((x) => x.L)) : 0);

function chooseCut(wasm, part, room, maps, opts) {
  const { min, max } = part.bounds, dims = size(part.bounds), whole = estimate(dims, room);
  const ladder = dovetailLadder(opts), useTabs = opts.joint === 'auto' || opts.joint === 'dovetail';
  const reserve = useTabs ? dovetailShape(ladder[0]).depth : opts.joint === 'peg' ? 6 : opts.joint === 'm4' ? reachOf(opts.screw) : 0;
  const list = [];
  for (let n = 0; n < 3; n++) {
    const edge = Math.min(dims[n] * 0.3, 15);
    if (dims[n] < 24) continue;
    const t = (n + 1) % 3, d = (n + 2) % 3, map = maps(n, t, d);
    // Sample outward from the centre, so the exact middle is always tried.
    const steps = 48, mid = (min[n] + max[n]) / 2, range = dims[n] / 2 - edge;
    let widest = 0; const row = [], spots = [];
    // Across the mirror plane, cut dead centre or as a mirrored pair; anywhere else is lopsided.
    const twinned = part.sym?.axis === n ? part.sym.at : null;
    if (twinned === null) for (let i = -steps; i <= steps; i++) spots.push(mid + range * i / steps);
    else { spots.push(twinned); for (let i = 0; i <= steps; i++) { const p = twinned + 8 + (max[n] - edge - twinned - 8) * i / steps; if (p > twinned + 7) spots.push(p); } }
    for (const p of spots) {
      const lo = [...dims], hi = [...dims], pair = twinned !== null && p !== twinned;
      lo[n] = pair ? 2 * (p - twinned) : p - min[n]; hi[n] = max[n] - p;
      const pad = (v) => v.map((x, k) => (k === n ? x + reserve : x));
      const count = pair ? Math.min(estimate(pad(pad(lo)), room) + 2 * estimate(hi, room), estimate(lo, room) + 2 * estimate(pad(hi), room))
        : Math.min(estimate(pad(lo), room) + estimate(hi, room), estimate(lo, room) + estimate(pad(hi), room));
      const area = map.seamArea(p);
      if (area <= 0) continue;
      widest = Math.max(widest, area);
      const cutsJoint = part.keep.some((k) => k.min[n] < p + 0.5 && k.max[n] > p - 0.5 && boxesTouch(k, part.bounds));
      row.push({ n, p, pair, count, area, cutsJoint, off: pair ? 0 : Math.abs(p - mid) / dims[n] });
    }
    for (const c of row) {
      c.cost = 10 * (c.count - whole) + 1.5 * c.area / widest + 1.2 * c.off + (c.cutsJoint ? 8 : 0);
      list.push(c);
    }
  }
  if (!list.length) return null;
  list.sort((a, b) => a.cost - b.cost);
  // Give the most promising spots a real joint layout, keeping them spread out.
  // Pegs and tongues only suit places where the walls run straight through the cut, so look further afield.
  const apart = Math.max(['peg', 'dowel', 'tube', 'm4'].includes(opts.joint) ? 10 : 4, Math.max(...dims) / 40), short = [];
  for (const c of list) {
    if (short.length >= 14 || c.cost > list[0].cost + 12) break;
    if (!short.some((o) => o.n === c.n && Math.abs(o.p - c.p) < apart)) short.push(c);
  }
  // A cut that lops off a hand or an ear as well makes needless extra pieces.
  for (const c of short) {
    const loose = wasm.scope(() => part.solid.splitByPlane(unit(c.n), c.p).reduce((k, half) => k + half.decompose().filter((b) => b.volume() > 2).length, 0)) - 2;
    c.cost += 4 * Math.max(0, loose);
  }
  short.sort((a, b) => a.cost - b.cost);
  let best = null;
  for (const c of short) {
    if (best && c.cost >= best.total) break;             // even a perfect joint could not win from here
    c.joint = opts.joint === 'none' ? null : chooseJoint(wasm, part, c.n, c.p, maps, opts);
    // Now that the joint is known, count again with its true depth on the side that carries it.
    const lo = [...dims], hi = [...dims], out = protrusion(c.joint); lo[c.n] = c.pair ? 2 * (c.p - part.sym.at) : c.p - min[c.n]; hi[c.n] = max[c.n] - c.p;
    if (c.joint?.s === -1) hi[c.n] += out; else lo[c.n] += c.pair ? 2 * out : out;
    c.cost += 10 * (estimate(lo, room) + (c.pair ? 2 : 1) * estimate(hi, room) - c.count);
    c.total = c.cost + (opts.joint === 'none' ? 0 : 6 * (1 - (c.joint?.quality ?? -0.4)));
    if (!best || c.total < best.total) best = c;
  }
  return best;
}

/* ---------- making a cut ---------- */

// Separate bodies, keeping sealed internal voids with the body that contains them.
export function bodies({ Manifold }, solid) {
  const all = solid.decompose();
  const outer = all.filter((c) => c.volume() > 0), voids = all.filter((c) => c.volume() < -0.01);
  if (!voids.length) return outer;
  const groups = outer.map((c) => ({ list: [c], box: c.boundingBox(), vol: c.volume() }));
  for (const v of voids) {
    const b = v.boundingBox();
    const home = groups.filter((g) => [0, 1, 2].every((i) => g.box.min[i] <= b.min[i] && g.box.max[i] >= b.max[i])).sort((a, c) => a.vol - c.vol)[0];
    if (home) home.list.push(v);
  }
  return groups.map((g) => (g.list.length > 1 ? Manifold.compose(g.list) : g.list[0]));
}

// Prove the joint works on the real geometry: no overlap when home, none while sliding in, and
// (dovetails) a collision when pulled straight apart.
function checkFit(wasm, cut, n, joint, clearance) {
  const { owner, other, slide } = cut;
  const overlap = (v) => wasm.scope(() => owner.translate(v).intersect(other).volume());
  const TOL = 0.05;
  const seated = overlap([0, 0, 0]) < TOL;
  if (!joint) return { seated, slides: true, locks: false };
  const s = joint.type === 'dovetail' ? joint.s : 1;
  // Pegs back straight out; dovetails lift out sideways.
  const path = joint.type === 'dovetail' ? [0.7, 3, 11, 37].flatMap((x) => [x, -x]) : [-0.7, -3, -8, -16];
  const slides = path.every((x) => overlap(unit(slide, x)) < TOL);
  const locks = joint.type === 'dovetail' && overlap(unit(n, -s * (clearance * 3 + 1))) > TOL;
  return { seated, slides, locks };
}

const cutPart = (wasm, ...rest) => wasm.scope(() => makeCut(wasm, ...rest));
function makeCut(wasm, part, n, p, joint, opts, clip) {
  let cut, dust = 0;
  if (joint?.type === 'dovetail') cut = cutDovetail(wasm, part, n, p, joint, opts.clearance);
  else if (joint?.type === 'tube') cut = cutTubes(wasm, part, n, p, joint, opts.clearance);
  else if (joint?.type === 'm4') cut = cutBolts(wasm, part, n, p, joint, opts.clearance, () => separate(wasm, part.solid, n, p, clip));
  else if (joint) cut = cutPegs(wasm, part, n, p, joint, opts.clearance, clip);
  else { const [hi, lo] = separate(wasm, part.solid, n, p, clip); cut = { owner: lo, other: hi, keep: [], slide: n }; }
  if (!cut || cut.owner.isEmpty() || cut.other.isEmpty()) return null;
  const check = checkFit(wasm, cut, n, joint, opts.clearance);
  const make = (solid) => bodies(wasm, solid).flatMap((c) => {
    const v = c.volume();
    if (v < 2) { dust += v; return []; }          // slivers thinner than a print line
    const bounds = c.boundingBox();
    return [{ solid: c, bounds, keep: [...part.keep, ...cut.keep].filter((k) => boxesTouch(k, bounds)) }];
  });
  const a = make(cut.owner), b = make(cut.other);
  if (!a.length || !b.length) return null;
  const seam = {
    axis: AXES[n], position: p, type: joint?.type ?? 'butt', count: joint?.sites.length ?? 0,
    flat: joint?.type === 'dovetail' ? 0 : joint?.sites.filter((x) => x.seg > 0).length ?? 0,
    screws: cut.pins?.flatMap((x) => x.screw ?? []) ?? [], slide: AXES[cut.slide], check,
  };
  return { seam, a, b, dust, pins: cut.pins ?? [] };
}

/* ---------- the splitter ---------- */

export function splitModel(wasm, solid, options = {}, progress = () => {}) {
  const opts = { ...DEFAULTS, ...options };
  const room = opts.bed.map((b) => b - 2 * opts.margin);
  if (room.some((r) => !(r >= 40))) throw new Error('The printer must have at least 40 mm of usable room in every direction.');
  if (!(opts.clearance >= 0 && opts.clearance <= 1)) throw new Error('Clearance must be between 0 and 1 mm.');
  if (!SCREWS[opts.screw]) throw new Error('That screw size is not in the list.');
  const before = solid.volume(), stats = { dust: 0, pins: [] };
  const roots = bodies(wasm, solid).filter((c) => c.volume() >= 2)
    .map((c) => ({ solid: c, bounds: c.boundingBox(), keep: [] }));
  if (!roots.length) throw new Error('There is nothing solid to split.');
  let pieces = roots.length, cuts = 0;
  if (opts.joint === 'tube' || opts.joint === 'm4') opts.isInside = cavityMap(toMesh(solid), solid.boundingBox());
  const mapsFor = (part) => {
    const mesh = toMesh(part.solid), cache = {};
    return (n, t, d) => (cache[`${n}${t}${d}`] ??= columnMap(mesh, part.bounds, n, t, d));
  };
  const commit = (part, r) => {
    r.seam.id = cuts; part.seam = r.seam; part.a = r.a; part.b = r.b;
    stats.dust += r.dust; stats.pins.push(...r.pins.map((x) => ({ ...x, seam: cuts })));
    pieces += r.a.length + r.b.length - 1; cuts++;
    progress({ pieces, cuts });
    return true;
  };
  const apply = (part, n, p, joint) => {
    const r = cutPart(wasm, part, n, p, joint, opts);
    return r ? commit(part, r) : false;
  };
  // Makes the same cut in a part's mirror twin.
  const flipCut = (part, n, p, joint, clip) => wasm.scope(() => {
    const f = flipPart(part, sym);
    if (p <= f.bounds.min[n] + 0.5 || p >= f.bounds.max[n] - 0.5) return null;
    let plan = joint;
    if (joint) { const maps = mapsFor(f); if (!planHolds(wasm, maps, f, n, p, joint, opts)) plan = clip ? null : chooseJoint(wasm, f, n, p, maps, opts); }
    if (clip && joint && !plan) plan = limbJoint(f, n, p, clip);
    if (clip && joint && !plan) return null;
    const r = cutPart(wasm, f, n, p, plan, opts, clip);
    if (!r) return null;
    r.a = r.a.map((q) => flipPart(q, sym)); r.b = r.b.map((q) => flipPart(q, sym));
    r.pins = r.pins.map((q) => ({ ...q, solid: q.solid.transform(reflection(sym)), dir: q.dir?.map((x, i) => (i === sym.axis ? -x : x)) }));
    if (n === sym.axis) r.seam.position = 2 * sym.at - p;
    return r;
  });
  // Limbs go on with pins unless pegs were asked for. Other lumps beyond the cut are ignored when placing them.
  const limbJoint = (part, n, p, clip) => wasm.scope(() => {
    const { Manifold } = wasm, far = 1e4, body = Manifold.cube([far, far, far], true).transform([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...unit(n, p - far / 2), 1]);
    const arm = boxSolid(wasm, { min: clip.min.map((x, i) => (i === n ? x - 1 : x)), max: clip.max });
    const alone = { solid: part.solid.intersect(body.add(arm)), bounds: part.bounds, keep: part.keep, flip: part.flip };
    return (opts.joint === 'm4' ? boltPlan(wasm, alone, n, p, opts) : null) ?? pegPlan(wasm, alone, n, p, opts.joint === 'peg' ? 'peg' : 'dowel', opts);
  });
  const takeLimbs = (part) => {
    const n = sym.axis;
    for (const { p, clips } of findLimbs(wasm, part, sym, mapsFor(part))) {
      const joint = opts.joint === 'none' ? null : limbJoint(part, n, p, clips[0]);
      // Thin sheets, such as a spoiler, cannot take a sturdy pin and are better left on.
      if (opts.joint !== 'none' && !(joint?.type === 'm4' || joint?.sites.some((x) => x.dia >= 2.5))) continue;
      const first = cutPart(wasm, part, n, p, joint, opts, clips[0]);
      if (!first || !first.seam.check.seated || !first.seam.check.slides || first.a.length + first.b.length !== 2) continue;
      const body = first.a[0];                            // the low side, which still carries the other limb
      const second = flipCut(body, n, p, joint, clips[1]);
      if (!second || !second.seam.check.seated || !second.seam.check.slides || second.a.length + second.b.length !== 2) continue;
      commit(part, first); commit(body, second);
      return second.a[0];
    }
    return null;
  };
  const sym = opts.symmetry && opts.auto ? findSymmetry(mapsFor({ solid, bounds: solid.boundingBox() }), solid.boundingBox()) : null;
  const leaves = (part) => (part.a ? [...part.a, ...part.b].flatMap(leaves) : [part]);

  // Cuts the user placed by hand go first, through everything they cross.
  for (const { axis, position } of opts.planes) {
    for (const part of roots.flatMap(leaves)) {
      if (position <= part.bounds.min[axis] + 0.5 || position >= part.bounds.max[axis] - 0.5) continue;
      apply(part, axis, position, opts.joint === 'none' ? null : chooseJoint(wasm, part, axis, position, mapsFor(part), opts));
    }
  }
  if (opts.auto) {
    const tooBig = (part) => !fits(size(part.bounds), room);
    if (sym) for (const part of roots.flatMap(leaves)) {
      let body = part;
      for (let pairs = 0; pairs < 3 && body && tooBig(part) && straddles(body.bounds, sym); pairs++) body = takeLimbs(body);
    }
    const queue = pairUp(roots.flatMap(leaves), sym);
    while (queue.length) {
      let { part, twin } = queue.shift();
      if (!tooBig(part) && !(twin && tooBig(twin))) continue;
      if (twin && !tooBig(part)) [part, twin] = [twin, part];
      if (pieces >= MAX_PIECES) throw new Error(`This needs more than ${MAX_PIECES} pieces. Use a bigger printer or shrink the model.`);
      const c = chooseCut(wasm, part, room, mapsFor(part), opts);
      if (!c || !apply(part, c.n, c.p, c.joint)) { part.stuck = true; if (twin) queue.push({ part: twin }); continue; }
      let other = twin;
      if (c.pair) other = leaves(part).filter((q) => straddles(q.bounds, sym)).sort((a, b) => b.solid.volume() - a.solid.volume())[0];
      if (other) { const r = flipCut(other, c.n, c.p, c.joint); if (r) commit(other, r); }
      queue.push(...pairUp([...leaves(part), ...(twin ? leaves(twin) : [])], sym));
    }
  }

  // Number the pieces front-to-back, left-to-right, bottom-to-top.
  const out = roots.flatMap(leaves);
  const mid = (p, i) => (p.bounds.min[i] + p.bounds.max[i]) / 2;
  const order = [...out].sort((p, q) => Math.round((mid(q, 0) - mid(p, 0)) / 20) || Math.round((mid(q, 1) - mid(p, 1)) / 20) || mid(p, 2) - mid(q, 2));
  order.forEach((p, i) => { p.id = i + 1; });

  const steps = [];
  const walk = (part) => {
    if (!part.a) return [part.id];
    const a = part.a.flatMap(walk), b = part.b.flatMap(walk);
    steps.push({ a: a.sort((x, y) => x - y), b: b.sort((x, y) => x - y), ...part.seam });
    return [...a, ...b];
  };
  roots.forEach(walk);

  const result = order.map((p) => wasm.scope(() => {
    // Files store 32-bit coordinates; rounding can pinch off zero-volume specks, so drop them now.
    const rounded = bodies(wasm, toSolid(wasm, toMesh(p.solid))).sort((x, y) => y.volume() - x.volume())[0];
    const mesh = toMesh(rounded ?? p.solid), dims = size(p.bounds);
    return { id: p.id, mesh, bounds: { min: [...p.bounds.min], max: [...p.bounds.max] }, size: dims, volume: p.solid.volume(), fits: fits(dims, room), pose: bestPose(mesh, room) };
  }));
  const pinKinds = new Map();
  // Screws are bought, not printed. Their shapes are only for the pictures.
  const screws = stats.pins.filter((x) => x.screw).map((x) => ({ length: x.screw, seam: x.seam, dir: x.dir, mesh: toMesh(x.solid) }));
  for (const { solid: s, dia, width, len } of stats.pins.filter((x) => !x.screw)) {
    const k = [dia, Math.round(width), len].join('x');
    if (!pinKinds.has(k)) pinKinds.set(k, { dia, width, len, count: 0, items: [] });
    const g = pinKinds.get(k); const mesh = toMesh(s); g.count++; g.items.push({ mesh, pose: bestPose(mesh, room) });
  }
  const after = result.reduce((s, p) => s + p.volume, 0);
  return { pieces: result, steps, pins: [...pinKinds.values()], screws, volumeBefore: before, volumeAfter: after, dust: stats.dust, options: { ...opts, isInside: undefined },
    symmetry: sym && { axis: AXES[sym.axis], at: sym.at, score: sym.score } };
}

/* ---------- print pose ---------- */

// The six ways to put a face down, as rotation matrices (row-major 3x3).
const POSES = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, -1, 0, 0, 0, -1],
  [0, 0, -1, 0, 1, 0, 1, 0, 0], [0, 0, 1, 0, 1, 0, -1, 0, 0],
  [1, 0, 0, 0, 0, -1, 0, 1, 0], [1, 0, 0, 0, 0, 1, 0, -1, 0],
];

// Picks the pose with the least support material, the most bed contact, and that fits the bed.
export function bestPose({ positions: p, tris }, room) {
  let best = null;
  for (const base of POSES) {
    let R = base;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let r = 0; r < 3; r++) {
      const v = R[r * 3] * p[i] + R[r * 3 + 1] * p[i + 1] + R[r * 3 + 2] * p[i + 2];
      if (v < lo[r]) lo[r] = v; if (v > hi[r]) hi[r] = v;
    }
    let dims = hi.map((h, i) => h - lo[i]);
    const ok = (a, b) => a <= room[0] + 1e-3 && b <= room[1] + 1e-3 && dims[2] <= room[2] + 1e-3;
    const straight = ok(dims[0], dims[1]), turned = ok(dims[1], dims[0]);
    let support = 0, contact = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, len = Math.hypot(x, y, z);
      if (!len) continue;
      const nz = (R[6] * x + R[7] * y + R[8] * z) / len;
      if (nz > -0.72) continue;                          // walls up to about 45 degrees print unsupported
      const h = R[6] * p[a] + R[7] * p[a + 1] + R[8] * p[a + 2] - lo[2], foot = -nz * len / 2;
      if (h < 0.25) contact += foot; else support += foot * Math.min(h, 40);
    }
    const cost = support / 10 - Math.min(contact, 4000) + dims[2] * 4 + (contact < 20 ? 3000 : 0) + (straight || turned ? 0 : 1e9);
    if (best && cost >= best.cost) continue;
    if (!straight && turned) {                          // quarter turn on the bed
      R = [-R[3], -R[4], -R[5], R[0], R[1], R[2], R[6], R[7], R[8]];
      const l = [-hi[1], lo[0], lo[2]]; dims = [dims[1], dims[0], dims[2]];
      best = { cost, rotation: R, offset: l.map((v) => -v), size: dims };
    } else best = { cost, rotation: R, offset: lo.map((v) => -v), size: dims };
  }
  return best;
}

// Shelf-packs the pieces onto as few print plates as it can. Returns plate and corner position per piece.
export function packPlates(items, bed, margin = 2, gap = 5) {
  const W = bed[0] - 2 * margin, D = bed[1] - 2 * margin, plates = [];
  const order = [...items].sort((a, b) => b.size[1] - a.size[1] || b.size[0] - a.size[0]);
  const at = new Map();
  for (const it of order) {
    const [w, d] = it.size;
    let done = false;
    for (let i = 0; i < plates.length && !done; i++) {
      for (const shelf of plates[i].shelves) {
        if (shelf.x + w <= W + 1e-3 && d <= shelf.depth + 1e-3) { at.set(it.key, { plate: i, x: shelf.x + margin, y: shelf.y + margin }); shelf.x += w + gap; done = true; break; }
      }
      if (!done && plates[i].next + d <= D + 1e-3 && w <= W + 1e-3) {
        plates[i].shelves.push({ x: w + gap, y: plates[i].next, depth: d });
        at.set(it.key, { plate: i, x: margin, y: plates[i].next + margin }); plates[i].next += d + gap; done = true;
      }
    }
    if (!done) {
      plates.push({ shelves: [{ x: w + gap, y: 0, depth: d }], next: d + gap });
      at.set(it.key, { plate: plates.length - 1, x: margin, y: margin });
    }
  }
  return { count: plates.length, at };
}
