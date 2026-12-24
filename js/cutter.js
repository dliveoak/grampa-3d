// "Cut by drawing": a flat, true-to-size view of the model with a drawing layer on top.
import { tidyStroke, sliceRegion, mirrorLoop, viewFrame, areaOf } from './core/carve.js';

const $ = (id) => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
const node = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e; };
const SIDES = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] };
const HINTS = {
  loop: 'Press and draw around the part. Let go and the shape closes itself.',
  corners: 'Click each corner. Click the first corner again, or press Enter, to close the shape.',
  slice: 'Draw a line across the model. Everything on the shaded side is included.',
};

// targets(): the objects to cut. bounds(objects, frame): their extent along right, up and out.
// apply(cut): performs it and resolves to true on success.
export function createCutter({ viewport, targets, bounds, apply, toast, changed }) {
  const svg = $('cut-layer');
  const state = { on: false, side: 'front', out: SIDES.front, tool: 'loop', keep: false, mirror: false, depth: null, marks: [], live: null, pointer: null, pan: null, box: null, frame: null, mid: [0, 0] };
  const pixel = () => viewport.flat ? viewport.flat.half * 2 / Math.max(1, svg.clientHeight) : 1;       // mm per screen pixel
  const at = (e) => { const r = svg.getBoundingClientRect(), f = viewport.flat, s = f.half * 2 / r.height; return [f.x + (e.clientX - r.left - r.width / 2) * s, f.y - (e.clientY - r.top - r.height / 2) * s]; };

  // Fixed when a view is opened, so the mirror line stays put as pieces are cut away.
  const middle = () => state.mid;
  const span = () => Math.hypot(state.box.max[0] - state.box.min[0], state.box.max[1] - state.box.min[1]);
  const toLoop = (m) => (m.tool === 'slice' ? sliceRegion(m.pts, middle(), span() * 1.5 + 50) : m.pts);
  // Every outline to cut, with mirrored copies.
  const loops = (marks = state.marks) => marks.flatMap((m) => { const l = toLoop(m); return state.mirror ? [l, mirrorLoop(l, middle()[0])] : [l]; });

  function aim(refit) {
    const list = targets(); state.frame = viewFrame(state.out);
    state.box = bounds(list, state.frame);
    if (refit) state.mid = [0, 1].map((i) => (state.box.min[i] + state.box.max[i]) / 2);
    viewport.showFlat(list.map((o) => o.id), state.frame, state.box, refit);
  }

  function draw() {
    const f = viewport.flat; if (!state.on || !f) return;
    const w = f.half * 2 * svg.clientWidth / Math.max(1, svg.clientHeight), h = f.half * 2;
    svg.setAttribute('viewBox', `${f.x - w / 2} ${-f.y - h / 2} ${w} ${h}`);
    const path = (pts, closed = true) => `M${pts.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join('L')}${closed ? 'Z' : ''}`;
    const live = state.live?.pts ?? [], shown = loops();
    if (state.live && state.live.tool !== 'corners' && lengthOf(live) > pixel() * 12) shown.push(...loops([state.live]));
    const big = { x: f.x - w, y: -f.y - h, width: w * 2, height: h * 2 };
    const mask = node('mask', { id: 'cut-mask', maskUnits: 'userSpaceOnUse', ...big }, node('rect', { ...big, fill: state.keep ? '#fff' : '#000' }), ...shown.map((l) => node('path', { d: path(l), fill: state.keep ? '#000' : '#fff' })));
    const kids = [node('defs', {}, mask, node('pattern', { id: 'cut-hatch', width: pixel() * 9, height: pixel() * 9, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      node('rect', { width: pixel() * 9, height: pixel() * 9, fill: '#b93a17', opacity: 0.42 }), node('rect', { width: pixel() * 2.5, height: pixel() * 9, fill: '#fff', opacity: 0.5 })))];
    if (shown.length) kids.push(node('rect', { ...big, fill: 'url(#cut-hatch)', mask: 'url(#cut-mask)' }));
    if (state.mirror) kids.push(node('path', { d: `M${middle()[0]} ${-f.y - h}V${-f.y + h}`, class: 'axis' }));
    for (const l of shown) kids.push(node('path', { d: path(l), class: 'line' }));
    if (state.live) {
      if (state.live.tool === 'corners') {
        const pts = state.live.hover ? [...live, state.live.hover] : live;
        kids.push(node('path', { d: path(pts, false), class: 'line' }), ...live.map(([x, y], i) => node('circle', { cx: x, cy: -y, r: pixel() * (i ? 4 : 7), class: i ? 'dot' : 'dot first' })));
      } else if (live.length > 1) kids.push(node('path', { d: path(live, false), class: 'line' }));
    }
    svg.replaceChildren(...kids);
    $('cut-apply').disabled = !state.marks.length; $('cut-undo').disabled = $('cut-clear').disabled = !state.marks.length && !state.live;
  }
  const lengthOf = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

  function finish() {
    const l = state.live; state.live = null; state.pointer = null; if (!l) return;
    const px = pixel();
    const pts = l.tool === 'corners' ? l.pts : tidyStroke(l.pts, px * 1.5, l.tool === 'loop');
    if (l.tool === 'slice' ? pts.length < 2 || lengthOf(pts) < px * 15 : pts.length < 3 || areaOf(pts) < px * px * 40) { if (l.tool !== 'corners' || l.pts.length) toast('That was too small to cut with. Draw a bigger shape.'); }
    else state.marks.push({ tool: l.tool, pts });
    draw();
  }

  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener('pointerdown', (e) => {
    if (e.button === 1 || e.button === 2) { e.preventDefault(); state.pan = [e.clientX, e.clientY]; svg.setPointerCapture(e.pointerId); return; }
    if (e.button || (state.pointer !== null && state.pointer !== e.pointerId)) return;
    const p = at(e);
    if (state.tool === 'corners') {
      state.live ??= { tool: 'corners', pts: [] };
      const [first] = state.live.pts;
      if (state.live.pts.length > 2 && Math.hypot(first[0] - p[0], first[1] - p[1]) < pixel() * 11) return finish();
      state.live.pts.push(p); state.live.hover = null;
    } else { state.live = { tool: state.tool, pts: [p] }; state.pointer = e.pointerId; try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } }
    draw();
  });
  svg.addEventListener('pointermove', (e) => {
    if (state.pan) { const s = pixel(); viewport.moveFlat(-(e.clientX - state.pan[0]) * s, (e.clientY - state.pan[1]) * s); state.pan = [e.clientX, e.clientY]; return draw(); }
    if (!state.live) return;
    if (state.live.tool === 'corners') { if (e.pointerType !== 'touch') { state.live.hover = at(e); draw(); } return; }
    if (e.pointerId !== state.pointer) return;
    const all = e.getCoalescedEvents?.() ?? []; for (const q of all.length ? all : [e]) state.live.pts.push(at(q));
    draw();
  });
  svg.addEventListener('pointerup', (e) => { if (state.pan) { state.pan = null; return; } if (e.pointerId === state.pointer) finish(); });
  svg.addEventListener('pointercancel', (e) => { state.pan = null; if (e.pointerId === state.pointer) { state.live = null; state.pointer = null; draw(); } });
  svg.addEventListener('dblclick', () => { if (state.live?.tool === 'corners' && state.live.pts.length > 2) finish(); });
  svg.addEventListener('wheel', (e) => { e.preventDefault(); viewport.zoomFlat(Math.exp(e.deltaY * 0.0012), at(e)); draw(); }, { passive: false });
  new ResizeObserver(draw).observe(svg.parentElement);

  function sync() {
    document.querySelectorAll('[data-side]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.side === state.side));
    document.querySelectorAll('[data-pen]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.pen === state.tool));
    $('cut-hint').textContent = HINTS[state.tool]; $('cut-keep').value = state.keep ? 'keep' : 'remove'; $('cut-mirror').checked = state.mirror;
    $('cut-through').value = state.depth === null ? 'through' : 'part'; $('cut-depth-row').hidden = state.depth === null || state.keep; $('cut-through').disabled = state.keep; if (state.depth !== null) $('cut-depth').value = state.depth;
    draw();
  }
  document.querySelectorAll('[data-side]').forEach((b) => { b.onclick = () => {
    if (state.marks.length) toast('Switched view, so the uncut drawing was cleared.');
    state.side = b.dataset.side; state.out = SIDES[state.side] ?? viewport.direction(); state.marks = []; state.live = null; aim(true); sync();
  }; });
  document.querySelectorAll('[data-pen]').forEach((b) => { b.onclick = () => { state.tool = b.dataset.pen; state.live = null; sync(); }; });
  $('cut-keep').onchange = (e) => { state.keep = e.target.value === 'keep'; sync(); };
  $('cut-mirror').onchange = (e) => { state.mirror = e.target.checked; sync(); };
  $('cut-through').onchange = (e) => { state.depth = e.target.value === 'part' ? 10 : null; sync(); };
  $('cut-depth').onchange = (e) => { const v = parseFloat(e.target.value); if (v > 0 && v <= 5000) state.depth = v; else toast('Depth must be more than 0 mm.', true); sync(); };
  $('cut-in').onclick = () => { viewport.zoomFlat(0.75); draw(); }; $('cut-out').onclick = () => { viewport.zoomFlat(1.33); draw(); }; $('cut-fit').onclick = () => { const { mid } = state; aim(true); state.mid = mid; draw(); };

  const api = {
    get active() { return state.on; },
    start() { state.on = true; state.marks = []; state.live = null; state.side = 'front'; state.out = SIDES.front; aim(true); sync(); changed(); },
    stop() { if (!state.on) return; state.on = false; state.marks = []; state.live = null; svg.replaceChildren(); viewport.leaveFlat(); changed(); },
    // Called after the document changed (a cut, an undo): show the new shapes from the same spot.
    refresh() { if (!targets().length) return api.stop(); aim(false); draw(); },
    undo() { if (state.live) state.live = null; else if (state.marks.length) state.marks.pop(); else return false; draw(); return true; },
    enter() { if (state.live?.tool === 'corners' && state.live.pts.length > 2) finish(); else if (state.marks.length) api.cut(); },
    escape() { if (state.live) { state.live = null; draw(); } else if (state.marks.length) { state.marks = []; draw(); } else api.stop(); },
    async cut() {
      if (!state.marks.length) return;
      const { min, max } = state.box;
      const ok = await apply({ loops: loops(), frame: state.frame, keep: state.keep, depth: state.keep ? null : state.depth, from: min[2] - 1, to: max[2] + 1 });
      if (ok) { state.marks = []; draw(); }
    },
  };
  $('cut-apply').onclick = api.cut; $('cut-undo').onclick = api.undo; $('cut-clear').onclick = () => { state.marks = []; state.live = null; draw(); }; $('cut-done').onclick = api.stop;
  return api;
}
