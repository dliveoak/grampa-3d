// Screw joints (called 'm4' in the code, after the first size it had): one piece is extended past the cut so it overlaps the other, and a screw and nut
// clamp the overlap. Three kinds, chosen for each spot by how thick the material is there:
//   flange  thin walls: a tab is added to the back (inside) of the wall and reaches under the next piece
//   lap     thicker walls: each piece keeps half the thickness, so nothing sticks out
//   trap    solid parts: a flap is let into the surface, and the nut slides into a slot from the cut face
//
// Everything is planned in "cut space": (u, v) across the cut, z along it, with the cut at z = 0 and the
// piece that carries the tab below it. Each screw then has its own frame: t along the wall, y straight
// out of the surface the tab is on (0 = the surface at the screw), z as before.

// All numbers here suit an M4 screw. For another size the whole joint is worked out at M4 scale and then
// enlarged or shrunk by k, which is chosen so that the screw and its nut both have enough plastic around them.
import { SCREWS } from './screws.js';

const REACH = 14;                                          // how far a tab sticks out past the cut
const WASHER = 9, Z0 = 7.5, ROOT = 10, HEAD = WASHER / 2 + 0.2;   // widest head, screw position, tab's hold on its own piece, head recess radius
const scaled = Object.fromEntries(Object.entries(SCREWS).map(([id, s]) => {
  const k = Math.max(s.nut / 7, s.thread / 4), nutHigh = s.nutHigh / k;
  return [id, { k, thread: s.thread / k, hole: (s.thread + 0.2) / k, nut: s.nut / k, nutHigh, slot: nutHigh + 0.4, pocket: Math.max(3, nutHigh - 0.2), lengths: s.lengths.map((l) => l / k), buy: s.lengths }];
}));
export const reachOf = (id) => REACH * scaled[id].k;
export const widestHead = (id) => Math.floor(WASHER * scaled[id].k * 10) / 10;
const LAP = 9, TRAP = 22;                                  // wall thickness where one kind takes over from the last
const FLAP = 7.2, RECESS = 4.2, FLOOR = 2.6;   // solid flap, head recess, least plastic under a head or nut
const TRAP_WEB = 3, TRAP_END = 4;
const ZB = [0.3, 2.5, 5, Z0, 10, 12.5, REACH + 0.3], ZA = [-0.3, -5, -ROOT];
const unit = (a, s = 1) => { const v = [0, 0, 0]; v[a] = s; return v; };
const boxesTouch = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] && b.min[i] < a.max[i]);

// Matrices between world and cut space. s = -1 when the tabs stick out towards the low side.
function frames(n, p, s, k) {
  const u = (n + 1) % 3, v = (n + 2) % 3, out = new Array(16).fill(0), back = new Array(16).fill(0);
  out[u] = k; out[4 + v] = k; out[8 + n] = s * k; out[12 + n] = p; out[15] = 1;
  back[u * 4] = 1 / k; back[v * 4 + 1] = 1 / k; back[n * 4 + 2] = s / k; back[14] = -s * p / k; back[15] = 1;
  return { u, v, out, back };
}
const near = (solid, n, p, k) => solid.trimByPlane(unit(n), p - 25 * k).trimByPlane(unit(n, -1), -(p + 25 * k));
const across = (nrm) => [nrm[1], -nrm[0]];
const siteOut = ({ w, nrm }) => { const a = across(nrm); return [a[0], a[1], 0, 0, nrm[0], nrm[1], 0, 0, 0, 0, 1, 0, w[0], w[1], 0, 1]; };
const siteBack = ({ w, nrm }) => { const a = across(nrm); return [a[0], nrm[0], 0, 0, a[1], nrm[1], 0, 0, 0, 0, 1, 0, -(a[0] * w[0] + a[1] * w[1]), -(nrm[0] * w[0] + nrm[1] * w[1]), 0, 1]; };

/* ---------- is there room for a screw here? ---------- */

// The layer of material whose upper surface is nearest to y = 0, looking along nrm through w.
function layerAt(polys, w, nrm) {
  const ys = [];
  for (const poly of polys) for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i], sa = (a[0] - w[0]) * nrm[1] - (a[1] - w[1]) * nrm[0], sb = (b[0] - w[0]) * nrm[1] - (b[1] - w[1]) * nrm[0];
    if ((sa > 0) === (sb > 0)) continue;
    const k = sa / (sa - sb); ys.push((a[0] + (b[0] - a[0]) * k - w[0]) * nrm[0] + (a[1] + (b[1] - a[1]) * k - w[1]) * nrm[1]);
  }
  if (!ys.length || ys.length % 2) return null;
  ys.sort((a, b) => a - b);
  let k = 1; for (let i = 3; i < ys.length; i += 2) if (Math.abs(ys[i]) < Math.abs(ys[k])) k = i;
  return { top: ys[k], bottom: ys[k - 1], above: ys[k + 1] ?? Infinity, below: ys[k - 2] ?? -Infinity };
}

// Measures the material around a possible screw and works out its sizes, or returns null.
function measure(ctx, w0, nrm, width) {
  const { slices, c, S } = ctx, a = across(nrm), look = (z, t, w) => layerAt(slices.get(z), [w[0] + a[0] * t, w[1] + a[1] * t], nrm);
  const first = look(Z0, 0, w0); if (!first || Math.abs(first.top) > 3) return null;
  const w = [w0[0] + nrm[0] * first.top, w0[1] + nrm[1] * first.top], T = first.top - first.bottom, at = (z, t) => look(z, t, w), e = width / 2 - 0.4;
  if (T < 1.2) return null;
  const mid = new Map(); for (const z of [...ZB, ...ZA]) { const h = at(z, 0); if (!h || Math.abs(h.top) > 8) return null; mid.set(z, h); }
  const base = { w, nrm, width, T, left: width / 2, right: width / 2 };

  if (T < LAP) {
    if (Math.abs(mid.get(10).top - mid.get(5).top) > 1.5) return null;        // too steep for the head to sit down
    const all = []; for (const z of [...ZB, ...ZA]) for (const t of [-e, 0, e]) { const h = t ? at(z, t) : mid.get(z); if (!h || Math.abs(h.top) > 4 || h.top - h.bottom < 1) return null; all.push({ z, h }); }
    // The tab must clear every part of the wall it slides past, which can leave a gap under the screw.
    if (Math.max(...ZB.filter((z) => z <= Z0).map((z) => mid.get(z).top)) > 0.9) return null;
    const seat = Math.max(...ZB.filter((z) => z < 13).map((z) => mid.get(z).top)) + c + FLOOR, F = seat + S.pocket;
    if (all.some(({ z, h }) => h.above < F + 5 || h.top > F - 2)) return null;
    // The head needs a fairly flat patch of wall, with nothing in front of it. It sits on the highest point there.
    let head = Infinity;
    for (const z of [2.5, 5, Z0, 10, 12.5]) for (const t of [-4.5, -3.5, 0, 3.5, 4.5]) {
      const h = at(z, t); if (!h || h.below > h.bottom - 30) return null;
      if (Math.hypot(z - Z0, t) < 5.1) head = Math.min(head, h.bottom);
    }
    if (head < -T - 1.2) return null;
    const lowA = Math.min(...all.filter((x) => x.z < 0).map((x) => x.h.top)), lowB = Math.min(...all.filter((x) => x.z > 0).map((x) => x.h.top));
    return { ...base, kind: 'flange', F, seat, lowA, lowB, bottom: head - 0.05, length: screwFor(S, seat - head), y0: -T - 1, y1: F + 1 };
  }

  const trap = T > TRAP, F = trap ? FLAP : T / 2, recess = Math.min(RECESS, F - FLOOR), pocket = trap ? 0 : Math.min(S.nutHigh, T - F - c - FLOOR);
  const grip = trap ? F + c + TRAP_WEB - recess : T - recess - pocket, length = screwFor(S, grip);
  const end = Math.max(TRAP_END, length - grip - S.slot + 0.8), depth = trap ? F + c + TRAP_WEB + S.slot + end + 1.6 : T;   // room for the tip of the screw
  for (const z of [...ZB, -0.3, -5]) {
    const h = mid.get(z);
    if (h.top < (z > 10 ? 2 : 3) - F || (trap ? h.bottom > -depth : Math.abs(h.bottom + T) > 3 || h.below > h.bottom - 5)) return null;
    for (const t of [-e, e]) { const g = at(z, t); if (!g || g.top < 1.5 - F || g.top > 8 || g.bottom > -F - c - 2) return null; }
  }
  for (const z of [5, Z0, 10]) for (const t of [-4.5, 0, 4.5]) { const h = at(z, t); if (!h || h.above < h.top + 30) return null; }
  // Close to an edge, run the step right out to it rather than leave a thin fin standing.
  const fin = (t) => [2.5, Z0, 12.5].some((z) => { const h = at(z, t); return !h || h.top < -F * 0.6 || h.bottom > -F; });
  if (fin(width / 2 + 2.5)) base.right += 4;
  if (fin(-width / 2 - 2.5)) base.left += 4;
  const top = Math.max(...ZB.map((z) => mid.get(z).top), 0) + 4;
  return { ...base, kind: trap ? 'trap' : 'lap', F, recess, pocket, top, end, length, y0: -depth - 1, y1: top };
}
const screwFor = (S, grip) => S.lengths.find((l) => l >= grip + S.nutHigh + 0.8 - 1e-6) ?? S.lengths.at(-1);

/* ---------- shapes for one screw, in its own frame ---------- */

// Returns the material to add to the piece with the tab, and what to cut from it and from the other piece.
function shapes(wasm, local, site, c, S) {
  const { Manifold, CrossSection } = wasm, { kind, F, T, left, right, y0, y1 } = site;
  const rect = (a, b, y, h) => CrossSection.square([b - a, h - y]).translate(a, y), slab = (cs, a, b) => cs.extrude(b - a).translate(0, 0, a);
  const post = (cs, a, b) => cs.extrude(b - a).translate(0, 0, a).rotate(-90, 0, 0).translate(0, 0, Z0);       // along y
  const hole = CrossSection.circle(S.hole / 2 + c, 32), hex = (across) => CrossSection.circle(across / 2 / Math.cos(Math.PI / 6), 6).rotate(90);
  const nut = S.nut + 1.5 * c;
  const here = local.transform(siteBack(site)).intersect(Manifold.cube([left + right + 12, y1 - y0 + 12, REACH + ROOT + 6]).translate(-left - 6, y0 - 6, -ROOT - 3));
  const largest = (solid) => solid.decompose().sort((a, b) => b.volume() - a.volume())[0];

  if (kind === 'flange') {
    // On its own side the tab fills everything between the wall and its flat back, with a sloped root.
    const wallA = here.trimByPlane([0, 0, -1], 0), wallB = here.trimByPlane([0, 0, 1], 0), y = site.lowA - 0.6;
    const root = largest(slab(rect(-left, right, y, F), -ROOT, 0).trimByPlane([0, -Math.SQRT1_2, Math.SQRT1_2], (-ROOT - 1) * Math.SQRT1_2).subtract(wallA));
    if (!root) return null;
    // Past the cut it is stepped, so each step clears all of the wall it slides past on the way in.
    let passed = null; const steps = [], cuts = [0, 2, 4, 6, 8, 10, 12, REACH];
    for (let i = 0; i + 1 < cuts.length; i++) {
      for (const z of [cuts[i] + 0.02, cuts[i] + 1, cuts[i + 1]]) { const s = wallB.slice(z); passed = passed ? passed.add(s) : s; }
      const cs = rect(-left, right, site.lowB - 0.3, F).subtract(passed.offset(c, 'Round', 2, 16)), part = cs.decompose().sort((a, b) => b.area() - a.area())[0];
      if (!part || part.area() < (left + right) * 2) return null;
      steps.push(slab(part, i ? cuts[i] : -0.5, cuts[i + 1]));
    }
    // Bite a hair into the wall: faces that only touch can come apart when the joint is scaled.
    const tab = Manifold.union([root, root.translate(0, -0.05, 0), ...steps]), bore = post(hole, site.bottom - 4, F + 2);
    if (tab.decompose().length > 1 || root.volume() < (left + right) * F * 3) return null;
    return { add: tab, own: Manifold.union([bore, post(hex(nut), site.seat, F + 2)]), other: bore, screw: [site.bottom, site.seat, 1] };
  }

  const flap = here.intersect(slab(rect(-left, right, -F, y1), 0, REACH)), whole = largest(flap);
  if (!whole || whole.volume() < flap.volume() * 0.97 || whole.volume() < (left + right) * F * REACH * 0.45) return null;
  const notch = slab(rect(-left - c, right + c, -F - c, y1 + 2), -0.01, REACH + c), head = post(CrossSection.circle(HEAD, 40), -site.recess, y1 + 4);
  if (kind === 'lap') {
    const bore = post(hole, -T - 6, y1), seat = -T + site.pocket;
    return { add: whole, own: Manifold.union([bore, head]), other: Manifold.union([notch, bore, post(hex(nut), -T - 6, seat)]), screw: [-site.recess, seat, -1] };
  }
  const seat = -F - c - TRAP_WEB, low = seat - S.slot, bore = post(hole, low - site.end, y1);
  // The slot runs from the cut face to the screw. (post() turns y into -z.)
  const path = post(hex(nut).add(CrossSection.square([nut, Z0 + 1]).translate(-nut / 2, 0)), low, seat);
  return { add: whole, own: Manifold.union([bore, head]), other: Manifold.union([notch, bore, path]), screw: [-site.recess, seat, -1] };
}

// The screw and nut themselves, only to look at.
function hardware({ Manifold, CrossSection }, [head, nut, dir], length, S) {
  const post = (r, a, b, sides = 32) => CrossSection.circle(r, sides).rotate(90).extrude(Math.abs(b - a)).translate(0, 0, Math.min(a, b)).rotate(-90, 0, 0).translate(0, 0, Z0);
  return Manifold.union([post(3.5, head - dir * 3.6, head), post(S.thread / 2, head - dir, head + dir * length), post(S.nut / 2 / Math.cos(Math.PI / 6), nut, nut + dir * S.nutHigh, 6)]);
}

/* ---------- placing screws along a cut ---------- */

export const boltPlan = (wasm, ...rest) => wasm.scope(() => {
  let best = null;
  for (const s of [1, -1]) { const plan = layBolts(wasm, ...rest, s); if (plan && (!best || plan.quality > best.quality + 0.02)) best = plan; }
  return best;
});

function context(wasm, part, n, p, s, id, clearance) {
  const S = scaled[id], { k } = S, c = clearance / k, { u, v, out, back } = frames(n, p, s, k), local = near(part.solid, n, p, k).transform(back), slices = new Map();
  for (const z of [...ZB, ...ZA]) slices.set(z, local.slice(z).simplify(0.03).toPolygons());
  return { u, v, out, local, slices, c, n, p, s, S, k };
}
function worldBox({ u, v, n, p, s, k }, { w, nrm, left, right, y0, y1 }) {
  const box = { min: [0, 0, 0], max: [0, 0, 0] }, a = across(nrm), xs = [-left - 2, right + 2].flatMap((t) => [y0, y1].map((y) => [w[0] + a[0] * t + nrm[0] * y, w[1] + a[1] * t + nrm[1] * y]));
  [u, v].forEach((a, i) => { box.min[a] = k * Math.min(...xs.map((x) => x[i])); box.max[a] = k * Math.max(...xs.map((x) => x[i])); });
  const z = [p - s * k * ROOT, p + s * k * (REACH + 2)]; box.min[n] = Math.min(...z); box.max[n] = Math.max(...z); return box;
}
const sound = (wasm, ctx, part, site) => !part.keep.some((k) => boxesTouch(k, worldBox(ctx, site))) && wasm.scope(() => {
  const x = shapes(wasm, ctx.local, site, ctx.c, ctx.S); if (!x) return false;
  // Trim or a ledge may still be in the way of the screw head or nut.
  const here = ctx.local.transform(siteBack(site)), metal = hardware(wasm, x.screw, site.length, ctx.S);
  return metal.intersect(here).subtract(x.own.add(x.other)).volume() < 0.1;
});

// Would these screws also work in a part's mirror twin?
export const boltsHold = (wasm, part, n, p, plan, opts) => wasm.scope(() => {
  const ctx = context(wasm, part, n, p, plan.s, plan.screw, opts.clearance);
  return plan.sites.every((x) => { const m = measure(ctx, x.w, x.nrm, x.width); return m && m.kind === x.kind && Math.abs(m.T - x.T) < 0.3 && Math.abs(m.F - x.F) < 0.3 && sound(wasm, ctx, part, x); });
});

function layBolts(wasm, part, n, p, opts, s) {
  const ctx = context(wasm, part, n, p, s, opts.screw, opts.clearance), { u, v, slices, k } = ctx, polys = slices.get(Z0), { min, max } = part.bounds;
  if ([-0.3, 0.3, Z0].some((z) => !slices.get(z).length)) return null;
  const isInside = (q, z) => { const x = [0, 0, 0]; x[u] = q[0] * k; x[v] = q[1] * k; x[n] = p + s * z * k; if (part.flip) x[part.flip.axis] = 2 * part.flip.at - x[part.flip.axis]; return opts.isInside(x); };
  const middle = [(min[u] + max[u]) / 2 / k, (min[v] + max[v]) / 2 / k], centre = part.sym ? part.sym.at / k : 0, up = [u, v].indexOf(2);
  // Tabs belong on the inside of a shell or the underside of a sheet, and screw heads on the outside.
  const rightWay = ({ kind, w, nrm, T }) => {
    const over = isInside([w[0] + nrm[0] * 3, w[1] + nrm[1] * 3], Z0), under = isInside([w[0] - nrm[0] * (T + 3), w[1] - nrm[1] * (T + 3)], Z0);
    if (kind !== 'flange') return !over;
    if (over !== under) return over;
    if (up >= 0 && Math.abs(nrm[up]) > 0.3) return nrm[up] < 0;
    const inward = (middle[0] - w[0]) * nrm[0] + (middle[1] - w[1]) * nrm[1];
    return Math.abs(inward) > T ? inward > 0 : nrm[0] + nrm[1] > 0;
  };
  const side = part.sym ? [u, v].indexOf(part.sym.axis) : -1, sites = [];
  const corners = ({ w, nrm, left, right, y0, y1 }) => { const a = across(nrm), g = 1.5, c = (t, y) => [w[0] + a[0] * t + nrm[0] * y, w[1] + a[1] * t + nrm[1] * y]; return [c(-left - g, y0 - g), c(right + g, y0 - g), c(right + g, y1 + g), c(-left - g, y1 + g)]; };
  const apart = (a, b) => {                                 // two rectangles are clear of each other if a line fits between them
    const A = corners(a), B = corners(b);
    return [a, b].some(({ nrm }) => [nrm, across(nrm)].some((d) => { const f = (q) => q[0] * d[0] + q[1] * d[1], x = A.map(f), y = B.map(f); return Math.max(...x) < Math.min(...y) || Math.max(...y) < Math.min(...x); }));
  };
  const gap = (w) => Math.min(Infinity, ...sites.map((o) => Math.hypot(o.w[0] - w[0], o.w[1] - w[1])));
  const put = (site) => { if (!sites.every((o) => apart(o, site)) || !sound(wasm, ctx, part, site)) return false; sites.push({ ...site, box: worldBox(ctx, site) }); return true; };
  let reachable = 0;
  for (const width of [16, 12.6]) {
    const found = [];
    // Walk the outline. Material is on the left, so the open side is to the right.
    for (const poly of polys) for (let i = 0, skip = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1e-6) continue;
      const nrm = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
      for (; skip < len; skip += 4) {
        const w = [a[0] + (b[0] - a[0]) * skip / len, a[1] + (b[1] - a[1]) * skip / len], m = measure(ctx, w, nrm, width);
        if (m && rightWay(m)) found.push(m);
      }
      skip -= len;
    }
    reachable = Math.max(reachable, found.length * 4);
    const want = Math.min(8, Math.max(2, Math.round(found.length * 4 / 45)));
    const mid = side >= 0 ? null : found.reduce((m, x) => [m[0] + x.w[0] / found.length, m[1] + x.w[1] / found.length], [0, 0]);
    for (let tries = 0; tries < want * 8 && sites.length < want && found.length; tries++) {
      let bi = 0, bd = -1;
      found.forEach((x, i) => { const d = sites.length ? gap(x.w) : mid ? Math.hypot(x.w[0] - mid[0], x.w[1] - mid[1]) : Math.abs(x.w[side] - centre); if (d > bd) { bd = d; bi = i; } });
      const [site] = found.splice(bi, 1); if (sites.length && bd < width * 1.5) break;
      if (side < 0) { put(site); continue; }
      // In a part that mirrors onto itself, screws go in as matching pairs or dead centre.
      const at = centre, off = Math.abs(site.w[side] - at);
      if (off < width) {
        if (Math.abs(site.nrm[side]) > 0.3) { if (off < site.T + 1) put(site); continue; }
        const w = [...site.w], nrm = [0, 0]; w[side] = at; nrm[1 - side] = Math.sign(site.nrm[1 - side]);
        const m = measure(ctx, w, nrm, width); if (m) put(m); continue;
      }
      const w = [...site.w], nrm = [...site.nrm]; w[side] = 2 * at - w[side]; nrm[side] = -nrm[side];
      const twin = measure(ctx, w, nrm, width); if (!twin || twin.kind !== site.kind) continue;
      if (put(site) && !put(twin)) sites.pop();
    }
    if (sites.length >= 2) break;
  }
  if (!sites.length) return null;
  const plan = { type: 'm4', screw: opts.screw, reach: REACH * k, s, sites, quality: Math.min(1, sites.length / Math.max(2, reachable / 90)) * (sites.length > 1 ? 1 : 0.55) };
  // A step near an odd-shaped edge can cut a scrap loose. Leave out any screw that does.
  const count = (list) => wasm.scope(() => { const r = cutBolts(wasm, part, n, p, { ...plan, sites: list }, opts.clearance, () => part.solid.splitByPlane(unit(n), p)); return r ? [r.owner, r.other].reduce((k, x) => k + x.decompose().filter((b) => b.volume() > 0.05).length, 0) : Infinity; });
  const plain = count([]);
  if (count(sites) > plain) plan.sites = sites.filter((x) => count([x]) <= plain);
  return plan.sites.length ? plan : null;
}

// Makes the cut. `split` returns [high, low] halves; the result's owner is always the low side.
export function cutBolts(wasm, part, n, p, plan, clearance, split) {
  const { Manifold } = wasm, S = scaled[plan.screw], c = clearance / S.k, { out, back } = frames(n, p, plan.s, S.k), local = near(part.solid, n, p, S.k).transform(back), [high, low] = split();
  let own = plan.s > 0 ? low : high, other = plan.s > 0 ? high : low;
  const adds = [], cutOwn = [], cutOther = [], pins = [];
  for (const site of plan.sites) {
    const x = shapes(wasm, local, site, c, S); if (!x) return null;
    const place = (m) => m.transform(siteOut(site)).transform(out);
    adds.push(place(x.add)); cutOwn.push(place(x.own)); cutOther.push(place(x.other));
    const dir = [0, 0, 0]; dir[(n + 1) % 3] = site.nrm[0] * x.screw[2]; dir[(n + 2) % 3] = site.nrm[1] * x.screw[2];
    pins.push({ solid: place(hardware(wasm, x.screw, site.length, S)), screw: S.buy[S.lengths.indexOf(site.length)], dir });
  }
  if (plan.sites.length) { own = Manifold.union([own, ...adds]).subtract(Manifold.union(cutOwn)); other = other.subtract(Manifold.union(cutOther)); }
  return { owner: plan.s > 0 ? own : other, other: plan.s > 0 ? other : own, keep: plan.sites.map((x) => x.box), pins, slide: n };
}
