// Finds and fine-tunes a spot on a model, with a see-through preview. Shared by "Text and pictures" and "Screw holes".
export const FACES = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k), unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], minus = (a) => a.map((x) => -x);

// Axes for a shape lying on a surface that faces `out`: level on walls, square to the mat on tops.
// Of the four ways round, takes the one that looks upright on screen. `turn` is in degrees.
export function layOn(out, screenUp, turn = 0) {
  const ref = Math.abs(out[2]) > 0.7 ? [0, 1, 0] : [0, 0, 1]; let up = unit(add(ref, out, -dot(ref, out))), right = cross(up, out);
  if (screenUp && Math.abs(out[2]) > 0.7) {
    const ways = [up, right, minus(up), minus(right)]; up = ways.reduce((a, b) => (dot(b, screenUp) > dot(a, screenUp) + 0.01 ? b : a)); right = cross(up, out);
  }
  const a = turn * Math.PI / 180, r = right.map((x, i) => x * Math.cos(a) + up[i] * Math.sin(a));
  return { right: r, up: cross(out, r), out };
}

// The direction to look for the opposite side in. Sloping doors must pair up level, so tilt is ignored.
export function straight(out) {
  if (Math.abs(out[2]) > 0.7) return [0, 0, Math.sign(out[2])];
  const flat = unit([out[0], out[1], 0]), k = Math.abs(flat[0]) > Math.abs(flat[1]) ? 0 : 1;
  return Math.abs(flat[k]) > 0.9 ? [0, 1, 2].map((i) => (i === k ? Math.sign(flat[k]) : 0)) : flat;
}

// shape(): { width, height, picture } in mm, or null while there is nothing to place. need: what to say then.
// measured: count Across and Up from the middle of the model, in half-millimetre steps, instead of from the click.
export function createPlacer({ viewport, toast, objects, chosen, boxOf, shape, need, changed, measured = false }) {
  const at = { on: false, both: false, spot: null, hover: null };
  const middle = (id) => { const b = boxOf(objects().find((o) => o.id === id)); return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2]; };

  // The way the surface faces under the whole shape, not just under the pointer, so bumps do not tilt it.
  function facing(hit) {
    const s = shape(), r = Math.max(1, Math.min(s.width, s.height) * 0.4), { right, up } = layOn(hit.normal), sum = [...hit.normal];
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, from = add(add(add(hit.point, right, r * Math.cos(a)), up, r * Math.sin(a)), hit.normal, r * 2 + 1), h = viewport.cast(from, minus(hit.normal), hit.id);
      if (h && dot(h.normal, hit.normal) > 0.6 && dot(add(h.point, hit.point, -1), hit.normal) > -r * 1.5) sum.forEach((_, k) => { sum[k] += h.normal[k]; });
    }
    const n = unit(sum), flat = n.findIndex((x) => Math.abs(x) > Math.cos(3 * Math.PI / 180));
    return flat < 0 ? n : [0, 1, 2].map((k) => (k === flat ? Math.sign(n[k]) : 0));
  }
  function spotOf(hit, screenUp = viewport.cameraUp()) {
    const spot = { id: hit.id, point: hit.point, out: facing(hit), screenUp, dx: 0, dy: 0, turn: 0 }; if (!measured) return spot;
    const { right, up } = layOn(spot.out, screenUp), off = add(hit.point, middle(hit.id), -1), x = dot(off, right), y = dot(off, up), half = (v) => Math.round(v * 2) / 2 + 0;
    return { ...spot, point: add(add(hit.point, right, -x), up, -y), dx: half(x), dy: half(y) };
  }
  // Applies the nudge and turn, and finds the matching place on the far side if asked.
  function places(spot) {
    const flat = layOn(spot.out, spot.screenUp), f = layOn(spot.out, spot.screenUp, spot.turn), moved = add(add(spot.point, flat.right, spot.dx), flat.up, spot.dy);
    let point = moved;
    if (spot.dx || spot.dy || measured) {
      // Start far out, but also close in, in case something overhangs the surface.
      const hits = (measured ? [100, 3, 0.5] : [100]).map((d) => viewport.cast(add(moved, spot.out, d), minus(spot.out), spot.id)).filter(Boolean), far = (h) => Math.abs(dot(add(h.point, moved, -1), spot.out));
      if (hits.length) point = hits.reduce((a, b) => (far(b) < far(a) - 1e-6 ? b : a)).point;
    }
    const list = [{ point, ...f }];
    if (at.both) {
      const over = straight(spot.out), back = minus(over), h = viewport.cast(add(point, back, 1e4), over, spot.id);
      if (h) { const n = Math.abs(dot(h.normal, back)) > 0.5 ? h.normal : back; list.push({ point: h.point, ...layOn(facing({ ...h, normal: n }), flat.up, spot.turn) }); }
    }
    return list;
  }
  function ghost() { const s = at.spot ?? at.hover, k = shape(); viewport.showGhosts(at.on && s && k?.picture ? places(s) : [], k?.picture ?? null, k?.width ?? 1, k?.height ?? 1); }

  let waiting = null;
  viewport.canvas.addEventListener('pointermove', (e) => {
    if (!at.on || at.spot || e.buttons || !shape() || e.pointerType === 'touch') return;
    if (!waiting) requestAnimationFrame(() => { const p = waiting; waiting = null; if (!at.on || at.spot || !shape()) return; const h = viewport.cast(...viewport.rayAt(p)); at.hover = h && spotOf(h); ghost(); });
    waiting = { clientX: e.clientX, clientY: e.clientY };
  });
  viewport.canvas.addEventListener('pointerleave', () => { if (at.on && at.hover) { at.hover = null; ghost(); } });

  const set = (spot) => { at.spot = spot; at.hover = null; changed(); };
  return Object.assign(at, {
    ghost, places: () => places(at.spot),
    start() { at.on = true; at.spot = at.hover = null; }, stop() { at.on = false; at.spot = at.hover = null; viewport.showGhosts([], null); },
    clear() { set(null); },
    // Forget a spot whose object has gone, after an undo say.
    check() { if (at.spot && !objects().some((o) => o.id === at.spot.id)) at.spot = null; },
    click(e) { if (!shape()) return toast(need); const h = viewport.cast(...viewport.rayAt(e)); if (h) set(spotOf(h)); },
    face(name) {
      const list = objects(), o = list.find((x) => x.id === (at.spot?.id ?? chosen())) ?? list[0]; if (!o) return toast('There is nothing on the mat to put it on.');
      if (!shape()) return toast(need);
      const out = FACES[name], hit = viewport.cast(add(middle(o.id), out, 1e4), minus(out), o.id); if (!hit) return toast('There is no surface in the middle of that side. Click the model instead.');
      // Look at that side, so the result is in view.
      viewport.lookAlong(out); set(spotOf(hit, Math.abs(out[2]) ? [0, 1, 0] : [0, 0, 1]));
    },
  });
}
