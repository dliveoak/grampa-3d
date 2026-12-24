// Puts a flat outline (lettering, a logo) onto a solid, raised or cut in, or makes it into a sign.
import { toMesh } from './kernel.js';
import { bodies } from './splitter.js';

const outline = ({ CrossSection }, loops) => {
  const s = CrossSection.ofPolygons(loops, 'EvenOdd');
  if (s.isEmpty() || s.area() < 0.2) throw new Error('There is nothing to print in that text or picture.');
  return s;
};
// The share of the shape that is narrower than `least` mm and may not print. 0 = none of it.
const tooThin = (shape, least = 0.8) => Math.max(0, 1 - shape.offset(-least / 2, 'Round', 2, 12).offset(least / 2 + 0.02, 'Round', 2, 12).intersect(shape).area() / shape.area());

// Height of the first surface met looking straight down, on a grid. Cells that see nothing are -Infinity.
function heights({ positions: p, tris }, [x0, y0, x1, y1]) {
  const cell = Math.max(0.25, Math.max(x1 - x0, y1 - y0) / 400), X = Math.ceil((x1 - x0) / cell) + 1, Y = Math.ceil((y1 - y0) / cell) + 1, top = new Float32Array(X * Y).fill(-Infinity);
  const ox = x0 + cell * 0.0137, oy = y0 + cell * 0.0171;                    // off the round numbers that edges like to sit on
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3, ax = (p[a] - ox) / cell, ay = (p[a + 1] - oy) / cell, bx = (p[b] - ox) / cell, by = (p[b + 1] - oy) / cell, cx = (p[c] - ox) / cell, cy = (p[c + 1] - oy) / cell;
    const full = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(full) < 1e-12) continue;
    const i1 = Math.min(X - 1, Math.floor(Math.max(ax, bx, cx))), j1 = Math.min(Y - 1, Math.floor(Math.max(ay, by, cy)));
    for (let u = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); u <= i1; u++) for (let v = Math.max(0, Math.ceil(Math.min(ay, by, cy))); v <= j1; v++) {
      const wb = ((u - ax) * (cy - ay) - (v - ay) * (cx - ax)) / full, wc = ((bx - ax) * (v - ay) - (by - ay) * (u - ax)) / full;
      if (wb < 0 || wc < 0 || wb + wc > 1) continue;
      const z = p[a + 2] + wb * (p[b + 2] - p[a + 2]) + wc * (p[c + 2] - p[a + 2]); if (z > top[u * Y + v]) top[u * Y + v] = z;
    }
  }
  return { top, X, Y, cell, at: (x, y) => { const u = Math.round((x - ox) / cell), v = Math.round((y - oy) / cell); return u < 0 || v < 0 || u >= X || v >= Y ? -Infinity : top[u * Y + v]; } };
}

// spots: [{ point, right, up, out }], each a place on the surface with unit axes; `out` points away from it.
// mode: 'raised' or 'cut'. depth: how far, in mm. The shape follows the surface, so it stays the same
// height all over a curved door or hood.
export function applyDecal(wasm, solid, { loops, spots, mode, depth }) {
  if (!(depth >= 0.1 && depth <= 50)) throw new Error('The depth must be between 0.1 and 50 mm.');
  const shape = outline(wasm, loops), parts = bodies(wasm, solid).length, notes = { thin: tooThin(shape), covered: 1, through: false };
  let result = solid;
  for (const s of spots) {
    const r = wasm.scope(() => oneSpot(wasm, result, shape, s, mode, depth));
    result = r.solid; notes.covered = Math.min(notes.covered, r.covered); notes.through ||= r.through;
  }
  // Crossing slats or thin edges can leave crumbs too small to print. Clear them away, but never an original part.
  const now = bodies(wasm, result).sort((a, b) => b.volume() - a.volume());
  if (now.length > parts) { while (now.length > parts && now.at(-1).volume() < 8) now.pop(); result = wasm.Manifold.union(now); }
  notes.parts = bodies(wasm, result).length; notes.split = notes.parts > parts;
  return { solid: result, notes };
}

function oneSpot(wasm, solid, shape, { point: c, right: r, up: u, out: o }, mode, depth) {
  const { Manifold } = wasm, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Work with the spot at the origin and `out` along z.
  const local = solid.transform([r[0], u[0], o[0], 0, r[1], u[1], o[1], 0, r[2], u[2], o[2], 0, -dot(c, r), -dot(c, u), -dot(c, o), 1]);
  const { min: [x0, y0], max: [x1, y1] } = shape.bounds(), reach = Math.max(10, Math.hypot(x1 - x0, y1 - y0) / 2), pad = 1;
  const near = local.intersect(Manifold.cube([x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, 1e4]).translate(x0 - pad, y0 - pad, -reach));
  if (near.isEmpty()) throw new Error('That spot is not on the model.');
  const seen = heights(toMesh(near), [x0, y0, x1, y1]);
  let high = reach; for (const z of seen.top) if (z > high) high = z;
  // Only go as deep as the surface does under the shape, so that nothing behind it is touched.
  let low = 0; for (let i = 0; i < seen.X; i++) for (let j = 0; j < seen.Y; j++) { const z = seen.top[i * seen.Y + j]; if (z > -reach + 0.01 && z < low) low = z; }
  const from = Math.max(-reach, low - 1 - (mode === 'cut' ? depth : 0)), prism = shape.extrude(high + depth + 1 - from).translate(0, 0, from);
  // The surface shifted straight out (or in) by the depth. Small steps leave no gaps in thin walls.
  const steps = Math.max(1, Math.ceil(depth / 0.8)), shifted = (sign) => Array.from({ length: steps }, (_, i) => near.translate(0, 0, sign * depth * (i + 1) / steps));
  const block = mode === 'raised' ? prism.intersect(Manifold.union([near, ...shifted(1)])) : prism.intersect(near).subtract(Manifold.intersection(shifted(-1)));
  // Keep what is on the surface facing us; drop anything on layers hidden behind it.
  const lift = mode === 'raised' ? depth : 0;
  const facing = block.decompose().filter((part) => {
    if (part.volume() < 1e-3) return false;
    const { positions: p, tris } = toMesh(part); let best = null, size = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 3, b = tris[i + 1] * 3, d = tris[i + 2] * 3, flat = (p[b] - p[a]) * (p[d + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[d] - p[a]); if (flat <= 0) continue;
      const q = [0, 1, 2].map((k) => (p[a + k] + p[b + k] + p[d + k]) / 3), first = seen.at(q[0], q[1]);
      if (first > -Infinity && q[2] > first + lift * 0.5 - Math.max(0.05, seen.cell * 2) && flat > size) { size = flat; best = q; }
    }
    return !!best;
  });
  if (!facing.length) throw new Error('The shape does not reach the model there. Try another spot.');
  const added = Manifold.union(facing), done = mode === 'raised' ? local.add(added) : local.subtract(added);
  const covered = added.project().intersect(shape).area() / shape.area();
  // Did a cut come out the other side? Then the view straight down now drops by much more than the depth.
  let deep = 0, all = 0;
  if (mode === 'cut') {
    const after = heights(toMesh(done.intersect(Manifold.cube([x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, 1e4]).translate(x0 - pad, y0 - pad, -reach))), [x0, y0, x1, y1]);
    for (let i = 0; i < seen.X; i++) for (let j = 0; j < seen.Y; j++) { const k = i * seen.Y + j, d = seen.top[k] - after.top[k]; if (seen.top[k] > -Infinity && d > depth * 0.5) { all++; if (d > depth + 1) deep++; } }
  }
  // Back to where it was. The inverse of a rotation is its transpose.
  return { solid: done.transform([...r, 0, ...u, 0, ...o, 0, ...c, 1]), covered, through: all > 0 && deep > all * 0.05 };
}

// The shape as an object of its own, lying flat. base: 'none', 'plate' or 'outline'.
export function signOf(wasm, { loops, mode = 'raised', depth = 2, base = 'plate', thick = 3, margin = 5, ring = false }) {
  if (!(depth >= 0.1 && depth <= 100) || !(thick >= 0.4 && thick <= 100) || !(margin >= 0.5 && margin <= 200)) throw new Error('Check the sizes: one of them is too small or too big.');
  const { CrossSection } = wasm, shape = outline(wasm, loops), notes = { thin: tooThin(shape), parts: 1 };
  if (base === 'none') { const s = shape.extrude(depth); return { solid: s, notes: { ...notes, parts: bodies(wasm, s).length } }; }
  if (mode === 'cut' && depth > thick - 0.4) throw new Error('Cut in that deep, the shape would go through the base. Use a thicker base or a smaller depth.');
  const filled = (s) => CrossSection.ofPolygons(s.toPolygons().filter((l) => l.reduce((a, [x, y], i) => { const [u, v] = l[(i + 1) % l.length]; return a + x * v - u * y; }, 0) > 0), 'NonZero');
  let floor;
  if (base === 'plate') { const { min: [x0, y0], max: [x1, y1] } = shape.bounds(), r = Math.min(4, margin); floor = CrossSection.square([x1 - x0 + 2 * (margin - r), y1 - y0 + 2 * (margin - r)]).translate(x0 - margin + r, y0 - margin + r).offset(r, 'Round', 2, 48); }
  else {
    // Separate letters and words must share one base, so close the gaps between them.
    let k = margin; do { floor = filled(shape.offset(k, 'Round', 2, 48)); k *= 1.35; } while (floor.decompose().length > 1 && k < 400);
    if (k > margin * 1.36) floor = filled(floor.offset(margin - k / 1.35, 'Round', 2, 48)).add(shape.offset(margin, 'Round', 2, 48));
    if (floor.decompose().length > 1) floor = filled(floor.offset(3, 'Round', 2, 48));
  }
  if (ring) {
    // A tab on the left, level with the widest point there.
    const [x, y] = floor.toPolygons().flat().reduce((a, b) => (b[0] < a[0] - 1e-6 || (Math.abs(b[0] - a[0]) < 1e-6 && Math.abs(b[1]) < Math.abs(a[1])) ? b : a)), at = [x - 2, base === 'plate' ? 0 : y];
    floor = floor.add(CrossSection.circle(6, 48).translate(at)).subtract(CrossSection.circle(2.5, 40).translate(at));
  }
  const slab = floor.extrude(thick), solid = mode === 'cut' ? slab.subtract(shape.extrude(depth + 1).translate(0, 0, thick - depth)) : slab.add(shape.extrude(depth + 0.2).translate(0, 0, thick - 0.2));
  return { solid, notes: { ...notes, parts: bodies(wasm, solid).length } };
}
