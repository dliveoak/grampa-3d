// 1961 Ford Falcon two-door sedan body shell, modelled from period dimensions
// (181 in long, 70 in wide, 54.5 in high, 109.5 in wheelbase) and photographs.
// Drawn at 1/10 scale in mm. Front is +X. z = 0 is the sill, about 20 mm above the road.
import { curve } from './rcbody.js';

export const FALCON_PARAMS = {
  length: ['Length', 460], width: ['Width', 178], height: ['Height', 118], wall: ['Wall', 3],
  open: ['Cut out windows', true], trim: ['Side trim', true],
};

// A closed solid from a grid of rings. rings[i] is a list of [x, y, z] running around the section.
function solidFrom({ Manifold, Mesh }, rings) {
  const pos = [], tri = [], m = rings[0].length, n = rings.length;
  for (const r of rings) for (const p of r) pos.push(...p);
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m; j++) {
    const a = i * m + j, b = i * m + (j + 1) % m, c = a + m, d = b + m;
    tri.push(a, b, d, a, d, c);
  }
  for (const i of [0, n - 1]) {
    const c = pos.length / 3, mid = [0, 0, 0];
    for (const p of rings[i]) for (let k = 0; k < 3; k++) mid[k] += p[k] / m;
    pos.push(...mid);
    for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m; i ? tri.push(c, a, b) : tri.push(c, b, a); }
  }
  const make = () => Manifold.ofMesh(new Mesh({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(tri) }));
  const s = make(); if (s.volume() > 0) return s;
  for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  return make();
}

// Moves every grid point along its surface normal: o > 0 goes inwards. The open bottom is extended by `drop`.
function offsetRings(rings, o, drop) {
  const n = rings.length, m = rings[0].length, sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  return rings.map((r, i) => {
    const out = r.map((p, j) => {
      const du = sub(rings[Math.min(n - 1, i + 1)][j], rings[Math.max(0, i - 1)][j]);
      const dv = sub(r[Math.min(m - 1, j + 1)], r[Math.max(0, j - 1)]);
      let v = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]];
      const l = Math.hypot(...v) || 1, c = [0, 0, 20], out = v[1] * (p[1] - c[1]) + v[2] * (p[2] - c[2]) > 0 ? 1 : -1;
      v = v.map((x) => x / l * out);
      return [p[0] - v[0] * o, p[1] - v[1] * o, p[2] - v[2] * o];
    });
    if (!drop) return out;
    const a = out[0], b = out[m - 1];
    return [[a[0], a[1], a[2] - drop], ...out, [b[0], b[1], b[2] - drop]];
  });
}

// Smooth curve through points (centripetal-ish Catmull-Rom), k samples per span.
function smooth(pts, k) {
  const out = [], at = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i < pts.length - 1; i++) for (let s = 0; s < k; s++) {
    const t = s / k, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    out.push([0, 1].map((q) => {
      const m1 = (c[q] - a[q]) * 0.4, m2 = (d[q] - b[q]) * 0.4;
      return (2 * t ** 3 - 3 * t ** 2 + 1) * b[q] + (t ** 3 - 2 * t ** 2 + t) * m1 + (3 * t ** 2 - 2 * t ** 3) * c[q] + (t ** 3 - t ** 2) * m2;
    }));
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function buildFalcon(wasm, params = {}) {
  const { Manifold, CrossSection } = wasm;
  const P = Object.fromEntries(Object.entries(FALCON_PARAMS).map(([k, v]) => [k, params[k] ?? v[1]]));
  if (P.length < 180 || P.width < 70 || P.height < 45) throw new Error('That is too small for this body shape (minimum 180 × 70 × 45 mm).');
  if (P.wall < 1 || P.wall > 8) throw new Error('Wall thickness must be between 1 and 8 mm.');
  const kx = P.length / 460, ky = P.width / 178, kz = P.height / 118, t = P.wall;
  const S = ([x, y, z]) => [x * kx, y * ky, z * kz];

  /* ---- lower body ---- */
  const E = 222;
  const wide = curve([[-222, 78], [-214, 83], [-195, 86.5], [-120, 88.5], [0, 89], [120, 88.5], [190, 86.5], [212, 83], [222, 77]]);
  const crest = curve([[-222, 57], [-217, 62], [-200, 65], [-120, 67], [0, 67.5], [80, 66.5], [150, 63], [200, 58], [214, 54], [222, 48]]);   // fender tops
  const centre = curve([[-222, 53], [-217, 59.5], [-200, 63.5], [-120, 67.5], [0, 68], [80, 68.5], [150, 66], [200, 60.5], [214, 56], [222, 48.5]]);  // bonnet and boot
  const shoulder = curve([[-222, 53], [-200, 58], [-100, 61.5], [60, 60.5], [150, 57], [200, 51], [222, 44]]);
  const section = (x) => {
    const w = wide(x), f = crest(x), c = centre(x), s = shoulder(x);
    const half = [[w * 0.93, 0], [w * 0.955, 8], [w * 0.972, 20], [w * 0.985, 30], [w * 0.968, 36], [w * 0.972, s * 0.8], [w, s - 1.5], [w * 0.988, s + (f - s) * 0.6], [w * 0.945, f - 0.3],
      [w * 0.88, f - 0.4], [w * 0.78, Math.min(f, c) - 1.6], [w * 0.62, c - 1.1], [w * 0.36, c - 0.2], [0, c]];
    const h = smooth(half, 4);
    return [...h, ...h.slice(0, -1).reverse().map(([y, z]) => [-y, z])];
  };
  const xs = []; for (let i = 0; i <= 110; i++) { const u = i / 55 - 1; xs.push(E * Math.sign(u) * (1 - (1 - Math.abs(u)) ** 1.25)); }
  const lowRings = xs.map((x) => section(x).map(([y, z]) => S([x, y, z])));
  const low = (o, drop = 0) => {
    const s = solidFrom(wasm, o || drop ? offsetRings(lowRings, o, drop) : lowRings);
    return o > 0 ? s.trimByPlane([1, 0, 0], -E * kx + o).trimByPlane([-1, 0, 0], -E * kx + o) : s;
  };

  /* ---- cabin ---- */
  const roof = curve([[-132, 50], [-124, 60], [-116, 72], [-104, 92], [-94, 106], [-86, 113], [-74, 116.5], [-40, 118], [0, 117.6], [18, 115.5], [28, 111], [40, 96], [54, 79], [66, 65], [76, 52]]);
  const foot = curve([[-132, 68], [-100, 75], [-40, 77.5], [30, 77.5], [76, 70]]);
  const upRings = [];
  for (let i = 0; i <= 90; i++) {
    const x = -132 + 208 * i / 90, z0 = 44, h = roof(x) - z0, w = foot(x), ring = [];
    for (let j = 0; j <= 56; j++) {
      const a = Math.PI * j / 56, c = Math.cos(a), k = Math.max(0, Math.sin(a)) ** (2 / 5.5), y = Math.sign(c) * Math.abs(c) ** (2 / 5.5) * w * (1 - 0.2 * k * h / 74);
      // Bow the windscreen and rear glass outwards, as on the real car.
      const bow = (x > 0 ? 1 : -1) * 9 * Math.min(1, Math.max(0, (Math.abs(x + 28) - 40) / 50)) * (1 - (y / w) ** 2);
      ring.push(S([x + bow, y, z0 + h * k]));
    }
    upRings.push(ring);
  }
  const up = (o, drop = 0) => solidFrom(wasm, o || drop ? offsetRings(upRings, o, drop) : upRings);

  /* ---- drawing helpers, all in 1/10-scale coordinates ---- */
  const box = (x0, x1, y0, y1, z0, z1) => Manifold.cube([(x1 - x0) * kx, (y1 - y0) * ky, (z1 - z0) * kz]).translate(x0 * kx, y0 * ky, z0 * kz);
  const shape = (pts) => { let a = 0; pts.forEach(([x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; a += x * v - u * y; }); return CrossSection.ofPolygons([a > 0 ? pts : [...pts].reverse()], 'NonZero'); };
  const round = (cs, r) => cs.offset(-r, 'Round', 2, 24).offset(r, 'Round', 2, 24);
  const sideways = (cs) => cs.extrude(400 * ky).rotate(90, 0, 0).translate(0, 200 * ky, 0);        // (x, z) through the width
  const frontways = (cs, x0, x1) => cs.extrude((x1 - x0) * kx).transform([0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, x0 * kx, 0, 0, 1]);   // (y, z) along the length
  const XZ = (pts) => pts.map(([x, z]) => [x * kx, z * kz]), YZ = (pts) => pts.map(([y, z]) => [y * ky, z * kz]), XY = (pts) => pts.map(([x, y]) => [x * kx, y * ky]);
  const line = (pts, g, closed) => {
    const out = [], dot = CrossSection.circle(g, 10);
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) out.push(CrossSection.hull([dot.translate(pts[i]), dot.translate(pts[(i + 1) % pts.length])]));
    return CrossSection.union(out);
  };
  const rod = (r, x0, x1, y, z, r2 = r) => Manifold.cylinder(Math.abs(x1 - x0) * kx, r * kz, r2 * kz, 48).rotate(0, x1 > x0 ? 90 : -90, 0).translate(x0 * kx, y * ky, z * kz);
  const both = (make) => Manifold.union([make(1), make(-1)]);

  const outL = low(0), outU = up(0), skin = Math.min(0.9, t * 0.32);
  let body = outL.add(outU);

  /* ---- side trim: upper spear loops round behind the headlight into the lower one ---- */
  if (P.trim) {
    const proud = low(-0.9).subtract(box(-300, 300, -76, 76, -10, 200));
    const upper = smooth(XZ([[-213, 56.5], [-160, 59.5], [-60, 62], [60, 61], [130, 58], [170, 54.5], [192, 49], [202, 42.5], [200, 36], [190, 32], [178, 31]]), 8);
    const lower = XZ([[118, 32.5], [0, 31.5], [-216, 30]]);
    body = body.add(sideways(CrossSection.union([line(upper, 0.9), line(lower, 0.8)])).intersect(proud));
  }

  /* ---- bumpers ---- */
  const ends = (front) => {
    const plan = shape(XY([...xs.map((x) => [x, wide(x) * 0.96]), ...[...xs].reverse().map((x) => [x, -wide(x) * 0.96])]));
    const zone = (front ? CrossSection.square([60 * kx, 400]).translate(196 * kx, -200) : CrossSection.square([60 * kx, 400]).translate(-252 * kx, -200));
    const [z0, z1] = front ? [5, 18] : [8, 20], layer = (o, a, b) => plan.offset(o, 'Round', 2, 48).intersect(zone).extrude((b - a) * kz).translate(0, 0, a * kz);
    const m = 8 * kx, h = z1 - z0;
    return Manifold.union([layer(m - 2, z0, z1), layer(m - 0.8, z0 + h * 0.12, z1 - h * 0.12), layer(m, z0 + h * 0.28, z1 - h * 0.28)]);
  };
  const overriders = Manifold.union([both((s) => box(224, 231, s * 38 - 2.5, s * 38 + 2.5, 3.5, 19.5)), both((s) => box(-231, -224, s * 40 - 2.5, s * 40 + 2.5, 6.5, 21.5))]);
  body = body.add(ends(true)).add(ends(false)).add(overriders);

  /* ---- grille: a convex panel of fine horizontal bars between the headlights ---- */
  const arcPts = []; for (let i = 0; i <= 16; i++) { const a = -1 + i / 8; arcPts.push([222 + 3.2 * (1 - a * a), 33.5 + 11 * a]); }
  const panel = (inset) => shape(XZ([[216, 22.5], ...arcPts.map(([x, z]) => [x - inset, z]), [216, 44.5]])).extrude(100 * ky).rotate(90, 0, 0).translate(0, 50 * ky, 0);
  const slots = [];
  for (let z = 24.6; z < 43; z += 2.6) slots.push(box(215, 235, -48, 48, z, z + 1.3));
  const posts = [-24, 0, 24].map((y) => box(215, 235, y - 0.8, y + 0.8, 20, 48));
  const bars = Manifold.union(slots).subtract(Manifold.union(posts));
  body = body.add(panel(0)).subtract(bars.intersect(panel(-1)).subtract(panel(1.3)));

  /* ---- lights ---- */
  const lamp = (dir, y, z, r, proud) => {
    const x = dir * 222, front = x + dir * proud;
    const bezel = rod(r, dir * 208, front, y, z).add(rod(r, front, front + dir * 0.8, y, z, r - 0.9));
    const dish = rod(r - 2.2, front - dir * 1.6, front + dir * 4, y, z);
    const lens = Manifold.sphere(1, 48).scale([2.6 * kx, (r - 3) * kz, (r - 3) * kz]).translate((front - dir * 1.8) * kx, y * ky, z * kz);
    return bezel.subtract(dish).add(lens);
  };
  body = Manifold.union([body, both((s) => lamp(1, s * 62, 34, 11, 2.5)), both((s) => lamp(-1, s * 64, 40, 12, 2.5)),
    both((s) => rod(4, -224, -226.6, s * 64, 40, 3)),                                     // reversing-light centres
    rod(5.5, -210, -224.5, 0, 40), rod(3.2, -224, -226, 0, 40, 2.4), box(-223.4, -215, -17, 17, 38.8, 41.2),   // fuel cap emblem
    both((s) => box(-46, -35, Math.min(s * 86, s * 91), Math.max(s * 86, s * 91), 56.8, 58.6)),  // door handles
  ]);

  /* ---- panel gaps ---- */
  const g = Math.max(0.45, 0.5 * kx);
  const doors = sideways(line(XZ([[60, 66], [62, 40], [60, 7], [-50, 7], [-53, 30], [-53, 66]]), g)).subtract(box(-300, 300, -66, 66, -10, 200));
  const lids = CrossSection.union([
    line(XY([[89, 60], [150, 60], [206, 58], [213, 52], [213, -52], [206, -58], [150, -60], [89, -60]]), g, true),
    line(XY([[-145, 55], [-211, 55], [-211, -55], [-145, -55]]), g, true),
  ]).extrude(200).translate(0, 0, 47 * kz);
  // Groove floors are the body itself, nudged down or inwards, so the depth never wanders.
  body = body.subtract(lids.subtract(outL.translate(0, 0, -skin))).subtract(doors.subtract(outL.scale([1, 1 - skin / (88 * ky), 1])));

  /* ---- glass ---- */
  const sideGlass = [[[51, 71], [32, 94.5], [32, 71]], [[29, 71], [29, 98], [23.5, 104.5], [18, 106.5], [-49, 107.5], [-49, 71]], [[-54, 71], [-54, 107.5], [-74, 106.5], [-80, 102.5], [-98, 73], [-96, 71]]]
    .map((p, i) => round(shape(XZ(p)), i ? 2 : 0.8));
  const faceGlass = round(shape(YZ([[-61, 71.5], [61, 71.5], [50.5, 105.5], [-50.5, 105.5]])), 5);
  const glass = Manifold.union([
    sideways(CrossSection.union(sideGlass)).subtract(box(-300, 300, -44, 44, 0, 200)),
    frontways(faceGlass, 20, 110), frontways(faceGlass, -160, -78),
  ]);
  body = body.subtract(P.open ? glass : glass.intersect(outU.trimByPlane([0, 0, 1], 69.5 * kz).subtract(up(skin))));

  /* ---- hollow it out, then add the inner lip ---- */
  body = body.subtract(low(t, 12).add(up(t, 24 * kz)));
  const sill = outL.slice(0.5);
  body = body.add(sill.subtract(sill.offset(-(13 * ky + t), 'Round', 2, 32)).extrude(t));

  /* ---- wheel openings: round at the front, lower and flatter behind ---- */
  const arch = (x, r, top, grow) => { const c = CrossSection.circle(r + grow, 96), zc = 3; return c.scale([kx, (top + grow - zc) / (r + grow) * kz]).translate(x * kx, zc * kz); };
  const wheel = [[154, 37, 47], [-124, 37, 28.5]];
  const lips = sideways(CrossSection.union(wheel.map((w) => arch(...w, 2)))).intersect(low(-1.1).subtract(low(t, 12))).trimByPlane([0, 0, 1], 0);
  const cuts = sideways(CrossSection.union(wheel.map((w) => arch(...w, 0)))).subtract(box(-300, 300, -56, 56, -50, 300));
  const mounts = []; for (const x of [-170, 120]) for (const y of [-36, 36]) mounts.push(Manifold.cylinder(200, 3, 3, 32).translate(x * kx, y * ky, 30 * kz));
  body = body.add(lips).subtract(cuts).subtract(Manifold.union(mounts));
  return body.decompose().sort((a, b) => b.volume() - a.volume())[0];
}
