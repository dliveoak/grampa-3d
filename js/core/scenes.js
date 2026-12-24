// Hard-edged models: a castle, a steam train, a pirate ship and a flying saucer. About 100 units tall, facing -Y.
const arcSlice = (CrossSection, r, t, a0, a1) => { const p = []; for (let i = 0; i <= 20; i++) { const a = a0 + (a1 - a0) * i / 20; p.push([r * Math.cos(a), r * Math.sin(a)]); } for (let i = 20; i >= 0; i--) { const a = a0 + (a1 - a0) * i / 20; p.push([(r - t) * Math.cos(a), (r - t) * Math.sin(a)]); } return CrossSection.ofPolygons([p], 'NonZero'); };

export function castle(wasm, { box, rod, rodY }) {
  const { Manifold } = wasm, P = [box(0, 0, 3, 104, 104, 6, 1.5)], cuts = [], block = (x, y, z, a, b, c) => Manifold.cube([a, b, c], true).translate(x, y, z);
  // Battlements: a parapet with notches
  const wall = (x0, y0, x1, y1, h, t) => {
    const len = Math.hypot(x1 - x0, y1 - y0), along = x1 !== x0, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    P.push(block(mx, my, 6 + h / 2 - 0.5, along ? len : t, along ? t : len, h + 1));
    for (let i = 0, n = Math.round(len / 10); i < n; i++) { const k = -len / 2 + (i + 0.5) * len / n; P.push(block(mx + (along ? k : 0), my + (along ? 0 : k), 6 + h + 2.2, along ? 5.4 : t, along ? t : 5.4, 5)); }
  };
  wall(-40, -40, 40, -40, 30, 7); wall(-40, 40, 40, 40, 30, 7); wall(-40, -40, -40, 40, 30, 7); wall(40, -40, 40, 40, 30, 7);
  for (const x of [-40, 40]) for (const y of [-40, 40]) {
    P.push(rod(x, y, 5, 50, 12.5), rod(x, y, 48, 52, 12.5, 14.5), rod(x, y, 52, 56, 14.5), rod(x, y, 56, 80, 14.5, 0.8), rod(x, y, 78, 88, 0.9), block(x + 4, y, 85.5, 7, 1.6, 4.5));
    cuts.push(rodY(x, y - 16, y - 11, 34, 2.4), block(x, y - 13.5, 31, 4.8, 5, 6));
  }
  // Keep
  P.push(block(0, 8, 34, 34, 34, 58)); for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { const k = -12.75 + i * 8.5; P.push(block(k, 8 + s * 15.5, 65, 5, 4, 6), block(s * 15.5, 8 + k, 65, 4, 5, 6)); }
  P.push(rod(0, 8, 62, 74, 8), rod(0, 8, 74, 90, 10, 0.8), rod(0, 8, 88, 101, 1), block(5, 8, 97.5, 9, 1.6, 6));
  for (const x of [-8.5, 8.5]) for (const z of [38, 52]) cuts.push(rodY(x, -10.5, -7.8, z, 2.6), block(x, -9, z - 3, 5.2, 2.6, 6));
  // Gatehouse with an arched gate and a drawbridge
  P.push(block(0, -42, 24, 28, 14, 38), ...[-10.5, -3.5, 3.5, 10.5].map((x) => block(x, -42, 45, 4.4, 14, 5))); cuts.push(rodY(0, -52, -44, 18, 7.5), block(0, -48, 11.9, 15, 8, 12.2));
  let c = Manifold.union(P).subtract(Manifold.union(cuts)); const bars = []; for (const x of [-4.5, 0, 4.5]) bars.push(block(x, -44.3, 15, 1.4, 1.6, 20)); for (const z of [11, 16, 21]) bars.push(block(0, -44.3, z, 15, 1.6, 1.4));
  return c.add(Manifold.union(bars)).add(block(0, -50.5, 6.4, 14, 3, 1.4));
}

export function train(wasm, { box, rod, rodX, rodY, ball }) {
  const { Manifold } = wasm, P = [], cuts = [], wheel = (y, r) => { for (const s of [-1, 1]) { P.push(rodX(s > 0 ? 13 : -19, s > 0 ? 19 : -13, y, r, r), rodX(s > 0 ? 18 : -20.5, s > 0 ? 20.5 : -18, y, r, r * 0.3)); cuts.push(...[0, 1, 2, 3, 4].map((i) => { const a = i * 1.2566; return rodX(s > 0 ? 17.5 : -20, s > 0 ? 20 : -17.5, y + Math.cos(a) * r * 0.62, r + Math.sin(a) * r * 0.62, r * 0.17); })); } P.push(rodX(-16, 16, y, r, r * 0.32)); };
  P.push(box(0, 6, 17, 28, 112, 9, 1.5));
  wheel(34, 14); wheel(4, 14); wheel(-24, 8); wheel(-42, 8);
  for (const s of [-1, 1]) P.push(box(s * 21, 14, 12, 3, 52, 4, 1), rodX(s > 0 ? 16 : -22.5, s > 0 ? 22.5 : -16, 34, 12, 3), rodX(s > 0 ? 16 : -22.5, s > 0 ? 22.5 : -16, 4, 12, 3), box(s * 17, -33, 20, 11, 19, 10, 2));
  P.push(rodY(0, -48, 30, 36, 16), rodY(0, -53, -34, 36, 17.5), rodY(0, -55, -50, 36, 13), ball(0, -54, 36, 4)); for (const y of [-12, 6]) P.push(rodY(0, y - 1.5, y + 1.5, 36, 16.8));
  P.push(rod(0, -42, 48, 66, 5.5), rod(0, -42, 64, 78, 5.5, 10), rod(0, -42, 78, 81, 11)); cuts.push(rod(0, -42, 72, 90, 6.5));
  P.push(rod(0, -14, 48, 58, 7.5), ball(0, -14, 58, 7.5), rod(0, 10, 48, 56, 5), rod(0, 10, 55, 60, 6, 3));
  P.push(box(0, -57, 56, 9, 9, 9, 1.5), box(0, -51, 50, 5, 5, 8, 0.8)); P.push(rodY(0, -64, -60, 56, 5)); cuts.push(rodY(0, -66, -63, 56, 3.6));
  P.push(box(0, 44, 43, 38, 34, 46, 2), box(0, 43, 68, 46, 44, 5, 2)); cuts.push(box(0, 40, 52, 50, 15, 15, 1), box(0, 54, 50, 26, 30, 22, 1), box(0, 44, 50, 31, 27, 26, 1));
  P.push(Manifold.hull([box(0, -50, 12, 34, 3, 10, 0.5), box(0, -66, 4, 8, 3, 4, 0.5), box(0, -51, 4, 36, 3, 5, 0.5)]));
  P.push(box(0, -51, 19, 36, 4, 7, 1));
  return Manifold.union(P).subtract(Manifold.union(cuts));
}

export function ship(wasm, { box, rod, rodX, rodY, ball }) {
  const { Manifold, CrossSection, Mesh } = wasm, block = (x, y, z, a, b, c) => Manifold.cube([a, b, c], true).translate(x, y, z);
  // Hull: ribs along the keel, each a rounded V
  const hull = (inset, lift) => { const pos = [], tri = [], N = 36, M = 20; for (let i = 0; i <= N; i++) { const t = i / N, y = -56 + 112 * t, u = Math.abs(t - 0.55) / (t < 0.55 ? 0.55 : 0.45), w = Math.max(0.6, 19 * Math.sqrt(Math.max(0, 1 - u ** (t < 0.55 ? 2.2 : 5))) - inset), top = 32 + 9 * u * u, keel = 8 + (t < 0.2 ? (0.2 - t) * 75 : 0) + lift; for (let j = 0; j <= M; j++) { const a = Math.PI * (1 + j / M), c = Math.cos(a), s = Math.max(0, -Math.sin(a)); pos.push(Math.sign(c) * Math.abs(c) ** 0.7 * w, y, top - (top - Math.min(keel, top - 2)) * s ** 0.8); } }
    const m = M + 1; for (let i = 0; i < N; i++) for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m, c = a + m, d = b + m; tri.push(a, d, b, a, c, d); }
    for (const i of [0, N]) { const c = pos.length / 3, mid = [0, 0, 0]; for (let j = 0; j < m; j++) for (let k = 0; k < 3; k++) mid[k] += pos[(i * m + j) * 3 + k] / m; pos.push(...mid); for (let j = 0; j < m; j++) i ? tri.push(c, i * m + (j + 1) % m, i * m + j) : tri.push(c, j, (j + 1) % m); }
    const make = () => Manifold.ofMesh(new Mesh({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(tri) })); const s = make(); if (s.volume() > 0) return s; for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]]; return make(); };
  const P = [hull(0, 0).subtract(hull(2.6, 0).trimByPlane([0, 0, 1], 27)).add(hull(0, 0).intersect(block(0, 38, 34, 60, 40, 14)))];
  P.push(block(0, 44, 43, 32, 24, 8), block(0, 44, 47.5, 35, 27, 2.4), ...[-1, 1].flatMap((s) => [0, 1, 2, 3].map((i) => rod(s * 15.5, 33 + i * 7.5, 47, 53, 1.1))), block(-15.5, 44, 53, 2.4, 26, 2), block(15.5, 44, 53, 2.4, 26, 2), block(0, 56, 53, 33, 2.4, 2));
  const mast = (y, h, r) => P.push(rod(0, y, 12, h, r, r * 0.7)), sail = (y, z0, z1, w) => {
    const R = w * 0.95, a = Math.asin(w / 2 / R), arc = arcSlice(CrossSection, R, 2.2, -Math.PI / 2 - a, -Math.PI / 2 + a).translate(0, R + y - (R - R * Math.cos(a)) * 0.45);
    P.push(arc.extrude(z1 - z0, 0, 0, [0.86, 1]).translate(0, 0, z0), rodX(-w * 0.5, w * 0.5, y, z0 - 0.5, 1.4), rodX(-w * 0.44, w * 0.44, y, z1 + 0.5, 1.4), block(0, y - w * 0.04, (z0 + z1) / 2, 3.4, w * 0.16, z1 - z0));
  };
  mast(-22, 88, 2.4); mast(12, 104, 2.6); sail(-22, 44, 64, 34); sail(-22, 68, 82, 25); sail(12, 42, 68, 42); sail(12, 72, 92, 31);
  P.push(rod(0, 12, 92, 99, 5, 6), block(6, 12, 107, 13, 1.8, 8), rod(0, 12, 100, 111, 1.5));
  P.push(rod(0, 0, 0, 26, 2.2, 1.3).rotate(68, 0, 0).translate(0, -48, 38), ball(0, -55, 37, 3.6));
  for (const s of [-1, 1]) for (const y of [-14, 2, 18]) P.push(rodX(s > 0 ? 12 : -21.5, s > 0 ? 21.5 : -12, y, 27, 1.9));
  P.push(rodY(0, 54, 58, 34, 5), box(0, 57, 20, 3, 5, 22, 1));
  // A stand, so it sits flat
  for (const y of [-20, 24]) P.push(Manifold.hull([block(0, y, 1.5, 34, 9, 3), block(0, y, 13, 26, 5, 2)]));
  P.push(block(0, 2, 1.5, 9, 48, 3));
  return Manifold.union(P);
}

export function ufo(wasm, { rod, ball, spin }) {
  const { Manifold } = wasm, egg = (x, y, z, a, b, c) => Manifold.sphere(1, 72).scale([a, b, c]).translate(x, y, z), P = [];
  P.push(spin([[0, 26], [14, 26], [22, 29], [48, 39], [50, 41.5], [48, 44], [26, 51], [0, 53]]), spin([[0, 20], [10, 20], [14, 26.5], [0, 26.5]]), spin([[0, 50], [23, 50], [24.5, 53], [23, 56], [0, 56]]));
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; P.push(ball(39 * Math.cos(a), 39 * Math.sin(a), 46.2, 3.1)); }
  for (let i = 0; i < 3; i++) { const a = Math.PI / 6 + i * 2.0944, c = Math.cos(a), s = Math.sin(a); P.push(Manifold.hull([ball(20 * c, 20 * s, 30, 3), ball(36 * c, 36 * s, 5, 2.6)]), rod(36 * c, 36 * s, 0, 3.4, 8, 6.5)); }
  // The pilot, sitting up out of the hatch
  P.push(egg(0, 0, 60, 10, 8, 11), egg(0, -1, 81, 17, 14.5, 14), egg(0, -4, 74, 9, 9, 8)); for (const s of [-1, 1]) P.push(egg(s * 7.4, -12.5, 82, 5, 4.4, 7).rotate(0, s * -14, 0).translate(s * 19.5, 0, 2.6), Manifold.hull([ball(s * 8, 0, 90, 1.6), ball(s * 13, 1, 100, 1.4)]), ball(s * 13.2, 1, 101.5, 3), Manifold.hull([ball(s * 8, -2, 63, 3), ball(s * 17, -10, 57, 2.6)]), ball(s * 18, -11.5, 57, 3.6));
  return Manifold.union(P);
}
