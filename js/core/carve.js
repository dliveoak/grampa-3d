// Cutting a solid with shapes drawn on a flat view of it.
// A view is a frame: `right` and `up` span the drawing plane, `out` points at the viewer. Drawn
// points are [x, y] in mm along right and up, measured from `origin`.

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const areaOf = (pts) => Math.abs(pts.reduce((s, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return s + x * v - u * y; }, 0)) / 2;

// Drops points that lie within `tol` of the line through their neighbours (Douglas-Peucker).
function thin(pts, tol) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]], len = dist(a, b);
  let far = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], d = len < 1e-9 ? dist(p, a) : segDist(p, a, b);
    if (d > far) { far = d; at = i; }
  }
  return far <= tol ? [a, b] : [...thin(pts.slice(0, at + 1), tol).slice(0, -1), ...thin(pts.slice(at), tol)];
}
function segDist(p, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (ex * ex + ey * ey)));
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
}

// Turns a shaky hand-drawn stroke into a clean line: even spacing, a little smoothing, no spare points.
// `step` is the finest detail worth keeping, about one screen pixel.
export function tidyStroke(raw, step, closed) {
  const pts = [];
  for (const p of raw) if (!pts.length || dist(p, pts[pts.length - 1]) >= step) pts.push([p[0], p[1]]);
  if (closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < step) pts.pop();
  if (pts.length < 3) return pts;
  let out = pts;
  for (let pass = 0; pass < 2; pass++) {
    const n = out.length, src = out;
    out = src.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return p;
      const a = src[(i + n - 1) % n], b = src[(i + 1) % n];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  if (!closed) return thin(out, step * 0.5);
  // A loop has no ends, so split it at the two points farthest apart from the start.
  let k = 0; out.forEach((p, i) => { if (dist(p, out[0]) > dist(out[k], out[0])) k = i; });
  return [...thin(out.slice(0, k + 1), step * 0.5).slice(0, -1), ...thin([...out.slice(k), out[0]], step * 0.5).slice(0, -1)];
}

// A slice line becomes everything on one side of it. Both ends run on in the direction they were
// heading, out past `radius`; the side without `centre` is the one enclosed.
export function sliceRegion(line, centre, radius) {
  const total = line.reduce((s, p, i) => (i ? s + dist(p, line[i - 1]) : 0), 0), look = Math.max(total * 0.12, 1e-6);
  const runOff = (pts) => {
    const end = pts[pts.length - 1]; let i = pts.length - 2;
    while (i > 0 && dist(pts[i], end) < look) i--;
    const d = dist(pts[i], end) || 1, dir = [(end[0] - pts[i][0]) / d, (end[1] - pts[i][1]) / d];
    // Walk out to the circle of the given radius around the centre.
    const ox = end[0] - centre[0], oy = end[1] - centre[1], b = ox * dir[0] + oy * dir[1], c = ox * ox + oy * oy - radius * radius;
    const t = c >= 0 ? 0 : -b + Math.sqrt(b * b - c);
    return [end[0] + dir[0] * t, end[1] + dir[1] * t];
  };
  const tail = runOff(line), head = runOff([...line].reverse()), full = [head, ...line, tail];
  const a0 = Math.atan2(tail[1] - centre[1], tail[0] - centre[0]), a1 = Math.atan2(head[1] - centre[1], head[0] - centre[0]);
  const round = (sign) => {
    let sweep = (a1 - a0) * sign; while (sweep <= 0) sweep += 2 * Math.PI;
    const n = Math.max(2, Math.ceil(sweep / 0.2)), arc = [];
    for (let i = 1; i < n; i++) { const a = a0 + sign * sweep * i / n; arc.push([centre[0] + radius * 1.05 * Math.cos(a), centre[1] + radius * 1.05 * Math.sin(a)]); }
    return [...full, ...arc];
  };
  const one = round(1);
  return contains(one, centre) ? round(-1) : one;
}
export function contains(poly, [x, y]) {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

export const mirrorLoop = (loop, x) => loop.map(([a, b]) => [2 * x - a, b]).reverse();

// The flat view looking at the model from direction `out` (a unit vector pointing at the viewer).
export function viewFrame(out, origin = [0, 0, 0]) {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
  const o = unit(out), right = unit(cross(Math.abs(o[2]) > 0.995 ? [0, 1, 0] : [0, 0, 1], o));
  return { right, up: cross(o, right), out: o, origin };
}

// Cuts one solid. loops: outlines in the view. from/to: reach along `out`, enough to pass right through.
// depth: optional; stop this far below the nearest surface inside the outlines.
// keep = true leaves only what is inside the outlines.
export function carve(wasm, solid, { loops, frame: { right: r, up: u, out: o, origin: c }, from, to, depth = null, keep = false }) {
  const { CrossSection } = wasm;
  if (!loops.length) throw new Error('Draw something first.');
  // Each outline on its own fills completely, even if the hand-drawn line crosses itself.
  const shape = CrossSection.union(loops.map((l) => CrossSection.ofPolygons([l], 'NonZero')));
  if (shape.isEmpty() || shape.area() < 0.05) throw new Error('That shape is too small to cut with.');
  if (!(to > from)) throw new Error('The cut needs some depth.');
  const block = (a, b) => shape.extrude(b - a).translate(0, 0, a).transform([...r, 0, ...u, 0, ...o, 0, ...c, 1]);
  if (depth !== null && !keep) {
    if (!(depth > 0)) throw new Error('The cut needs some depth.');
    const { vertProperties: v, numProp: n } = solid.intersect(block(from, to)).getMesh(); let near = -Infinity;
    for (let i = 0; i < v.length; i += n) near = Math.max(near, (v[i] - c[0]) * o[0] + (v[i + 1] - c[1]) * o[1] + (v[i + 2] - c[2]) * o[2]);
    return near === -Infinity ? solid : solid.subtract(block(Math.max(from, near - depth), to));
  }
  const cutter = block(from, to);
  return keep ? solid.intersect(cutter) : solid.subtract(cutter);
}
