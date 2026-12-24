// Original figurines. The soft ones are sculpted as distance fields: simple blobs, limbs and dishes
// blended together, then turned into a solid. The robot and rocket are built from hard shapes.
// All are drawn about 100 units tall, facing -Y, standing on z = 0, then scaled to the chosen height.

import { castle, train, ship, ufo } from './scenes.js';
/* ---- sculpting tools: every function returns a distance, negative inside ---- */
const { hypot, abs, max, min, sin, cos, atan2, PI } = Math;
const ball = (x, y, z, cx, cy, cz, r) => hypot(x - cx, y - cy, z - cz) - r;
const egg = (x, y, z, cx, cy, cz, a, b, c) => {
  const px = x - cx, py = y - cy, pz = z - cz, k = hypot(px / a, py / b, pz / c);
  if (k < 1e-6) return -min(a, b, c);
  return k * (k - 1) / hypot(px / (a * a), py / (b * b), pz / (c * c));
};
// A limb from A to B, r1 thick at A and r2 at B.
const limb = (x, y, z, ax, ay, az, bx, by, bz, r1, r2) => {
  const ex = bx - ax, ey = by - ay, ez = bz - az, px = x - ax, py = y - ay, pz = z - az;
  const t = max(0, min(1, (px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez)));
  return hypot(px - ex * t, py - ey * t, pz - ez * t) - (r1 + (r2 - r1) * t);
};
const chain = (x, y, z, pts, k) => {       // pts: [x, y, z, r]
  let d = 1e9;
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], e = limb(x, y, z, a[0], a[1], a[2], b[0], b[1], b[2], a[3], b[3]); d = k ? blend(d, e, k) : min(d, e); }
  return d;
};
const block = (x, y, z, cx, cy, cz, a, b, c, r) => {
  const qx = abs(x - cx) - a + r, qy = abs(y - cy) - b + r, qz = abs(z - cz) - c + r;
  return hypot(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
};
const disc = (x, y, z, cz, r, h, e = 1) => { const a = hypot(x, y) - r + e, b = abs(z - cz) - h + e; return hypot(max(a, 0), max(b, 0)) + min(max(a, b), 0) - e; };
const hoop = (x, y, z, cx, cy, cz, R, r) => hypot(hypot(x - cx, z - cz) - R, y - cy) - r;      // ring facing the viewer
const belt = (x, y, z, cy, cz, R, r) => hypot(hypot(x, y - cy) - R, z - cz) - r;               // ring lying flat
const blend = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };
// Plain union with a small fillet, so joins come out as clean valleys instead of ragged edges.
const join = (d, a, b, c, e, f) => {
  d = blend(d, a, 1.8);
  if (b !== undefined) d = blend(d, b, 1.8); if (c !== undefined) d = blend(d, c, 1.8);
  if (e !== undefined) d = blend(d, e, 1.8); if (f !== undefined) d = blend(d, f, 1.8);
  return d;
};
const carve = (a, b, k) => -blend(-a, b, k);                                                    // a with b scooped out
// Signed distance to a flat polygon in the (x, z) plane.
const flat = (x, z, pts) => {
  let d = Infinity, s = 1;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[j], ex = bx - ax, ez = bz - az, wx = x - ax, wz = z - az, t = max(0, min(1, (wx * ex + wz * ez) / (ex * ex + ez * ez)));
    d = min(d, hypot(wx - ex * t, wz - ez * t)); const a = z >= az, b = z < bz, c = ex * wz > ez * wx; if ((a && b && c) || (!a && !b && !c)) s = -s;
  }
  return s * d;
};
const smile = (x, y, z, cx, cy, cz, R, r) => (z > cz - R * 0.25 ? hypot(abs(x - cx) - R * 0.968, y - cy, z - cz + R * 0.25) - r : hoop(x, y, z, cx, cy, cz, R, r));

const SOFT = {
  gnome: { box: [-36, -36, 36, 26, 106], f(x, y, z) {
    const X = abs(x);
    let d = egg(x, y, z, 0, 0, 27, 24, 20, 29);                                                    // coat
    d = blend(d, egg(X, y, z, 11, -11, 5, 10, 15, 8), 3);                                         // boots
    const strap = max(egg(x, y, z, 0, 0, 27, 25.6, 21.6, 30.6), abs(z - 25) - 3.2);
    d = join(d, strap, max(block(x, y, z, 0, -21.5, 25, 6, 3, 5.5, 1), -block(x, y, z, 0, -25, 25, 3.4, 2.6, 3, 0.6)));  // belt and buckle
    d = blend(d, limb(X, y, z, 19, 0, 45, 27, -9, 32, 7.5, 6.5), 3);
    d = blend(d, limb(X, y, z, 27, -9, 32, 20, -21, 34, 6.5, 5.5), 2);                            // arms
    d = join(d, ball(X, y, z, 17.5, -23.5, 35, 5.2));
    let h = ball(x, y, z, 0, -1, 59, 15.5);
    const wave = 0.8 * sin(x * 0.95 + sin(z * 0.22) * 2.2);
    let beard = chain(x, y, z, [[0, -8, 53, 13], [0, -16, 40, 9.5], [0, -19.5, 29, 4]], 5) + wave * min(1, max(0, (60 - z) / 8));
    beard = max(beard, z - 58);
    h = blend(h, beard, 1.5);
    h = join(h, limb(X, y, z, 1.5, -19, 56.5, 10, -16, 53, 3.6, 1.6));                             // moustache
    h = join(h, ball(x, y, z, 0, -18.5, 60.5, 4.6), ball(X, y, z, 6.2, -14.8, 64, 2));             // nose, eyes
    h = join(h, limb(X, y, z, 3.5, -16.2, 67.6, 9.5, -13.8, 68, 1.5, 1.2), egg(X, y, z, 15.3, -1, 59, 3, 3, 5));
    const hat = chain(x, y, z, [[0, 0, 71, 15.5], [0, 1, 83, 9.5], [2, 3, 94, 4.8], [5, 5, 102, 2.4]], 6);
    h = join(h, max(hat, 67 - z), belt(x, y, z, -0.5, 68.5, 14.6, 3));
    return blend(d, h, 1.5);
  } },

  astronaut: { box: [-42, -26, 39, 30, 108], f(x, y, z) {
    const X = abs(x);
    let d = block(x, y, z, 0, 0, 45, 16.5, 11, 17, 8);
    d = blend(d, block(x, y, z, 0, 0, 29, 14, 10, 6, 5), 4);
    d = blend(d, limb(X, y, z, 8.5, 0, 27, 10, 0, 10, 8.6, 8), 3);
    d = join(d, blend(egg(X, y, z, 10.5, -4, 6, 9.5, 14, 7.5), max(hypot(X - 10, y) - 9, abs(z - 10) - 3), 2));     // moon boots
    d = join(d, belt(X - 10, y, z, 0, 15.5, 8, 1.6), belt(X - 9.4, y, z, 0, 21, 8.2, 1.5));
    d = join(d, blend(limb(x, y, z, 17, 0, 55, 29, -2, 44, 7.5, 6.8), limb(x, y, z, 29, -2, 44, 24, -13, 35, 6.8, 6), 2), ball(x, y, z, 23, -15.5, 33.5, 6.4));
    d = join(d, blend(limb(x, y, z, -17, 0, 55, -30, -2, 62, 7.5, 6.8), limb(x, y, z, -30, -2, 62, -33, -5, 78, 6.8, 6), 2));    // waving arm
    d = join(d, ball(x, y, z, -33.3, -5.5, 81, 6.2), limb(x, y, z, -36, -6, 85, -37, -6.5, 91, 2.6, 2.3), limb(x, y, z, -32, -6, 86, -31.5, -6.5, 93, 2.6, 2.3), limb(x, y, z, -29, -5.5, 82, -25.5, -6.5, 86, 2.6, 2.3));
    d = join(d, block(x, y, z, 0, 15, 48, 14, 8, 18, 3.5), limb(X, y, z, 7, 21, 36, 7, 21, 60, 4.6, 4.6));                     // life-support pack
    d = join(d, block(x, y, z, 0, -11, 44, 9, 3.2, 6.5, 1), ball(x, y, z, -5, -14.2, 46.5, 1.7), ball(x, y, z, 0, -14.2, 46.5, 1.7), block(x, y, z, 5, -14, 45, 2, 1.2, 3.5, 0.4), block(x, y, z, -2.5, -14, 41, 4.5, 1, 1.2, 0.4));
    d = join(d, limb(x, y, z, 7, -12, 40, 16, 8, 38, 1.8, 1.8));
    let h = ball(x, y, z, 0, 0, 80, 19.5);
    h = carve(h, egg(x, y, z, 0, -19, 81, 13.5, 8, 11), 1.5);
    h = join(h, egg(x, y, z, 0, -6.5, 81, 13.2, 11.5, 10.6), belt(x, y, z, 0, 63, 13, 3), ball(X, y, z, 19.5, 0, 80, 4.5));
    h = join(h, limb(x, y, z, 14, 5, 94, 15.5, 5, 103, 1.6, 1.4), ball(x, y, z, 15.5, 5, 104, 2.4));
    return join(d, h);
  } },

  dinosaur: { box: [-32, -64, 34, 92, 106], f(x, y, z) {
    const X = abs(x);
    let d = egg(x, y, z, 0, 4, 34, 18, 29, 19);
    d = blend(d, chain(x, y, z, [[0, -16, 40, 12.5], [0, -30, 56, 9], [0, -36, 74, 7], [0, -40, 88, 6.4]], 6), 9);
    d = blend(d, chain(x, y, z, [[0, 26, 33, 13], [2, 46, 20, 8.5], [8, 64, 9, 5], [17, 76, 4.5, 3.2], [26, 80, 4, 2]], 6), 9);
    d = blend(d, limb(X, y, z, 11.5, -10, 28, 13, -12, 5, 8.6, 7.4), 5);
    d = blend(d, limb(X, y, z, 12, 20, 28, 13.5, 20, 5, 9.6, 7.8), 5);
    d = blend(d, max(hypot(X - 13, y + 12.5) - 8.6, z - 3.5), 2); d = blend(d, max(hypot(X - 13.5, y - 19.5) - 9, z - 3.5), 2);
    for (const a of [-0.7, 0, 0.7]) { d = join(d, egg(X, y, z, 13 + 7.6 * sin(a), -12.5 - 7.6 * cos(a), 2.4, 2.3, 2.3, 2.6), egg(X, y, z, 13.5 + 8 * sin(a), 19.5 - 8 * cos(a), 2.4, 2.4, 2.4, 2.6)); }
    let h = blend(egg(x, y, z, 0, -42, 93, 8.4, 10, 8.2), egg(x, y, z, 0, -51, 90, 7, 9, 5.8), 5);
    h = carve(h, smile(x, y, z, 0, -58.5, 92, 5.2, 0.9), 0.8);
    h = carve(h, ball(X, y, z, 2.3, -60, 93.2, 0.9), 0.6);
    h = join(h, ball(X, y, z, 7, -46, 96.5, 2.4));
    d = blend(d, h, 4);
    // A row of rounded plates down the spine.
    const spine = [[-41, 101.5, 3], [-33, 91, 3.6], [-28, 78, 4], [-24, 66, 4.6], [-14, 56, 5.2], [-2, 53.5, 5.8], [11, 52, 5.8], [24, 47, 5.2], [36, 36, 4.4], [47, 27, 3.6], [57, 18, 2.8]];
    for (const [sy, sz, r] of spine) d = blend(d, egg(x - (sy > 40 ? (sy - 40) * 0.25 : 0), y, z, 0, sy, sz, 2.2, r, r * 1.15), 1.2);
    return d;
  } },

  cat: { box: [-34, -32, 36, 34, 100], f(x, y, z) {
    const X = abs(x);
    let d = chain(x, y, z, [[0, 7, 17, 19.5], [0, 2, 34, 15], [0, -2, 50, 10.5]], 8);
    d = blend(d, egg(X, y, z, 14, 5, 14, 9, 15, 13.5), 5);
    d = blend(d, limb(X, y, z, 6.5, -8, 40, 7, -15, 5, 6, 5), 4);
    d = blend(d, egg(X, y, z, 7.2, -18.5, 3.6, 5.6, 7.5, 4.4), 2); d = blend(d, egg(X, y, z, 16.5, -9.5, 3.4, 5.4, 8, 4.2), 2);
    for (const o of [-1.8, 1.8]) d = carve(d, limb(X, y, z, 7.2 + o, -27, 3, 7.2 + o, -23.8, 5.5, 0.6, 0.5), 0.8);
    d = blend(d, chain(x, y, z, [[8, 24, 6, 5.5], [22, 20, 5.2, 5], [28, 6, 5, 4.7], [27, -10, 5, 4.4], [18, -19, 5, 4], [13, -23, 6, 3.4]], 3), 2);
    let h = egg(x, y, z, 0, -5, 68, 18, 15, 14.5);
    h = blend(h, egg(X, y, z, 9, -8, 62.5, 8, 8, 7), 5);
    const ear = limb(X, y, z, 10.5, -3, 77, 14.5, -2, 95, 8, 1.1);
    h = blend(h, carve(ear, limb(X, y, z, 11.3, -9.6, 80, 14, -5.6, 90, 4.6, 1), 1), 2.5);
    h = blend(h, egg(X, y, z, 3.4, -18.5, 63, 4.6, 4, 3.8), 1.5);
    h = join(h, egg(x, y, z, 0, -21.8, 66.2, 2.4, 1.6, 1.8));
    h = join(h, egg(X, y, z, 7.6, -16.2, 71.5, 4, 3.6, 4.6));
    h = carve(h, egg(X, y, z, 7.6, -20.4, 71.5, 0.9, 1.7, 3.4), 0.5);
    h = join(h, limb(X, y, z, 6, -20, 63.5, 19, -17.5, 65.5, 0.95, 0.8), limb(X, y, z, 6, -20, 61.5, 18.5, -17, 60, 0.95, 0.8));
    d = blend(d, h, 3);
    return join(d, belt(x, y, z, -3, 54, 11.2, 1.8), ball(x, y, z, 0, -16, 52, 3));                 // collar and bell
  } },

  bear: { box: [-44, -50, 44, 30, 104], f(x, y, z) {
    const X = abs(x);
    let d = egg(x, y, z, 0, 2, 31, 24, 21, 30);
    d = blend(d, egg(x, y, z, 0, -10, 30, 16, 11, 19), 2);
    d = blend(d, limb(X, y, z, 19, -1, 47, 30, -14, 31, 9, 8.6), 4);
    d = blend(d, limb(X, y, z, 13, -8, 12, 20, -32, 12, 12, 11.4), 4);
    d = join(d, egg(X, y, z, 21, -43, 13, 8.2, 2.6, 8.2));
    for (const a of [-0.75, 0, 0.75]) d = join(d, egg(X, y, z, 21 + 7 * sin(a), -42.6, 13.5 + 7.4 * cos(a), 2.3, 2, 2.3));
    let h = egg(x, y, z, 0, -2, 74, 22.5, 20, 19.5);
    const ear = carve(egg(X, y, z, 17.5, 0, 91, 8.8, 5.5, 8.8), egg(X, y, z, 17.8, -6.5, 91.5, 5.4, 4, 5.4), 1.5);
    h = blend(h, ear, 2.5);
    h = blend(h, egg(x, y, z, 0, -19.5, 69, 10.5, 8.5, 8.5), 2);
    h = join(h, egg(x, y, z, 0, -27.6, 72.6, 4, 2.4, 2.8), ball(X, y, z, 8.6, -19.6, 78.5, 2.7));
    h = carve(h, limb(x, y, z, 0, -28.6, 70, 0, -28.2, 66, 0.7, 0.7), 0.6); h = carve(h, smile(X, y, z, 3, -26.5, 66.5, 3, 0.8), 0.6);
    d = blend(d, h, 3);
    // Bow tie
    return join(d, blend(egg(X, y, z, 8.5, -18, 52, 7.5, 4.5, 5.5), ball(x, y, z, 0, -18.5, 52, 4), 1));
  } },

  owl: { box: [-36, -36, 36, 32, 106], f(x, y, z) {
    const X = abs(x);
    let d = blend(egg(x, y, z, 0, 0, 42, 25, 21, 33), egg(x, y, z, 0, -1, 72, 23, 19, 19), 10);
    // Overlapping breast feathers
    if (y < 0 && z > 14 && z < 58 && X < 19) {
      const row = Math.floor(z / 6), u = x / 6 + (row & 1) * 0.5, fx = (u - Math.round(u)) * 6, fz = z - row * 6;
      d -= 1.1 * max(0, 1 - hypot(fx / 3, (6 - fz) / 6.4) ** 2) * min(1, (19 - X) / 4, (z - 14) / 4, (58 - z) / 4);
    }
    d = blend(d, chain(X, y, z, [[23, 1, 58, 5], [27, 3, 40, 7], [24, 7, 22, 3.5]], 6), 3);
    for (const [wz, s] of [[46, 0], [37, 1], [28, 2]]) d = blend(d, limb(X, y, z, 28 - s * 0.8, 0 + s * 2, wz, 31 - s, 6 + s * 2, wz - 9, 3.4, 1.6), 1);
    d = blend(d, limb(X, y, z, 12, -6, 84, 22, -6, 101, 7, 1.3), 5);
    const eye = 11;
    d = join(d, egg(X, y, z, eye, -17, 74, 11, 4, 11)); d = join(d, hoop(X, y, z, eye, -20, 74, 9.4, 1.5));
    d = join(d, egg(X, y, z, eye - 1, -20.5, 74, 5, 2.8, 5)); d = carve(d, ball(X, y, z, eye - 2.6, -24.3, 76, 1.8), 0.4);
    d = join(d, limb(x, y, z, 0, -20, 69, 0, -25.5, 60.5, 4, 1));
    d = blend(d, limb(x, y, z, 0, 12, 22, 0, 25, 10, 9, 5), 4);                                    // tail
    // Log perch
    let log = disc(x, y, z, 5.5, 29, 6.5, 1.5) + 0.7 * sin(atan2(y, x) * 22) * (z < 11 ? 1 : 0);
    d = join(d, log); for (const o of [-5, 0, 5]) d = join(d, limb(X, y, z, 10, -10, 14, 10 + o, -20, 12.6, 3.2, 2.6));
    return d;
  } },

  duck: { box: [-36, -56, 36, 54, 100], f(x, y, z) {
    const X = abs(x);
    let d = egg(x, y, z, 0, 5, 27, 29, 36, 27);
    d = blend(d, limb(x, y, z, 0, 30, 34, 0, 45, 53, 11, 3), 10);
    d = blend(d, egg(X, y, z, 26, 8, 33, 7.5, 20, 13), 2); d = blend(d, limb(X, y, z, 29, 18, 36, 28, 31, 40, 6, 3), 5);
    let h = ball(x, y, z, 0, -15, 74, 22);
    d = blend(d, h, 12);
    let bill = blend(egg(x, y, z, 0, -38, 71.5, 11.5, 13, 3.8), egg(x, y, z, 0, -35, 67, 9, 9, 3), 0.8);
    bill = blend(bill, limb(x, y, z, 0, -34, 74, 0, -46, 73, 4, 2), 3);
    d = join(d, bill, ball(X, y, z, 10.5, -32.5, 81, 3.8));
    d = blend(d, chain(x, y, z, [[0, -12, 94, 4], [0, -9, 98, 2.6]], 0), 3);
    return d;
  } },

  octopus: { box: [-62, -62, 62, 62, 104], f(x, y, z) {
    const X = abs(x);
    let d = blend(egg(x, y, z, 0, 3, 70, 28, 27, 31), egg(x, y, z, 0, 0, 40, 19, 19, 16), 14);
    // Eight arms, folded into one by symmetry.
    const R = hypot(x, y), twist = 0.35 * max(0, (R - 24) / 30), a = atan2(y, x) + twist, n = PI / 4, b = a - n * Math.round(a / n), u = R * cos(b), v = R * sin(b);
    d = blend(d, chain(u, v, z, [[10, 0, 36, 10], [24, 0, 19, 9], [38, 0, 7.5, 7.5], [50, 0, 6.5, 5.6], [56, 0, 13, 4], [51.5, 0, 18, 3]], 5), 7);
    d = join(d, ball(X, y, z, 11.5, -21, 58, 7.8));
    d = join(d, egg(X, y, z, 11, -28, 58, 3.7, 2.2, 4.4));
    d = carve(d, smile(x, y, z, 0, -19.8, 47, 6, 1.5), 1);
    for (const [sx, sy, sz, r] of [[-12, 2, 96, 3], [3, -9, 98.5, 2.4], [14, 6, 94, 3.4], [-20, 12, 86, 2.6], [20, 16, 82, 2.4]]) d = blend(d, egg(x, y, z, sx, sy, sz - 1.5, r, r, r * 0.7), 1.2);
    return d;
  } },

  snowman: { box: [-46, -34, 46, 30, 112], f(x, y, z) {
    const X = abs(x);
    let d = blend(ball(x, y, z, 0, 0, 21, 26), blend(ball(x, y, z, 0, 0, 53, 18.5), ball(x, y, z, 0, 0, 78, 13.5), 2.5), 2.5);
    for (const bz of [59, 51.5, 44]) d = join(d, ball(x, y, z, 0, -sqrtSafe(18.5, bz - 53), bz, 2.4));
    d = join(d, ball(X, y, z, 5, -12, 82, 2.1), limb(x, y, z, 0, -11, 78, 1, -25, 76, 3, 0.9));
    for (const a of [-0.75, -0.38, 0, 0.38, 0.75]) d = join(d, ball(x, y, z, 7.4 * sin(a), -12.2 + abs(a) * 1.2, 74.5 - 3.2 * cos(a) + 1, 1.25));
    d = join(d, belt(x, y, z, 0, 67.5, 11.5, 3.8), limb(x, y, z, 7, -12.5, 66, 10, -19.5, 47, 4, 4.4));   // scarf
    d = join(d, limb(X, y, z, 15, 0, 58, 37, -3, 72, 2.6, 2.2), limb(X, y, z, 31, -2, 68, 41, -2, 66, 1.9, 1.6), limb(X, y, z, 33, -2.4, 69.5, 34, -3, 80, 1.9, 1.6));
    d = join(d, disc(x, y, z, 88.5, 17, 1.8, 1.2), disc(x, y, z, 98, 11.5, 10, 1.4), disc(x, y, z, 92, 12.6, 2, 0.8));
    return d;
  } },

  dragon: { box: [-54, -36, 54, 40, 104], f(x, y, z) {
    const X = abs(x);
    let d = chain(x, y, z, [[0, 8, 19, 20], [0, 3, 38, 15.5], [0, -2, 56, 9.5], [0, -5, 70, 8]], 8);
    d = blend(d, egg(x, y, z, 0, -7, 28, 13, 12, 21) - 0.7 * max(0, sin(z * 1.05)), 1.5);                           // ridged belly
    d = blend(d, egg(X, y, z, 16, 3, 14, 9.5, 15, 14), 4); d = blend(d, egg(X, y, z, 17, -14, 4, 6.6, 10, 5), 2.5);
    for (const o of [-3.6, 0, 3.6]) d = join(d, limb(X, y, z, 17 + o, -21, 3, 17 + o, -26.5, 2, 1.9, 0.8));
    d = blend(d, chain(X, y, z, [[11, -4, 47, 4.6], [17, -12, 38, 4], [13, -21, 40, 3.4]], 2), 3);
    // Wings: a leathery sheet between bony fingers
    const wy = y - 7 - (X - 8) * 0.28, sheet = max(flat(X, z, [[6, 44], [9, 60], [32, 92], [40, 80], [50, 66], [41, 63], [37, 53], [29, 55], [22, 45]]), abs(wy) - 1.5);
    let w = min(sheet, limb(X, wy, z, 7, 0, 52, 32, 0, 92, 3.4, 2.2)); w = min(w, limb(X, wy, z, 32, 0, 92, 50, 0, 66, 2.2, 1.5), limb(X, wy, z, 32, 0, 92, 37, 0, 53, 2.1, 1.5), limb(X, wy, z, 32, 0, 92, 22, 0, 45, 2.1, 1.5));
    d = blend(d, w, 2);
    d = blend(d, chain(x, y, z, [[6, 24, 9, 9], [22, 30, 6.5, 6.5], [35, 20, 5, 5], [38, 2, 4.6, 3.8], [32, -12, 5, 2.8]], 4), 5);
    d = join(d, max(egg(x, y, z, 29, -19, 6.5, 6, 8, 6.5), abs(x - 29 + (y + 19) * 0.2) - 6));
    let h = blend(egg(x, y, z, 0, -8, 79, 12, 12.5, 11), egg(x, y, z, 0, -21, 75, 8.6, 11, 7), 5);
    h = blend(h, egg(X, y, z, 6.5, -13, 87, 4.4, 5, 4.6), 2); h = join(h, ball(X, y, z, 7.6, -17, 86.5, 2.6)); h = join(h, egg(X, y, z, 4, -30, 78.5, 2.4, 2.2, 1.9)); h = carve(h, ball(X, y, z, 4, -32.4, 79, 1), 0.6);
    h = carve(h, smile(x, y, z, 0, -31, 74.5, 5, 0.9), 0.8);
    h = join(h, chain(X, y, z, [[6, -3, 87, 3.4], [9.5, 5, 95, 2.3], [9, 11, 101, 1]], 1.5), egg(X, y, z, 12.5, -3, 80, 5, 2.4, 3.6));
    d = blend(d, h, 4);
    for (const [sy, sz, r] of [[4, 89, 3], [5.5, 79, 3.4], [6.5, 68, 3.8], [10, 57, 4.4], [16.5, 46, 4.8], [23, 34, 4.8], [28, 22, 4.2]]) d = blend(d, egg(x, y, z, 0, sy, sz, 1.9, r, r), 1);
    return d;
  } },

  unicorn: { box: [-26, -58, 26, 52, 116], f(x, y, z) {
    const X = abs(x);
    let d = blend(egg(x, y, z, 0, -7, 48, 14.5, 17, 16), egg(x, y, z, 0, 17, 49, 15, 16.5, 16.5), 12);
    for (const y0 of [-13, 24]) { d = blend(d, chain(X, y, z, [[8, y0, 40, 8], [8.6, y0 - 1, 22, 5.4], [8.6, y0, 8, 5.2]], 3), 4); d = join(d, max(hypot(X - 8.6, y - y0 + 0.5) - 5 - (9 - z) * 0.22, z - 9)); }
    d = blend(d, chain(x, y, z, [[0, -15, 56, 11.5], [0, -24, 70, 8.6], [0, -28, 82, 8]], 5), 7);
    let h = blend(egg(x, y, z, 0, -32, 86, 8.8, 11.5, 9), egg(x, y, z, 0, -44, 79.5, 6.6, 7.6, 6.6), 6);
    h = join(h, ball(X, y, z, 7.4, -36, 88, 2.3)); h = carve(h, ball(X, y, z, 2.8, -51, 81, 1), 0.6);
    h = blend(h, limb(X, y, z, 5.4, -26, 92, 7, -25, 101, 3.2, 1), 1.5);
    h = join(h, limb(x, y, z, 0, -36, 92, 0, -45, 113, 3.4, 0.9) - 0.35 * sin(z * 1.7 + atan2(x, y + 40)));
    d = blend(d, h, 3);
    // Mane and tail in thick locks
    for (const [sx, sy, sz, r] of [[0, -31, 96, 4.6], [1.5, -23, 93, 5.4], [-1, -17, 86, 6], [1.5, -13, 77, 6.4], [-1, -8, 68, 6.4], [0, -32, 100, 3]]) d = blend(d, egg(x, y, z, sx, sy, sz, 3.8, r, r * 1.1), 1.4);
    d = blend(d, chain(x, y, z, [[0, 32, 56, 4.5], [0, 41, 54, 6], [1, 45, 42, 6.6], [0, 43, 30, 5.4], [2, 46, 21, 2.4]], 2.5) - 0.6 * sin(x * 1.6 + z * 0.2), 3);
    return d;
  } },

  elephant: { box: [-42, -72, 42, 48, 88], f(x, y, z) {
    const X = abs(x);
    let d = egg(x, y, z, 0, 8, 45, 23, 32, 24);
    d = blend(d, limb(X, y, z, 13, -10, 34, 13.5, -11, 6, 10.4, 9.4), 5); d = blend(d, limb(X, y, z, 13, 26, 34, 13.5, 27, 6, 10.8, 9.6), 5);
    d = blend(d, max(hypot(X - 13.5, y + 11.5) - 10.4, z - 4), 2); d = blend(d, max(hypot(X - 13.5, y - 27) - 10.6, z - 4), 2);
    for (const a of [-0.6, 0, 0.6]) d = join(d, egg(X, y, z, 13.5 + 9.6 * sin(a), -11.5 - 9.6 * cos(a), 2.6, 2.9, 1.8, 3));
    let h = blend(egg(x, y, z, 0, -30, 62, 17.5, 17, 18), ball(X, y, z, 6, -30, 73, 10), 6);
    h = blend(h, chain(x, y, z, [[0, -43, 58, 9], [0, -52, 44, 7.4], [0, -54, 28, 6], [0, -57, 15, 5], [0, -64, 11, 4.4], [0, -68, 16, 4]], 4), 6);
    h = carve(h, ball(x, y, z, 0, -69.5, 20, 1.8), 1);
    h = join(h, limb(X, y, z, 8.5, -42, 52, 11.5, -58, 44, 3.2, 1.3), ball(X, y, z, 11.5, -42.5, 67, 2.4));
    // Ears: dished flaps angled back from the head
    const ex = X - 24, ey = y + 22, c = 0.89, s = 0.45, rx = ex * c + ey * s, ry = -ex * s + ey * c;
    h = blend(h, carve(egg(rx, ry, z, 0, 0, 62, 16, 3.6, 20), egg(rx, ry, z, 0, -5, 61, 11.5, 3.6, 15), 2), 2.5);
    d = blend(d, h, 7);
    return join(d, chain(x, y, z, [[0, 38, 54, 3], [0, 44, 40, 2.2], [1, 44, 30, 2]], 2), egg(x, y, z, 1, 44, 28, 2.8, 2.8, 4.5));
  } },
};
function sqrtSafe(r, h) { return Math.sqrt(max(0, r * r - h * h)); }

function sculpt({ Manifold }, { box: [x0, y0, x1, y1, z1], f }, detail) {
  const edge = [1.7, 1.1, 0.8][detail];
  // Most of the volume is nowhere near the surface. A coarse survey first lets those points be skipped.
  const S = 4, ox = x0 - 6, oy = y0 - 6, oz = -10, nx = Math.ceil((x1 + 6 - ox) / S) + 1, ny = Math.ceil((y1 + 6 - oy) / S) + 1, nz = Math.ceil((z1 + 6 - oz) / S) + 1;
  const survey = new Float32Array(nx * ny * nz);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) survey[(i * ny + j) * nz + k] = f(ox + (i + 0.5) * S, oy + (j + 0.5) * S, oz + (k + 0.5) * S);
  const near = (p) => {
    const x = p[0], y = p[1], z = p[2], i = Math.floor((x - ox) / S), j = Math.floor((y - oy) / S), k = Math.floor((z - oz) / S);
    const v = i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : survey[(i * ny + j) * nz + k];
    return abs(v) > 8 ? -v : -f(x, y, z);
  };
  return Manifold.levelSet(near, { min: [x0, y0, -4], max: [x1, y1, z1] }, edge, 0, 0.02).trimByPlane([0, 0, 1], 0).simplify(0.03);
}

/* ---- hard-surface figures ---- */
function kit({ Manifold, CrossSection }) {
  const seg = 64;
  // A box with bevelled edges, given by centre and full size.
  const box = (cx, cy, cz, sx, sy, sz, b = 1.5) => Manifold.hull([[sx, sy - 2 * b, sz - 2 * b], [sx - 2 * b, sy, sz - 2 * b], [sx - 2 * b, sy - 2 * b, sz]].map((s) => Manifold.cube(s, true))).translate(cx, cy, cz);
  const rod = (x, y, z0, z1, r, r2 = r) => Manifold.cylinder(z1 - z0, r, r2, seg).translate(x, y, z0);
  const rodX = (x0, x1, y, z, r) => Manifold.cylinder(x1 - x0, r, r, seg).rotate(0, 90, 0).translate(x0, y, z);
  const rodY = (x, y0, y1, z, r, r2 = r) => Manifold.cylinder(y1 - y0, r2, r, seg).rotate(-90, 0, 0).translate(x, y0, z);
  const ball = (x, y, z, r) => Manifold.sphere(r, seg).translate(x, y, z);
  const spin = (pts) => CrossSection.ofPolygons([pts], 'NonZero').revolve(96);
  const mirror = (m) => m.add(m.mirror([1, 0, 0]));
  return { box, rod, rodX, rodY, ball, spin, mirror };
}

function robot(wasm) {
  const { Manifold } = wasm, { box, rod, rodX, rodY, ball, mirror } = kit(wasm), P = [];
  P.push(mirror(box(11, -3, 4.5, 16, 24, 9, 2.5)));
  for (let z = 8; z < 26; z += 4) P.push(mirror(rod(11, 0, z, z + 2.6, 6.4)), mirror(rod(11, 0, z + 2, z + 4.5, 5)));
  P.push(box(0, 0, 28, 34, 20, 7, 2), box(0, 0, 47, 42, 26, 34, 3));
  P.push(box(0, -13, 50, 30, 3, 20, 1), rod(0, 0, 62, 71, 7), rod(0, 0, 65.5, 67.5, 8.6));
  P.push(box(0, 0, 82, 36, 27, 24, 3), rodX(-21.5, 21.5, 0, 82, 5.5), rodX(-24, 24, 0, 82, 3));
  P.push(mirror(rodY(8, -17, -10, 85, 6.2)), mirror(ball(8, -16.2, 85, 4)));
  P.push(rod(0, 0, 93, 101, 1.8), ball(0, 0, 103, 3.6), rod(0, 0, 93, 95.5, 5, 3));
  P.push(mirror(ball(24, 0, 56, 7)));
  for (let i = 0; i < 5; i++) P.push(mirror(rod(27.5, -i * 1.2, 34 + i * 4 - 0.4, 34 + i * 4 + 2.6, 5.2)), mirror(rod(27.5, -i * 1.2, 34 + i * 4 + 2, 34 + i * 4 + 5, 4)));
  P.push(mirror(rod(27.5, 0, 27, 35, 6)));
  const claw = Manifold.cylinder(6, 7.5, 7.5, 64).subtract(Manifold.cylinder(8, 4, 4, 64).translate(0, 0, -1)).subtract(Manifold.cube([5, 10, 8]).translate(-2.5, -10, -1)).rotate(90, 0, 0).rotate(0, 180, 180).translate(27.5, 3, 21.5);
  P.push(mirror(claw));
  let r = Manifold.union(P);
  // Mouth grille, chest dials and rivets
  const cut = [box(0, -14, 75, 18, 4, 5, 0.4)];
  r = r.subtract(Manifold.union(cut));
  const add = [-6, -3, 0, 3, 6].map((x) => box(x, -12.6, 75, 1.2, 1.8, 5.4, 0.2));
  add.push(rodY(-8, -16, -13, 54, 4), rodY(0, -16, -13, 54, 2.2), rodY(8, -16, -13, 54, 2.2), box(0, -15, 45.5, 22, 2.4, 4, 0.5));
  for (const x of [-18, 18]) for (const z of [34, 60]) add.push(ball(x, -12.8, z, 1.6));
  return r.add(Manifold.union(add)).subtract(box(-8, -16.4, 55.5, 0.9, 2, 4.2, 0.2));
}

function rocket(wasm) {
  const { Manifold } = wasm, { rodY, spin } = kit(wasm);
  const profile = [[0, 14], [8, 14], [10, 17], [13, 20], [15.5, 30], [16.5, 42], [16, 56], [13.5, 70], [9.5, 82], [5, 91], [2, 95.5], [1.6, 103], [0, 104]];
  let r = spin(profile).add(spin([[0, 8], [9.5, 8], [7, 15], [0, 15]]));
  for (const [z, R] of [[26, 15.3], [66, 14.8]]) r = r.add(spin([[0, z - 1.2], [R + 0.4, z - 1.2], [R + 0.4, z + 1.2], [0, z + 1.2]]));
  const slab = (x, y, z, sx, sy, sz) => Manifold.cube([sx, sy, sz], true).translate(x, y, z);
  const fin = Manifold.hull([slab(13, 0, 42, 2, 3, 4), slab(13, 0, 20, 2, 3.6, 6), slab(26, 0, 22, 4, 3, 8)]).add(Manifold.hull([slab(26, 0, 22, 4, 3, 8), slab(30, 0, 3, 7, 3, 6)]));
  for (let i = 0; i < 4; i++) r = r.add(fin.rotate(0, 0, 45 + i * 90));
  for (const [z, s] of [[56, 6.4], [38, 4.8]]) r = r.add(rodY(0, -19, 0, z, s)).subtract(rodY(0, -30, -17.6, z, s - 1.8)).add(Manifold.sphere(1, 48).scale([s - 2, 1.6, s - 2]).translate(0, -17.4, z));
  return r;
}

const HARD = { robot, rocket, castle: (w) => castle(w, kit(w)), train: (w) => train(w, kit(w)), ship: (w) => ship(w, kit(w)), ufo: (w) => ufo(w, kit(w)) };

// kind, name, starting height, group
export const FIGURES = [
  ['gnome', 'Garden gnome', 220], ['astronaut', 'Astronaut', 220], ['dinosaur', 'Long-neck dinosaur', 200], ['robot', 'Tin robot', 220],
  ['rocket', 'Rocket', 260], ['cat', 'Sitting cat', 200], ['bear', 'Teddy bear', 200], ['owl', 'Owl on a log', 210],
  ['elephant', 'Elephant', 180], ['octopus', 'Octopus', 180], ['duck', 'Rubber duck', 180], ['snowman', 'Snowman', 220],
  ['dragon', 'Dragon', 210], ['unicorn', 'Unicorn', 200],
  ['castle', 'Castle', 200, 'Vehicles and places'], ['ship', 'Pirate ship', 220, 'Vehicles and places'], ['train', 'Steam train', 130, 'Vehicles and places'], ['ufo', 'Flying saucer', 190, 'Vehicles and places'],
];

// frame (optional) is filled in with where the drawing coordinates ended up, for the colour scheme.
export function buildFigure(wasm, kind, { height, detail = 1 }, frame) {
  const raw = SOFT[kind] ? sculpt(wasm, SOFT[kind], detail) : HARD[kind](wasm);
  const solid = raw.decompose().sort((a, b) => b.volume() - a.volume())[0];
  const b = solid.boundingBox(), k = height / (b.max[2] - b.min[2]);
  if (frame) Object.assign(frame, { x: (b.min[0] + b.max[0]) / 2, y: (b.min[1] + b.max[1]) / 2, z: b.min[2], tall: b.max[2] - b.min[2] });
  return solid.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]).scale(k);
}
