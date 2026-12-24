// Turns a picture into outlines. Text is drawn to a picture first, so letters, logos and photos of
// drawings all take the same path.

// How much "ink" is at each pixel, 0 to 1. `data` is RGBA, as canvas getImageData gives it.
//   dark / light: ink is the dark or light parts.  solid: everything that is not see-through.
//   auto: solid if the picture has a see-through background, otherwise dark.
export function inkOf({ data, width, height }, kind = 'auto') {
  const n = width * height, v = new Float32Array(n); let clear = 0;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 128) clear++;
  const used = kind === 'auto' ? (clear > n * 0.02 ? 'solid' : 'dark') : kind;
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3] / 255, light = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
    // See-through parts never count as ink, whichever way round it is.
    v[i] = used === 'solid' ? a : used === 'light' ? light * a : (1 - light) * a;
  }
  return { v, width, height, kind: used };
}

// The level that best separates ink from background (Otsu's method).
export function bestLevel({ v }) {
  const h = new Float64Array(256); for (const x of v) h[Math.min(255, Math.max(0, Math.round(x * 255)))]++;
  let sum = 0; h.forEach((c, i) => { sum += c * i; });
  let below = 0, part = 0, best = 0, from = 127, to = 127;
  for (let i = 0; i < 255; i++) {
    below += h[i]; part += h[i] * i; const above = v.length - below; if (!below || !above) continue;
    const gap = part / below - (sum - part) / above, score = below * above * gap * gap;
    if (score > best * (1 + 1e-9)) { best = score; from = to = i; } else if (score >= best * (1 - 1e-9)) to = i;      // in an empty stretch, take its middle
  }
  return Math.min(0.95, Math.max(0.05, ((from + to) / 2 + 0.5) / 255));
}

// Outlines where the ink crosses `level`, in pixels with y pointing up. Edges are placed between
// pixels by how gray they are, so soft edges trace smoothly. Holes come out as separate loops.
export function traceInk({ v, width: W, height: H }, level = 0.5, tolerance = 0.2) {
  // One row of blank pixels all round closes shapes that touch the edge.
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : v[y * W + x]), w = W + 2;
  const next = new Map(), key = (x, y, down) => ((y + 1) * w + x + 1) * 2 + (down ? 1 : 0), spot = new Map();
  const cross = (x, y, down) => {
    const k = key(x, y, down); if (spot.has(k)) return k;
    const a = at(x, y), b = down ? at(x, y + 1) : at(x + 1, y), t = Math.min(0.999, Math.max(0.001, (level - a) / (b - a)));
    spot.set(k, down ? [x + 0.5, H - (y + t + 0.5)] : [x + t + 0.5, H - (y + 0.5)]); return k;
  };
  for (let y = -1; y < H; y++) for (let x = -1; x < W; x++) {
    const a = at(x, y) >= level, b = at(x + 1, y) >= level, c = at(x + 1, y + 1) >= level, d = at(x, y + 1) >= level, code = a | b << 1 | c << 2 | d << 3;
    if (code === 0 || code === 15) continue;
    const top = () => cross(x, y, false), bottom = () => cross(x, y + 1, false), left = () => cross(x, y, true), right = () => cross(x + 1, y, true);
    // Each step keeps the ink on the same hand, so the steps chain head to tail.
    const go = (p, q) => next.set(p, q);
    switch (code) {
      case 1: go(top(), left()); break; case 2: go(right(), top()); break; case 4: go(bottom(), right()); break; case 8: go(left(), bottom()); break;
      case 3: go(right(), left()); break; case 6: go(bottom(), top()); break; case 12: go(left(), right()); break; case 9: go(top(), bottom()); break;
      case 14: go(left(), top()); break; case 13: go(top(), right()); break; case 11: go(right(), bottom()); break; case 7: go(bottom(), left()); break;
      // Two corners touching: join them if the middle is inked.
      case 5: if ((at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1)) / 4 >= level) { go(top(), right()); go(bottom(), left()); } else { go(top(), left()); go(bottom(), right()); } break;
      case 10: if ((at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1)) / 4 >= level) { go(left(), top()); go(right(), bottom()); } else { go(right(), top()); go(left(), bottom()); } break;
    }
  }
  const loops = [];
  while (next.size) {
    const [start] = next.keys(), pts = []; let k = start;
    while (next.has(k)) { const n = next.get(k); next.delete(k); pts.push(spot.get(k)); k = n; }
    if (pts.length > 2) { const l = simplify(pts, tolerance); if (l.length > 2) loops.push(l); }
  }
  return loops;
}

// Drops points of a closed loop that lie within `tol` of the line through their neighbours.
export function simplify(pts, tol) {
  let far = 0; pts.forEach((p, i) => { if (Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) > Math.hypot(pts[far][0] - pts[0][0], pts[far][1] - pts[0][1])) far = i; });
  const ring = [...pts, pts[0]], keep = new Uint8Array(ring.length), todo = [[0, far], [far, ring.length - 1]]; keep[0] = keep[far] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(); if (b - a < 2) continue;
    const [ax, ay] = ring[a], ex = ring[b][0] - ax, ey = ring[b][1] - ay, ll = ex * ex + ey * ey; let worst = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      const px = ring[i][0] - ax, py = ring[i][1] - ay, t = ll ? Math.max(0, Math.min(1, (px * ex + py * ey) / ll)) : 0, d = Math.hypot(px - ex * t, py - ey * t);
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const area = (l) => l.reduce((s, [x, y], i) => { const [u, v] = l[(i + 1) % l.length]; return s + x * v - u * y; }, 0) / 2;
// Scales outlines to mm and centers them. Give `scale` in mm per pixel, or the finished `width`.
// Specks smaller than `speck` square mm are left out.
export function toSize(loops, { scale, width, speck = 0.25 }) {
  const box = (ls) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const l of ls) for (const [x, y] of l) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
  if (!loops.length) return { loops: [], width: 0, height: 0 };
  const b0 = box(loops), k = scale ?? width / (b0[2] - b0[0]), kept = loops.filter((l) => Math.abs(area(l)) * k * k >= speck); if (!kept.length) return { loops: [], width: 0, height: 0 };
  const b = box(kept), mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
  return { loops: kept.map((l) => l.map(([x, y]) => [(x - mx) * k, (y - my) * k])), width: (b[2] - b[0]) * k, height: (b[3] - b[1]) * k };
}
