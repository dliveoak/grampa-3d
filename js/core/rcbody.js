// Parametric 1/10-scale RC touring-car body shell. Front of the car is +X, up is +Z.
export const RC_PARAMS = {
  length: ['Length', 440], width: ['Width', 196], height: ['Height', 126], wall: ['Wall', 3],
  wing: ['Rear wing', true], open: ['Cut out windows', false],
};

// Monotone cubic interpolation, so profiles never overshoot their control points.
export function curve(pts) {
  const x = pts.map((p) => p[0]), y = pts.map((p) => p[1]), n = x.length;
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 / (1 / d[i - 1] + 1 / d[i]);
  return (t) => {
    if (t <= x[0]) return y[0];
    if (t >= x[n - 1]) return y[n - 1];
    let i = 0; while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i], s = (t - x[i]) / h, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (3 * s2 - 2 * s3) * y[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}

function loft({ Manifold, Mesh }, x0, x1, stations, ring) {
  const pos = [], tri = [];
  let m = 0;
  for (let i = 0; i <= stations; i++) {
    const x = x0 + (x1 - x0) * i / stations, pts = ring(x);
    m = pts.length;
    for (const [y, z] of pts) pos.push(x, y, z);
  }
  for (let i = 0; i < stations; i++) for (let j = 0; j < m; j++) {
    const a = i * m + j, b = i * m + (j + 1) % m, c = a + m, d = b + m;
    tri.push(a, b, d, a, d, c);
  }
  for (const [i, dir] of [[0, 0], [stations, 1]]) {
    const c = pos.length / 3; let y = 0, z = 0;
    for (let j = 0; j < m; j++) { y += pos[(i * m + j) * 3 + 1] / m; z += pos[(i * m + j) * 3 + 2] / m; }
    pos.push(pos[i * m * 3], y, z);
    for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m; dir ? tri.push(c, a, b) : tri.push(c, b, a); }
  }
  const make = (t) => Manifold.ofMesh(new Mesh({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(t) }));
  const s = make(tri);
  if (s.volume() > 0) return s;
  for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2], tri[i + 1]];
  return make(tri);
}

const slope = (f, x) => (f(x + 0.5) - f(x - 0.5));

export function buildRCBody(wasm, params = {}) {
  const { Manifold, CrossSection } = wasm;
  const P = Object.fromEntries(Object.entries(RC_PARAMS).map(([k, v]) => [k, params[k] ?? v[1]]));
  const sx = P.length / 440, sy = P.width / 196, sz = P.height / 126, t = P.wall;
  if (P.length < 150 || P.width < 80 || P.height < 50) throw new Error('That is too small for this body shape (minimum 150 × 80 × 50 mm).');
  if (t < 1 || t > 8) throw new Error('Wall thickness must be between 1 and 8 mm.');
  const sc = (pts, k) => curve(pts.map(([x, v]) => [x * sx, v * k]));

  const top = sc([[-220, 66], [-212, 77], [-190, 82], [-110, 80], [0, 74], [70, 72], [120, 69], [175, 60], [205, 50], [220, 39]], sz);
  const wide = sc([[-220, 80], [-210, 92], [-185, 97], [-130, 98], [-40, 94], [50, 94], [130, 98], [185, 93], [208, 82], [220, 66]], sy);
  const roof = sc([[-196, 70], [-165, 88], [-125, 107], [-85, 119], [-45, 125], [-10, 126], [15, 121], [45, 101], [75, 78], [98, 60]], sz);
  const cabin = sc([[-196, 66], [-150, 74], [-80, 80], [0, 80], [60, 78], [98, 70]], sy);

  const N = 44;
  const arc = (w, z0, h, p, taper) => Array.from({ length: N + 1 }, (_, i) => {
    const a = Math.PI * i / N, c = Math.cos(a), s = Math.max(0, Math.sin(a));
    const k = s ** (2 / p);
    return [Math.sign(c) * Math.abs(c) ** (2 / p) * w * (1 - taper * k), z0 + h * k];
  });
  const lower = (o, drop = 0) => loft(wasm, -220 * sx + o, 220 * sx - o, 120, (x) => {
    const w = wide(x) - o * Math.hypot(1, slope(wide, x)), h = top(x) - o * Math.hypot(1, slope(top, x));
    const pts = arc(w, 0, h, 5, 0.03);
    return drop ? [[w, -drop], ...pts, [-w, -drop]] : pts;
  });
  const zb = 48 * sz;
  const upper = (o, drop = 0) => loft(wasm, -196 * sx, 98 * sx, 90, (x) => {
    const w = cabin(x) - o * Math.hypot(1, slope(cabin, x)), h = roof(x) - o * Math.hypot(1, slope(roof, x)) - zb;
    const pts = arc(w, zb, h, 4, 0.24);
    return drop ? [[w, zb - drop], ...pts, [-w, zb - drop]] : pts;
  });
  // Prisms used to stamp details: side view (x,z) through the width, or plan view (x,y) through the height.
  const side = (poly) => Manifold.extrude([poly.map(([x, z]) => [x * sx, z * sz])], 400 * sy).rotate(90, 0, 0).translate(0, 200 * sy, 0);
  const plan = (poly, z0 = 0) => Manifold.extrude([poly.map(([x, y]) => [x * sx, y * sy])], 300).translate(0, 0, z0);
  const box = (x0, x1, y0, y1, z0, z1) => Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate(x0, y0, z0);

  const outL = lower(0), outU = upper(0);
  const cavity = Manifold.union([lower(t, 10), upper(t, 25 * sz)]);
  const skinDepth = Math.min(1, t * 0.35);
  let body = Manifold.union([outL, outU]);
  const hoodScoop = Manifold.hull([
    box(108 * sx, 148 * sx, -20 * sy, 20 * sy, 50 * sz, 60 * sz), box(110 * sx, 128 * sx, -16 * sy, 16 * sy, 60 * sz, 77 * sz)]);
  body = body.add(hoodScoop);

  // Windows: either a shallow recess for paint masking, or real openings.
  const glass = Manifold.union([
    side([[-128, 88], [-66, 88], [-66, 112], [-98, 108]]), side([[-60, 88], [44, 88], [14, 112], [-60, 113]]),
  ]).subtract(box(-400 * sx, 400 * sx, -48 * sy, 48 * sy, 0, 300));
  const screens = Manifold.union([
    plan([[20, -50], [66, -58], [66, 58], [20, 50]], 78 * sz), plan([[-172, -50], [-112, -50], [-112, 50], [-172, 50]], 89 * sz)]);
  const windows = Manifold.union([glass, screens]);
  const above = Manifold.union([outU]).trimByPlane([0, 0, 1], 80 * sz);
  body = body.subtract(windows.intersect(above.subtract(upper(P.open ? t * 2 : skinDepth))));

  // Panel lines: door outline, bonnet and boot shut-lines.
  const skinL = outL.subtract(lower(skinDepth));
  const g = 0.6;
  const line = (pts, closed) => {
    const strips = [];
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      strips.push(CrossSection.hull([CrossSection.circle(g, 8).translate(a), CrossSection.circle(g, 8).translate(b)]));
    }
    return CrossSection.union(strips);
  };
  const S = (pts, kx, ky) => pts.map(([a, b]) => [a * kx, b * ky]);
  const doors = line(S([[-62, 14], [50, 14], [56, 40], [52, 66], [-60, 66]], sx, sz), true).extrude(400 * sy).rotate(90, 0, 0).translate(0, 200 * sy, 0)
    .subtract(box(-400 * sx, 400 * sx, -70 * sy, 70 * sy, -10, 300));
  const bonnet = line(S([[84, -72], [186, -64], [186, 64], [84, 72]], sx, sy), false).extrude(300).translate(0, 0, 30 * sz);
  const boot = line(S([[-198, 70], [-198, -70]], sx, sy), false).extrude(300).translate(0, 0, 30 * sz);
  body = body.subtract(Manifold.union([doors, bonnet, boot]).intersect(skinL).subtract(hoodScoop));

  // Lights and grille, pressed into the flat nose and tail.
  const nose = 220 * sx, dent = Math.min(1.2, t * 0.4);
  const press = [];
  for (const s of [-1, 1]) {
    press.push(box(nose - dent, nose + 5, s > 0 ? 34 * sy : -58 * sy, s > 0 ? 58 * sy : -34 * sy, 22 * sz, 31 * sz));
    press.push(box(-nose - 5, -nose + dent, s > 0 ? 40 * sy : -72 * sy, s > 0 ? 72 * sy : -40 * sy, 44 * sz, 54 * sz));
  }
  for (const z of [11, 17, 23, 29]) press.push(box(nose - dent, nose + 5, -26 * sy, 26 * sy, z * sz - 1.2, z * sz + 1.2));
  body = body.subtract(Manifold.union(press)).subtract(cavity);

  // Inward lip along the bottom edge: stiffens the skirts and gives the splitter something to lock into.
  const lipW = 15 * sy;
  const lipBand = lower(0).trimByPlane([0, 0, -1], -t).subtract(lower(lipW, 10));
  body = body.add(lipBand);

  // Wheel arches with flared lips.
  const R = 38 * Math.min(sx, sz), zc = 12 * sz, cuts = [], flares = [];
  for (const wx of [-130 * sx, 130 * sx]) for (const s of [-1, 1]) {
    const cyl = (r, y0, y1) => Manifold.cylinder(y1 - y0, r, r, 72).rotate(-90, 0, 0).translate(wx, s > 0 ? y0 : -y1, zc);
    const yo = wide(wx);
    flares.push(cyl(R + 5, yo - t - 1, yo + 2.5));
    cuts.push(cyl(R, 55 * sy, yo + 20));
  }
  body = body.add(Manifold.union(flares).trimByPlane([0, 0, 1], 0)).subtract(Manifold.union(cuts));

  // Body-post holes.
  const posts = [];
  for (const x of [-176, 168]) for (const y of [-40, 40]) posts.push(Manifold.cylinder(200, 3, 3, 32).translate(x * sx, y * sy, 25 * sz));
  body = body.subtract(Manifold.union(posts));

  if (P.wing) {
    const th = Math.max(3, t), z = 108 * sz;
    const blade = Manifold.hull([
      box(-226 * sx, -222 * sx, -84 * sy, 84 * sy, z + 5, z + 5 + th * 0.8), box(-206 * sx, -198 * sx, -84 * sy, 84 * sy, z, z + th), box(-190 * sx, -188 * sx, -84 * sy, 84 * sy, z, z + th * 0.7)]);
    const parts = [blade];
    for (const s of [-1, 1]) {
      const y = s * 46 * sy;
      parts.push(Manifold.hull([box(-208 * sx, -186 * sx, y - th / 2, y + th / 2, top(-196 * sx) - t * 0.8, top(-196 * sx)), box(-214 * sx, -196 * sx, y - th / 2, y + th / 2, z + 1, z + 2)]));
      const e = s * 84 * sy;
      parts.push(box(-228 * sx, -186 * sx, e - th / 2, e + th / 2, z - 9 * sz, z + 12 * sz));
    }
    body = body.add(Manifold.union(parts));
  }
  // Drop anything not attached to the shell.
  const pieces = body.decompose().sort((a, b) => b.volume() - a.volume());
  return pieces[0];
}
