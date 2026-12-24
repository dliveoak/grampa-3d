// Drills screw holes, bearing seats and robot kit hole patterns into a face of a solid.
import { toMesh } from './kernel.js';
import { bodies } from './splitter.js';
import { SCREWS } from './screws.js';

const EDGE = 1.2, FLOOR = 1;           // least plastic between a hole and an edge, and under a sunk head or nut
const RING = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);

// One hole for a screw. style: 'plain', 'head' (sunk head), 'nut' (nut pocket) or 'insert' (heat-set insert).
// room: added to every width, because printed holes come out a little small. Inserts melt their own way in.
export function screwHole(size, style, room = 0.2) {
  const s = SCREWS[size];
  if (style === 'insert') return { x: 0, y: 0, d: s.insert };
  const hole = { x: 0, y: 0, d: s.close + room };
  if (style === 'head') hole.sunk = { shape: 'round', d: s.head + 0.4 + room, deep: s.headHigh + 0.3 };
  if (style === 'nut') hole.sunk = { shape: 'hex', d: s.nut + 0.1 + room, deep: s.nutHigh + 0.3 };
  return hole;
}
export const insertDepth = (size) => Math.round((SCREWS[size].insertLong + 1) * 10) / 10;
const widest = ({ d, sunk }) => Math.max(d / 2, sunk ? sunk.d / 2 / (sunk.shape === 'hex' ? Math.cos(Math.PI / 6) : 1) : 0);

// The layers of material under each point, looking straight down: lists of { top, bottom }, highest first.
function layers({ positions: p, tris }, points) {
  const cell = 4, bins = new Map(), hits = points.map(() => []);
  points.forEach(([x, y], i) => { const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`; if (!bins.has(k)) bins.set(k, []); bins.get(k).push(i); });
  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of points) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * 3, b = tris[i + 1] * 3, c = tris[i + 2] * 3, ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
    const x0 = Math.max(bx0, Math.min(ax, bx, cx)), x1 = Math.min(bx1, Math.max(ax, bx, cx)), y0 = Math.max(by0, Math.min(ay, by, cy)), y1 = Math.min(by1, Math.max(ay, by, cy)); if (x0 > x1 || y0 > y1) continue;
    const full = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(full) < 1e-12) continue;
    for (let u = Math.floor(x0 / cell); u <= Math.floor(x1 / cell); u++) for (let v = Math.floor(y0 / cell); v <= Math.floor(y1 / cell); v++) for (const k of bins.get(`${u},${v}`) ?? []) {
      const [x, y] = points[k], wb = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / full, wc = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / full;
      if (wb >= 0 && wc >= 0 && wb + wc <= 1) hits[k].push([p[a + 2] + wb * (p[b + 2] - p[a + 2]) + wc * (p[c + 2] - p[a + 2]), full > 0]);
    }
  }
  return hits.map((list) => {
    list.sort((a, b) => b[0] - a[0]); const out = []; let top = null;
    for (const [z, up] of list) if (up) top ??= z; else if (top !== null) { out.push({ top, bottom: z }); top = null; }
    return out;
  });
}

// spot: { point, right, up, out }, a place on the surface with unit axes; `out` points away from it.
// holes: [{ x, y, d, sunk }] around the spot. depth: 'wall' (through the first wall), 'all', or a number of mm.
// Holes with no room are left out. Returns { fits, why, notes, solid }; with `test` nothing is cut.
export function drill(wasm, solid, { spot: { point: c, right: r, up: u, out: o }, holes, depth = 'wall', test = false }) {
  if (typeof depth === 'number' && !(depth >= 0.2 && depth <= 1000)) throw new Error('The depth must be between 0.2 and 1000 mm.');
  if (!holes.length || holes.length > 2500) throw new Error('Use between 1 and 2500 holes.');
  if (holes.some((h) => !(h.d >= 0.5 && h.d <= 500))) throw new Error('Holes must be between 0.5 and 500 mm wide.');
  const { Manifold, CrossSection } = wasm, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Look at it with the spot at the origin and `out` along z.
  const local = solid.transform([r[0], u[0], o[0], 0, r[1], u[1], o[1], 0, r[2], u[2], o[2], 0, -dot(c, r), -dot(c, u), -dot(c, o), 1]), floor = local.boundingBox().min[2];
  // Sample the middle, the rim, and a ring where the edge must not be. Tiny offsets keep off mesh edges.
  const spots = holes.flatMap((h) => { const R = widest(h), at = (x, y) => [x + 0.00137, y + 0.00171]; return [at(h.x, h.y), ...RING.map(([a, b]) => at(h.x + a * R * 0.98, h.y + b * R * 0.98)), ...RING.map(([a, b]) => at(h.x + a * (R + EDGE), h.y + b * (R + EDGE)))]; });
  const seen = layers(toMesh(local), spots), n = 33, tools = [], fits = [], why = { edge: 0, thin: 0 }; let poked = 0;
  // The layer whose top is nearest to height z.
  const nearest = (list, z) => list.reduce((a, b) => (!a || Math.abs(b.top - z) < Math.abs(a.top - z) ? b : a), null);
  holes.forEach((h, i) => {
    const mine = seen.slice(i * n, i * n + n), mid = nearest(mine[0], 0), R = widest(h), no = (reason) => { why[reason]++; fits.push(false); };
    if (!mid || Math.abs(mid.top) > (holes.length > 1 ? 1.5 : 5)) return no('edge');
    const all = mine.map((l) => nearest(l, mid.top)); if (all.some((l) => !l || Math.abs(l.top - mid.top) > Math.max(0.6, R * 0.6))) return no('edge');
    const rim = all.slice(0, 17), high = Math.max(...rim.map((l) => l.top)), low = Math.min(...rim.map((l) => l.top)), under = Math.min(...rim.map((l) => l.bottom)), least = low - Math.max(...rim.map((l) => l.bottom));
    if (h.sunk && least < h.sunk.deep + FLOOR) return no('thin');
    fits.push(true); if (typeof depth === 'number' && least < depth) poked++;
    if (test) return;
    // Stop short of whatever is behind the wall.
    const next = Math.max(-Infinity, ...mine.slice(0, 17).flatMap((l) => l.map((x) => x.top).filter((z) => z < under - 1e-3)));
    const end = depth === 'all' ? floor - 1 : depth === 'wall' ? under - Math.min(0.5, (under - next) / 2) : low - depth;
    const bar = (cs, a, b) => cs.extrude(b - a).translate(h.x, h.y, a), sides = Math.min(128, Math.max(32, Math.ceil(h.d * 4)));
    tools.push(bar(CrossSection.circle(h.d / 2 / Math.cos(Math.PI / sides), sides), end, high + 0.5));
    if (h.sunk) tools.push(bar(h.sunk.shape === 'hex' ? CrossSection.circle(h.sunk.d / 2 / Math.cos(Math.PI / 6), 6).rotate(30) : CrossSection.circle(h.sunk.d / 2, 64), low - h.sunk.deep, high + 0.5));
  });
  const notes = { cut: fits.filter(Boolean).length, left: fits.filter((x) => !x).length, poked, split: false };
  if (test) return { fits, why, notes };
  if (!tools.length) throw new Error(why.thin ? 'The wall is too thin there to sink a head or nut into it.' : 'There is no room for a hole there. It needs a little plastic all the way round.');
  const result = solid.subtract(Manifold.union(tools).transform([...r, 0, ...u, 0, ...o, 0, ...c, 1]));
  if (result.isEmpty()) throw new Error('Nothing would be left after that.');
  notes.split = bodies(wasm, result).length > bodies(wasm, solid).length;
  return { solid: result, fits, why, notes };
}
