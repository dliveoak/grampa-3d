import { Viewport, matrixOf, boundsOf, poseMatrix } from './viewport.js';
import { SHAPES } from './core/shapes.js';
import { MODELS } from './core/library.js';
import { writeSTL } from './core/stl.js';
import { makeZip } from './core/zip.js';
import { packPlates } from './core/splitter.js';
import { openSketch } from './sketch.js';
import { loadState, saveState } from './storage.js';
import { createCutter } from './cutter.js';
import { createMarker } from './marker.js';
import { createDriller } from './driller.js';
import { SCREWS, lengthName } from './core/screws.js';
import { widestHead } from './core/bolts.js';
import { createBrickset } from './brickset.js';
import { createPuzzler } from './puzzler.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style' || k.includes('-')) e.setAttribute(k, v); else e[k] = v;
  }
  e.append(...kids.filter((k) => k != null)); return e;
};
const COLORS = ['#e2572f', '#f0b429', '#4c9bd6', '#8bbf4d', '#c77dba', '#f2ede1', '#49b8a4', '#ee8f9c', '#9a8fd8', '#c79a63', '#a9b4bd', '#f5d76e'];
const PRINTERS = {
  mini: ['Bambu A1 mini, Prusa MINI', [180, 180, 180]], ender: ['Ender 3 and similar', [220, 220, 250]],
  prusa: ['Prusa MK4', [250, 210, 220]], bambu: ['Bambu P1, X1, A1', [256, 256, 256]],
  max: ['CR-10, large format', [300, 300, 400]], custom: ['Other size', null],
};
const JOINT_HINTS = {
  auto: 'Dovetails through walls and sheets, hidden pegs through thick material.',
  dovetail: 'Jigsaw tabs slide together and cannot be pulled straight apart.',
  peg: 'Round pegs in thick material, flat tongues in thin walls. Push together with a drop of glue.',
  dowel: 'Both sides get holes or slots. Print the pins separately and glue them in.',
  tube: 'For hollow models such as car bodies. Tubes are added to the inside wall across each cut, and loose pins run through them. The outside is not changed.',
  m4: 'Pieces overlap at each cut, with a hole through both layers for a screw and a pocket that holds the nut. No glue, and it comes apart again.',
  none: 'Pieces are glued edge to edge.',
};
const fmt = (v, d = 1) => (+v.toFixed(d)).toLocaleString('en', { maximumFractionDigits: d });
const dims = (s) => s.map((v) => fmt(v, 0)).join(' × ') + ' mm';

/* ---------- geometry worker ---------- */
let worker, nextId = 1; const waiting = new Map();
function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id); if (!job) return;
    if (data.progress) return job.progress?.(data.progress);
    waiting.delete(data.id); data.error ? job.reject(new Error(data.error)) : job.resolve(data.result);
  };
  worker.onerror = (e) => { e.preventDefault?.(); for (const j of waiting.values()) j.reject(new Error('The geometry engine could not start. Check the internet connection and reload.')); waiting.clear(); };
}
const ask = (type, payload, progress) => new Promise((resolve, reject) => { const id = nextId++; waiting.set(id, { resolve, reject, progress }); worker.postMessage({ id, type, payload }); });

let busy = 0, busyTimer;
async function working(text, job) {
  if (busy) { toast('Still working on the last thing. One moment.'); return undefined; }
  busy++; $('busy-text').textContent = text; busyTimer = setTimeout(() => { $('busy').hidden = false; }, 250);
  document.body.setAttribute('aria-busy', 'true');
  try { return await job(); } catch (e) { if (e.message !== 'cancelled') { console.error(e); toast(e.message, true); } return undefined; }
  finally { busy--; clearTimeout(busyTimer); $('busy').hidden = true; document.body.removeAttribute('aria-busy'); }
}
$('cancel').onclick = () => { worker.terminate(); const w = [...waiting.values()]; waiting.clear(); startWorker(); w.forEach((j) => j.reject(new Error('cancelled'))); };

let toastTimer;
function toast(text, bad = false) {
  $('toast-text').textContent = text; $('toast').classList.toggle('bad', bad); $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, bad ? 12000 : 6000);
}
addEventListener('unhandledrejection', (e) => toast(`Something went wrong: ${e.reason?.message ?? e.reason}`, true));
$('toast-close').onclick = () => { $('toast').hidden = true; };

/* ---------- document state ---------- */
let doc = { objects: [], selected: [], serial: 1 };
const past = [], future = [];
let tab = 'model', gizmo = 'translate', keepRatio = true;
const split = { printer: 'mini', bed: [180, 180, 180], joint: 'auto', clearance: 0.2, jointSize: 0, screw: 'M4', auto: true, symmetry: true, planes: [], result: null, from: '', colors: [], mode: 'explode', explode: 0, step: null, picked: null, flat: true };

const viewport = new Viewport($('canvas'), {
  onPick: (id, add, e) => {
    if (tab === 'model' && placing()) return placing().click(e);
    if (tab === 'split') { if (split.result) { split.picked = split.picked === id ? null : id; render(); document.querySelector('.piece.on')?.scrollIntoView({ block: 'nearest' }); } return; }
    if (tab === 'puzzle') puzzler.pick(id);
    if (tab === 'model') select(id, add);
  },
  onTransform: (id, t) => update(id, t),
});

function commit(next) { past.push(doc); if (past.length > 60) past.shift(); future.length = 0; doc = { ...doc, ...next }; render(); saveState(doc); }
function undo(from, to) { if (!from.length) return; to.push(doc); doc = from.pop(); render(); saveState(doc); }
const update = (id, patch) => commit({ objects: doc.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
const chosen = () => doc.selected.map((id) => doc.objects.find((o) => o.id === id)).filter(Boolean);
const find = (id) => doc.objects.find((o) => o.id === id);
function select(id, add) {
  let s = id == null ? (add ? doc.selected : []) : add ? (doc.selected.includes(id) ? doc.selected.filter((x) => x !== id) : [...doc.selected, id]) : [id];
  doc = { ...doc, selected: s }; render();
}

const boundsCache = new WeakMap();
const localBounds = (o) => { if (!boundsCache.has(o.mesh)) boundsCache.set(o.mesh, boundsOf(o.mesh)); return boundsCache.get(o.mesh); };
const worldBounds = (o) => boundsOf(o.mesh, matrixOf(o));
const localSize = (o) => { const b = localBounds(o); return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z]; };

// Put the pivot at the bottom centre of a mesh, so turning and resizing feel natural.
function recentre(mesh) {
  const b = boundsOf(mesh), c = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.min.z];
  const p = Float32Array.from(mesh.positions, (v, i) => v - c[i % 3]);
  return { mesh: { positions: p, tris: mesh.tris }, pos: c };
}
function makeObject(name, mesh, extra = {}) {
  const id = doc.serial;
  doc = { ...doc, serial: id + 1 };
  return { id, name, mesh, color: COLORS[(id - 1) % COLORS.length], visible: true, watertight: true, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], ...extra };
}
const uniqueName = (base) => { const names = new Set(doc.objects.map((o) => o.name)); if (!names.has(base)) return base; let i = 2; while (names.has(`${base} ${i}`)) i++; return `${base} ${i}`; };
const itemOf = (o) => ({ mesh: o.mesh, matrix: matrixOf(o).toArray() });

/* ---------- modelling actions ---------- */
const defaults = (params) => Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v[1]]));
// Stand new shapes beside what is already there, so nothing appears hidden inside something else.
function beside(mesh) {
  const vis = doc.objects.filter((o) => o.visible); if (!vis.length) return 0;
  return Math.ceil(Math.max(...vis.map((o) => worldBounds(o).max.x)) + 15 - boundsOf(mesh).min.x);
}
async function addShape(kind) {
  const def = MODELS[kind] ?? SHAPES[kind], params = defaults(def.params);
  const r = await working(`Making ${def.label.toLowerCase()}…`, () => ask('shape', { kind, params })); if (!r) return;
  const o = makeObject(uniqueName(def.label), r.mesh, { kind, params, pos: [MODELS[kind] ? 0 : beside(r.mesh), 0, 0], ...(def.color ? { color: def.color } : {}) });
  // A whole model takes centre stage: whatever was on the mat is hidden, not removed.
  const hide = MODELS[kind] && doc.objects.some((x) => x.visible);
  commit({ objects: [...doc.objects.map((x) => (hide ? { ...x, visible: false } : x)), o], selected: [o.id] });
  viewport.view(MODELS[kind] ? 'iso' : 'fit');
  if (hide) toast(`${def.label} added. Other objects are hidden; press Show to bring them back.`);
}
async function setParam(o, key, value) {
  const params = { ...o.params, [key]: value };
  const r = await working('Rebuilding…', () => ask('shape', { kind: o.kind, params }));
  if (r) update(o.id, { params, mesh: r.mesh }); else render();
}
async function openFiles(files) {
  closeTools();
  for (const file of files) {
    if (!/\.stl$/i.test(file.name)) { toast(`${file.name} is not an STL file.`, true); continue; }
    const r = await working(`Opening ${file.name}…`, async () => ask('importSTL', { buffer: await file.arrayBuffer() })); if (!r) continue;
    const { mesh } = recentre(r.mesh), o = makeObject(uniqueName(file.name.replace(/\.stl$/i, '')), mesh, { kind: 'import', watertight: r.watertight });
    commit({ objects: [...doc.objects, o], selected: [o.id] });
    // A fresh upload usually replaces the demo in the user's mind, so hide other things rather than overlap them.
    if (doc.objects.length > 1) { doc = { ...doc, objects: doc.objects.map((x) => (x.id === o.id ? x : { ...x, visible: false })) }; render(); saveState(doc); }
    viewport.view('iso');
    const s = localSize(o), biggest = Math.max(...s), n = r.notes;
    if (!r.watertight) toast('This STL has gaps that could not be closed, so it can be viewed but not split or combined.', true);
    else if (biggest < 12) toast(`Opened at ${dims(s)}. That is tiny. If it was drawn in inches, use “Inches to mm” on the right.`);
    else toast(`Opened ${o.name}, ${dims(s)}.` + (n && (n.holesFilled || n.flipped || n.removed) ? ' Repaired some faulty triangles.' : '') + (doc.objects.length > 1 ? ' Other objects are hidden.' : ''));
  }
}
async function combine(op) {
  const list = chosen(); if (list.length < 2) return;
  const word = { union: 'Joined shape', subtract: list[0].name, intersect: 'Overlap', hull: 'Wrapped shape' }[op];
  const r = await working('Combining…', () => ask('combine', { op, items: list.map(itemOf) })); if (!r) return;
  const { mesh, pos } = recentre(r.mesh), rest = doc.objects.filter((o) => !doc.selected.includes(o.id));
  const o = makeObject(word, mesh, { kind: 'solid', pos, color: list[0].color });
  commit({ objects: [...rest, o], selected: [o.id] });
}
const actions = {
  duplicate: () => { const made = chosen().map((o) => ({ ...makeObject(uniqueName(o.name), o.mesh), ...o, id: doc.serial - 1, name: uniqueName(o.name), pos: [o.pos[0] + 15, o.pos[1] - 15, o.pos[2]] })); commit({ objects: [...doc.objects, ...made], selected: made.map((o) => o.id) }); },
  remove: () => commit({ objects: doc.objects.filter((o) => !doc.selected.includes(o.id)), selected: [] }),
  centre: () => { const list = chosen(), box = list.reduce((b, o) => b.union(worldBounds(o)), worldBounds(list[0])); const dx = (box.min.x + box.max.x) / 2, dy = (box.min.y + box.max.y) / 2; commit({ objects: doc.objects.map((o) => (doc.selected.includes(o.id) ? { ...o, pos: [o.pos[0] - dx, o.pos[1] - dy, o.pos[2]] } : o)) }); },
  drop: () => commit({ objects: doc.objects.map((o) => (doc.selected.includes(o.id) ? { ...o, pos: [o.pos[0], o.pos[1], o.pos[2] - worldBounds(o).min.z] } : o)) }),
  mirror: (axis) => commit({ objects: doc.objects.map((o) => {
    if (!doc.selected.includes(o.id)) return o;
    // Bake the pose, flip about the object's own middle, and reverse triangle winding.
    const m = matrixOf(o), b = worldBounds(o), mid = axis ? (b.min.y + b.max.y) / 2 : (b.min.x + b.max.x) / 2, e = m.elements, p = o.mesh.positions, q = new Float32Array(p.length), t = Uint32Array.from(o.mesh.tris);
    for (let i = 0; i < p.length; i += 3) { for (let r = 0; r < 3; r++) q[i + r] = e[r] * p[i] + e[4 + r] * p[i + 1] + e[8 + r] * p[i + 2] + e[12 + r]; q[i + axis] = 2 * mid - q[i + axis]; }
    for (let i = 0; i < t.length; i += 3) { const x = t[i]; t[i] = t[i + 1]; t[i + 1] = x; }
    const r = recentre({ positions: q, tris: t });
    return { ...o, kind: 'solid', params: undefined, mesh: r.mesh, pos: r.pos, rot: [0, 0, 0], scale: [1, 1, 1] };
  }) }),
  separate: async () => {
    const [o] = chosen(), r = await working('Separating…', () => ask('separate', { item: itemOf(o) })); if (!r) return;
    if (r.length < 2) return toast(`${o.name} is already a single piece.`);
    if (r.length > 60) return toast(`That would make ${r.length} objects, which is too many to handle one by one.`, true);
    const made = r.map((x, i) => { const c = recentre(x.mesh); return makeObject(`${o.name} part ${i + 1}`, c.mesh, { kind: 'solid', pos: c.pos }); });
    commit({ objects: [...doc.objects.filter((x) => x.id !== o.id), ...made], selected: made.map((x) => x.id) });
  },
};

/* ---------- cut by drawing ---------- */
const cutTargets = () => { const s = chosen().filter((o) => o.visible); return s.length ? s : doc.objects.filter((o) => o.visible); };
const cutter = createCutter({
  viewport, toast, targets: cutTargets, changed: () => render(),
  bounds(list, { right, up, out }) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], axes = [right, up, out];
    for (const o of list) {
      const e = matrixOf(o).elements, p = o.mesh.positions;
      for (let i = 0; i < p.length; i += 3) {
        const w = [0, 1, 2].map((r) => e[r] * p[i] + e[4 + r] * p[i + 1] + e[8 + r] * p[i + 2] + e[12 + r]);
        for (let k = 0; k < 3; k++) { const v = w[0] * axes[k][0] + w[1] * axes[k][1] + w[2] * axes[k][2]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
      }
    }
    return { min, max };
  },
  async apply(cut) {
    const list = cutTargets(), r = await working('Cutting…', () => ask('carve', { items: list.map(itemOf), cut })); if (!r) return false;
    let loose = 0; const next = new Map(), gone = new Set();
    list.forEach((o, i) => {
      const x = r.items[i]; if (!x) return;
      if (x.empty) { gone.add(o.id); return; }
      const { mesh, pos } = recentre(x.mesh); loose = Math.max(loose, x.parts);
      // The shape is no longer described by its original sizes, so those settings go.
      next.set(o.id, { ...o, kind: 'solid', params: undefined, mesh, pos, rot: [0, 0, 0], scale: [1, 1, 1] });
    });
    commit({ objects: doc.objects.filter((o) => !gone.has(o.id)).map((o) => next.get(o.id) ?? o), selected: doc.selected.filter((id) => !gone.has(id)) });
    toast(`Cut away ${r.removed >= 1000 ? `${fmt(r.removed / 1000)} cm³` : `${fmt(r.removed)} mm³`}.${loose > 1 ? ` The model is now in ${loose} loose parts; “Separate loose parts” makes each its own object.` : ''}`);
    return true;
  },
});
function startCut() {
  const list = cutTargets(); if (!list.length) return toast('There is nothing on the mat to cut.');
  const open = list.find((o) => !o.watertight); if (open) return toast(`${open.name} has gaps in its surface, so it cannot be cut.`, true);
  cutter.start();
}
$('start-cut').onclick = startCut;

/* ---------- text and pictures, screw holes ---------- */
// The shape is no longer described by its original sizes, so those settings go.
function reshape(id, raw) {
  const { mesh, pos } = recentre(raw);
  commit({ objects: doc.objects.map((x) => (x.id === id ? { ...x, kind: 'solid', params: undefined, mesh, pos, rot: [0, 0, 0], scale: [1, 1, 1] } : x)) });
}
const placing = () => (marker.active ? marker : driller.active ? driller : null);
const closeTools = () => { cutter.stop(); marker.stop(); driller.stop(); };
const marker = createMarker({
  viewport, el, toast, changed: () => render(), objects: () => doc.objects.filter((o) => o.visible), chosen: () => chosen()[0]?.id, boxOf: (o) => worldBounds(o),
  async apply(id, how) {
    const o = find(id); if (!o?.watertight) { toast(`${o?.name ?? 'That model'} has gaps in its surface, so nothing can be added to it.`, true); return null; }
    const r = await working('Adding it to the model…', () => ask('decal', { item: itemOf(o), ...how })); if (!r) return null;
    reshape(id, r.mesh); return r.notes;
  },
  async sign(name, how) {
    const r = await working('Making it…', () => ask('sign', how)); if (!r) return null;
    const { mesh } = recentre(r.mesh), o = makeObject(uniqueName(name), mesh, { kind: 'solid', pos: [beside(mesh), 0, 0] });
    commit({ objects: [...doc.objects, o], selected: [o.id] }); return r.notes;
  },
});
$('start-mark').onclick = () => { closeTools(); marker.start(); };
const driller = createDriller({
  viewport, el, toast, changed: () => render(), objects: () => doc.objects.filter((o) => o.visible), chosen: () => chosen()[0]?.id, boxOf: (o) => worldBounds(o),
  test: async (id, how) => { const o = find(id); return o?.watertight ? ask('holes', { item: itemOf(o), ...how, test: true }) : null; },
  async apply(id, how) {
    const o = find(id); if (!o?.watertight) { toast(`${o?.name ?? 'That model'} has gaps in its surface, so it cannot be drilled.`, true); return null; }
    const r = await working('Drilling…', () => ask('holes', { item: itemOf(o), ...how })); if (!r) return null;
    reshape(id, r.mesh); return r.notes;
  },
});
$('start-hole').onclick = () => { closeTools(); driller.start(); };
$('to-bricks').onclick = () => { setTab('bricks'); brickset.build(); };

/* ---------- brick sets and puzzles ---------- */
const TABS = ['model', 'split', 'bricks', 'puzzle'];
const workshop = {
  // The same printer as on the Split tab, so it only has to be chosen once.
  printer: {
    list: Object.entries(PRINTERS).map(([k, [label]]) => [k, label]), get key() { return split.printer; }, get bed() { return split.bed; },
    choose(k) { split.printer = k; if (PRINTERS[k][1]) split.bed = [...PRINTERS[k][1]]; }, resize(i, v) { split.bed = split.bed.with(i, v); split.printer = 'custom'; },
  },
  viewport, el, ask, working, toast, targets: cutTargets, changed: () => render(), download: (...a) => download(...a), slug: (s) => slug(s),
  nameOf: (list) => (list.length === 1 ? list[0].name : 'My model'),
  payload: (list) => list.map((o) => ({ ...itemOf(o), inverse: matrixOf(o).invert().toArray(), color: o.color, kind: o.kind, params: o.params })),
  signature: () => cutTargets().map((o) => [o.id, o.pos, o.rot, o.scale, o.params, o.color, o.mesh.tris.length]),
  addSolid(name, mesh, color) {
    const o = makeObject(uniqueName(name), mesh, { kind: 'solid', color });
    commit({ objects: [...doc.objects.map((x) => ({ ...x, visible: false })), o], selected: [o.id] }); setTab('model'); viewport.view('iso'); toast('Added as one solid. Other objects are hidden.');
  },
};
const brickset = createBrickset(workshop), puzzler = createPuzzler({ ...workshop, COLORS });
$('to-puzzle').onclick = () => { setTab('puzzle'); puzzler.build(); };

/* ---------- files out ---------- */
function download(data, name, type = 'model/stl') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model';
async function downloadModel() {
  const list = chosen().length ? chosen() : doc.objects.filter((o) => o.visible); if (!list.length) return toast('There is nothing to download yet.');
  const name = list.length === 1 ? list[0].name : 'model';
  let meshes = list.map((o) => ({ ...o.mesh, matrix: matrixOf(o).toArray() }));
  if (list.length > 1 && list.every((o) => o.watertight)) { const r = await working('Preparing STL…', () => ask('combine', { op: 'union', items: list.map(itemOf) })); if (!r) return; meshes = [r.mesh]; }
  download(writeSTL(meshes, name), `${slug(name)}.stl`);
}
const pieceFile = (p) => `piece-${String(p.id).padStart(2, '0')}.stl`;
const pieceSTL = (p) => writeSTL({ ...p.mesh, matrix: split.flat ? poseMatrix(p.pose).toArray() : undefined }, `piece ${p.id}`);
function pinSTL() {
  const items = split.result.pins.flatMap((g) => g.items).map((it, i) => ({ key: i, size: it.pose.size, it })), bed = split.result.options.bed, pack = packPlates(items, bed, 2, 4);
  return writeSTL(items.map(({ key, it }) => { const a = pack.at.get(key); return { ...it.mesh, matrix: poseMatrix(it.pose, a.x + a.plate * (bed[0] + 20), a.y).toArray() }; }), 'pins');
}
const names = (ids) => (ids.length === 1 ? `piece ${ids[0]}` : `pieces ${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`);
function pegWords({ count, flat }, pre = '') {
  const word = (n, w) => (n ? `${n} ${pre}${w}${n > 1 ? 's' : ''}` : null);
  return [word(count - flat, pre ? 'round pin' : 'round peg'), word(flat, pre ? 'flat pin' : 'flat tongue')].filter(Boolean).join(' and ');
}
// [12, 10, 12] becomes "1 M4 × 10 mm screw and 2 M4 × 12 mm screws". Sizes come from the split that is showing.
const tally = (lengths) => [...new Set(lengths)].sort((a, b) => a - b).map((l) => [l, lengths.filter((x) => x === l).length]);
const screwOf = (l, x = '×') => { const s = split.result.options.screw; return `${SCREWS[s].label} ${x} ${lengthName(s, l)}`; };
const screwWords = (lengths) => tally(lengths).map(([l, n]) => `${n} ${screwOf(l)} screw${n > 1 ? 's' : ''}`).join(' and ');
function stepText(s) {
  const cap = (t) => t[0].toUpperCase() + t.slice(1), n = s.count;
  const way = { X: 'left-right (X)', Y: 'front-back (Y)', Z: 'up-down (Z)' }[s.slide];
  if (s.type === 'dovetail') return `${cap(names(s.a))}: slide ${way} into ${names(s.b)}. ${n} dovetail${n > 1 ? 's' : ''}.`;
  if (s.type === 'peg') return `${cap(names(s.a))}: push ${way} into ${names(s.b)}. ${pegWords(s)}, add glue.`;
  if (s.type === 'tube') return `${cap(names(s.a))}: line up with ${names(s.b)} and push ${n} pin${n > 1 ? 's' : ''} through the inside tubes. Add glue.`;
  if (s.type === 'm4') return `${cap(names(s.a))}: press the nut${n > 1 ? 's' : ''} into ${n > 1 ? 'their pockets' : 'its pocket'}, slide ${way} to overlap ${names(s.b)}, and fasten with ${screwWords(s.screws)}.`;
  if (s.type === 'dowel') return `${cap(names(s.a))}: join to ${names(s.b)} with ${pegWords(s, 'loose ')} and glue.`;
  return `${cap(names(s.a))}: glue edge to edge with ${names(s.b)}. No joint here.`;
}
function downloadZip() {
  const r = split.result, o = r.options;
  const text = [`Assembly guide: ${split.name}`, '', `${r.pieces.length} pieces for a ${o.bed.join(' x ')} mm printer. Gap per side: ${o.clearance} mm. All sizes in millimetres.`,
    split.flat ? 'Files are already turned the way they should sit on the bed.' : 'Files keep their position in the finished model.', '',
    'PIECES', ...r.pieces.map((p) => `  ${pieceFile(p)}   ${p.size.map((v) => v.toFixed(1)).join(' x ')}   ${(p.volume / 1000).toFixed(1)} cm3${p.fits ? '' : '   TOO BIG FOR THIS PRINTER'}`),
    ...(r.pins.length ? ['', 'LOOSE PINS (pins.stl holds all of them)', ...r.pins.map((g) => `  ${g.count} x ${g.width > g.dia + 0.1 ? `flat, ${g.dia} mm thick, ${g.width.toFixed(0)} mm wide` : `round, ${g.dia} mm diameter`}, ${g.len.toFixed(0)} mm long`)] : []),
    ...(r.screws.length ? ['', `SCREWS TO BUY (any head up to ${widestHead(o.screw)} mm wide)`, ...tally(r.screws.map((x) => x.length)).map(([l, n]) => `  ${n} x ${screwOf(l, 'x')} screw`), `  ${r.screws.length} x ${SCREWS[o.screw].label} nut (standard hex, ${fmt(SCREWS[o.screw].nut)} mm across)`] : []),
    '', 'PUT IT TOGETHER IN THIS ORDER', ...r.steps.map((s, i) => `  ${i + 1}. ${stepText(s)}`), '', 'Print two small neighbouring pieces first to check the fit.', ''].join('\r\n');
  const files = r.pieces.map((p) => ({ name: pieceFile(p), data: pieceSTL(p) }));
  if (r.pins.length) files.push({ name: 'pins.stl', data: pinSTL() });
  files.push({ name: 'ASSEMBLY.txt', data: text });
  download(makeZip(files), `${slug(split.name)}-pieces.zip`);
}

/* ---------- splitting ---------- */
const sourceObjects = () => { const s = chosen().filter((o) => o.visible); return s.length ? s : doc.objects.filter((o) => o.visible); };
const signature = () => JSON.stringify([sourceObjects().map((o) => [o.id, o.pos, o.rot, o.scale, o.params, o.mesh.tris.length]), split.bed, split.joint, split.clearance, split.jointSize, split.screw, split.auto, split.symmetry, split.planes]);
async function runSplit() {
  const list = sourceObjects(); if (!list.length) return toast('There is nothing on the mat to split.');
  const open = list.find((o) => !o.watertight); if (open) return toast(`${open.name} has gaps in its surface, so it cannot be split.`, true);
  const sig = signature(), { bed, joint, clearance, jointSize, screw, auto, symmetry, planes } = split;
  const r = await working('Finding the best cuts…', () => ask('split', { items: list.map(itemOf), options: { bed, joint, clearance, jointSize, screw, auto, symmetry, planes } }, (p) => { $('busy-text').textContent = `Cutting: ${p.pieces} pieces so far…`; }));
  if (!r) return;
  Object.assign(split, { result: r, from: sig, name: list.length === 1 ? list[0].name : 'model', colors: r.pieces.map((_, i) => COLORS[i % COLORS.length]), mode: 'explode', step: null, picked: null, explode: 0, plates: null });
  viewport.setResult(r, split.colors);
  // Frame the spread-out layout first, then animate into it.
  if (r.pieces.length > 1) split.explode = 0.35;
  render(); viewport.view('iso');
  if (r.pieces.length > 1) animate(0, 0.35, 900);
}
let anim = 0;
function animate(from, to, ms) {
  cancelAnimationFrame(anim);
  const set = (v) => { split.explode = v; $('explode').value = v; showView(); };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return set(to);
  const t0 = performance.now(), tick = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / ms)); set(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) anim = requestAnimationFrame(tick); };
  set(from); anim = requestAnimationFrame(tick);
}
function plates() {
  if (split.plates) return split.plates;
  const r = split.result, bed = r.options.bed, pins = r.pins.flatMap((g) => g.items);
  const p = packPlates([...r.pieces.map((x) => ({ key: `p${x.id}`, size: x.pose.size })), ...pins.map((x, i) => ({ key: `n${i}`, size: x.pose.size }))], bed, r.options.margin);
  const cols = Math.ceil(Math.sqrt(p.count)), rows = Math.ceil(p.count / cols), gap = 25;
  p.spots = Array.from({ length: p.count }, (_, i) => [(i % cols - cols / 2) * (bed[0] + gap), (rows / 2 - 1 - Math.floor(i / cols)) * (bed[1] + gap)]);
  return (split.plates = p);
}

/* ---------- rendering ---------- */
function showView() {
  if (tab === 'bricks') { if (brickset.set) brickset.show(); else viewport.showModel(doc.objects, [], gizmo, false); return; }
  if (tab === 'puzzle') { if (puzzler.puzzle) puzzler.show(); else viewport.showModel(doc.objects, [], gizmo, false); return; }
  if (tab === 'model' && cutter.active) { viewport.showModel(doc.objects, [], gizmo, false); cutter.refresh(); }
  else if (tab === 'model' && placing()) { viewport.showModel(doc.objects, [], gizmo, false); placing().refresh(); }
  else if (tab === 'model') viewport.showModel(doc.objects, doc.selected, gizmo, $('snap').checked);
  else {
    if (!split.result) viewport.showModel(doc.objects, [], gizmo, false);
    viewport.showSplit({ mode: split.mode, explode: split.explode, step: split.step, picked: split.picked, plates: split.result && split.mode === 'plates' ? plates() : null, bed: split.result?.options.bed ?? split.bed, planes: split.planes, source: sourceObjects().map((o) => o.id) });
  }
}
function render() {
  document.body.dataset.tab = tab;
  for (const t of TABS) { $(`tab-${t}`).setAttribute('aria-selected', tab === t); $(`left-${t}`).hidden = $(`right-${t}`).hidden = tab !== t; }
  const cutting = tab === 'model' && cutter.active;
  const marking = tab === 'model' && !!placing(); $('left-mark').hidden = !marking || !marker.active; $('left-hole').hidden = !marking || !driller.active;
  if (cutting || marking) $('left-model').hidden = true;
  $('left-cut').hidden = $('cut-layer').toggleAttribute('hidden', !cutting); $('cut-bar').hidden = !cutting; $('camera-bar').hidden = cutting; $('right-model').inert = cutting || marking;
  if (cutting) { const c = cutTargets(); $('cut-target').textContent = c.length === 1 ? c[0].name : `${c.length} objects at once`; }
  $('gizmo-bar').hidden = tab !== 'model' || cutting || marking; $('split-bar').hidden = tab !== 'split' || !split.result; $('empty').hidden = doc.objects.length > 0;
  $('undo').disabled = !past.length; $('redo').disabled = !future.length;
  const list = chosen(), n = list.length;
  $('save').textContent = tab === 'puzzle' && puzzler.puzzle ? 'Download the puzzle' : tab === 'bricks' && brickset.set ? 'Download the set' : tab === 'split' && split.result ? 'Download all pieces' : n && tab === 'model' ? 'Download selected' : 'Download STL'; $('save').disabled = !doc.objects.length;
  const closed = list.every((o) => o.watertight);
  $('combine-hint').textContent = n < 2 ? 'Click one shape, then Shift-click others.' : `${n} selected. First: ${list[0].name}.`;
  document.querySelectorAll('[data-op]').forEach((b) => { b.disabled = n < 2 || !closed; });
  for (const id of ['duplicate', 'remove', 'mirror-x', 'mirror-y', 'centre', 'drop']) $(id).disabled = !n;
  $('separate').disabled = n !== 1 || !closed;
  document.querySelectorAll('[data-gizmo]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.gizmo === gizmo));
  $('brick-bar').hidden = tab !== 'bricks' || !brickset.set; $('puzzle-bar').hidden = tab !== 'puzzle' || !puzzler.puzzle;
  if (tab === 'model') { renderObjects(); renderProps(list); } else if (tab === 'bricks') brickset.render(); else if (tab === 'puzzle') puzzler.render(); else { renderSplitPanel(); renderResults(); }
  showView();
}
function renderObjects() {
  $('objects').replaceChildren(...(doc.objects.length ? doc.objects.map((o) => el('li', { className: `${doc.selected.includes(o.id) ? 'on' : ''} ${o.visible ? '' : 'off'}` },
    el('button', { className: 'name', onclick: (e) => select(o.id, e.shiftKey || e.ctrlKey || e.metaKey) }, el('span', { className: 'dot', style: `background:${o.color}` }), el('span', { textContent: o.name })),
    el('button', { className: 'plain', textContent: o.visible ? 'Hide' : 'Show', 'aria-label': `${o.visible ? 'Hide' : 'Show'} ${o.name}`, onclick: () => update(o.id, { visible: !o.visible }) }))) : [el('li', { className: 'hint', textContent: 'Nothing yet.' })]));
}
function numberField(label, value, onchange, { min = -10000, max = 10000, step = 1, digits = 2 } = {}) {
  const input = el('input', { type: 'number', value: +(+value).toFixed(digits), min, max, step: step === 1 ? 'any' : step });
  input.addEventListener('change', () => { const v = parseFloat(input.value); if (!Number.isFinite(v) || v < min || v > max) { toast(`${label} must be between ${min} and ${max}.`, true); input.value = +(+value).toFixed(digits); return; } onchange(v); });
  return el('label', {}, label, input);
}
function renderProps(list) {
  const box = $('props'); box.hidden = !list.length; if (!list.length) return;
  if (list.length > 1) { box.replaceChildren(el('h2', { textContent: `${list.length} shapes selected` }), el('p', { className: 'hint', textContent: `“Cut from the first” keeps ${list[0].name} and removes the others from it.` })); return; }
  const [o] = list, kids = [], size = localSize(o), axis = ['X', 'Y', 'Z'];
  const nameBox = el('input', { type: 'text', value: o.name, maxLength: 60 }); nameBox.onchange = () => update(o.id, { name: nameBox.value.trim() || o.name });
  kids.push(el('h2', { textContent: 'Properties' }), el('label', {}, 'Name', nameBox));
  if (!o.watertight) kids.push(el('p', { className: 'warn', textContent: 'The surface has gaps, so this model cannot be split or combined. Repair it in your slicer or CAD program and open it again.' }));
  const defs = (MODELS[o.kind] ?? SHAPES[o.kind])?.params;
  const about = MODELS[o.kind]?.about; if (about) kids.push(el('p', { className: 'stale', textContent: typeof about === 'function' ? about(o.params) : about }));
  if (defs && o.params && Object.keys(defs).length) {
    const nums = Object.entries(defs).filter(([, d]) => typeof d[1] === 'number');
    kids.push(el('h3', { textContent: 'Shape (mm)' }), el('div', { className: 'pair' }, ...nums.map(([k, d]) => numberField(d[0], o.params[k], (v) => setParam(o, k, v), { min: d[2] ?? 0.5, max: 5000 }))));
    for (const [k, d] of Object.entries(defs)) if (typeof d[1] === 'boolean') { const c = el('input', { type: 'checkbox', checked: o.params[k] }); c.onchange = () => setParam(o, k, c.checked); kids.push(el('label', { className: 'check' }, c, d[0])); }
  }
  const triple = (get, set, opts) => el('div', { className: 'three' }, ...axis.map((a, i) => numberField(a, get(i), (v) => set(i, v), opts)));
  kids.push(el('h3', { textContent: 'Position (mm)' }), triple((i) => o.pos[i], (i, v) => update(o.id, { pos: o.pos.with(i, v) })));
  kids.push(el('h3', { textContent: 'Rotation (degrees)' }), triple((i) => o.rot[i], (i, v) => update(o.id, { rot: o.rot.with(i, v) })));
  const ratio = el('input', { type: 'checkbox', checked: keepRatio }); ratio.onchange = () => { keepRatio = ratio.checked; };
  kids.push(el('h3', { textContent: 'Overall size (mm)' }), triple((i) => size[i] * o.scale[i], (i, v) => { const k = v / (size[i] * o.scale[i]); update(o.id, { scale: keepRatio ? o.scale.map((s) => s * k) : o.scale.with(i, o.scale[i] * k) }); }, { min: 0.1 }), el('label', { className: 'check' }, ratio, 'Keep proportions'));
  if (o.kind === 'import') kids.push(el('button', { textContent: 'Inches to mm (× 25.4)', onclick: () => { update(o.id, { scale: o.scale.map((s) => s * 25.4) }); viewport.view('fit'); } }));
  const color = el('input', { type: 'color', value: o.color }); color.onchange = () => update(o.id, { color: color.value });
  kids.push(el('label', { className: 'check' }, color, 'Color'), el('p', { className: 'hint', textContent: `${(o.mesh.tris.length / 3).toLocaleString('en')} triangles` }));
  box.replaceChildren(...kids);
}
function renderSplitPanel() {
  const src = sourceObjects();
  if (src.length) {
    const b = src.reduce((a, o) => a.union(worldBounds(o)), worldBounds(src[0])), s = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];
    split.box = b; $('split-source').textContent = `${src.length === 1 ? src[0].name : `${src.length} objects, joined`}: ${dims(s)}`;
  } else $('split-source').textContent = 'Nothing on the mat yet.';
  $('printer').value = split.printer; ['x', 'y', 'z'].forEach((a, i) => { $(`bed-${a}`).value = split.bed[i]; });
  $('joint').value = split.joint; $('joint-hint').textContent = JOINT_HINTS[split.joint]; $('clearance').value = split.clearance; $('clear-out').textContent = `${split.clearance.toFixed(2)} mm`;
  $('joint-size').value = split.jointSize; $('auto').checked = split.auto; $('symmetry').checked = split.symmetry; $('symmetry').disabled = !split.auto; $('split').disabled = !src.length;
  $('clearance').disabled = split.joint === 'none'; $('joint-size').disabled = split.joint === 'none'; $('joint-size-row').hidden = split.joint === 'm4'; $('joint-screw-row').hidden = split.joint !== 'm4'; $('joint-screw').value = split.screw;
  $('planes').replaceChildren(...split.planes.map((p, i) => {
    const a = 'xyz'[p.axis], lo = split.box ? Math.ceil(split.box.min[a]) + 2 : -100, hi = split.box ? Math.floor(split.box.max[a]) - 2 : 100;
    const slide = el('input', { type: 'range', min: lo, max: hi, step: 1, value: p.position, 'aria-label': `Cut ${i + 1} position` }), num = el('input', { type: 'number', value: p.position, step: 'any', 'aria-label': `Cut ${i + 1} position in mm` });
    const set = (v, done) => { if (!Number.isFinite(v)) return; split.planes = split.planes.with(i, { ...p, position: v }); num.value = v; slide.value = v; clearResult(); done ? render() : showView(); };
    slide.oninput = () => set(+slide.value); slide.onchange = () => set(+slide.value, true); num.onchange = () => set(parseFloat(num.value), true);
    return el('div', { className: 'plane' }, el('strong', { textContent: `Cut across ${a.toUpperCase()}` }), slide, num, el('button', { className: 'plain', textContent: 'Remove', onclick: () => { split.planes = split.planes.toSpliced(i, 1); clearResult(); render(); } }));
  }));
}
function clearResult() { if (split.result) { split.result = null; split.step = null; split.picked = null; viewport.setResult(null); } }
function renderResults() {
  const r = split.result, box = $('results');
  if (!r) { box.replaceChildren(el('section', {}, el('h2', { textContent: 'Pieces' }), el('p', { className: 'hint', textContent: 'Choose your printer, then press “Split into pieces”. Each piece will fit the printer, and you will get the order to put them together.' }))); return; }
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === split.mode)); $('explode-label').hidden = split.mode === 'plates';
  const tooBig = r.pieces.filter((p) => !p.fits), butt = r.options.joint === 'none' ? [] : r.steps.filter((s) => s.type === 'butt'), badFit = r.steps.filter((s) => !s.check.seated || !s.check.slides);
  const locks = r.steps.filter((s) => s.check.locks).length, plateCount = plates().count, joints = r.steps.reduce((n, s) => n + s.count, 0), pins = r.pins.reduce((n, g) => n + g.count, 0);
  const head = el('section', {}, el('p', { className: 'big', textContent: r.pieces.length === 1 ? 'Fits in one piece' : `${r.pieces.length} pieces` }),
    split.from !== signature() ? el('p', { className: 'stale', textContent: 'The model or settings changed since this split. Split again to update.' }) : null,
    el('dl', { className: 'facts' }, ...[['Seams', r.steps.length], ['Joints', joints], ...(locks ? [['Seams that lock', `${locks} of ${r.steps.length}`]] : []), ...(r.options.symmetry && r.pieces.length > 1 ? [['Symmetry', r.symmetry ? 'Mirrored cuts' : 'None found']] : []), ['Print plates', plateCount], ['Solid volume', `${fmt(r.volumeAfter / 1000, 0)} cm³`]].flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])),
    tooBig.length ? el('p', { className: 'warn', textContent: `${names(tooBig.map((p) => p.id))} still too big for this printer.${split.auto ? '' : ' Turn on automatic cutting or add a cut.'}`.replace(/^p/, 'P') }) : null,
    butt.length ? el('p', { className: 'warn', textContent: `${butt.length} seam${butt.length > 1 ? 's have' : ' has'} no room for a joint and must be glued. Thicker walls or a smaller gap may help.` }) : null,
    r.options.joint === 'tube' && r.steps.length && !r.steps.some((s) => s.type === 'tube') ? el('p', { className: 'stale', textContent: 'No hollow space with a thin wall was found for tubes, so the pins go into the material instead.' }) : null,
    r.options.joint === 'm4' && r.steps.some((s) => s.type !== 'm4' && s.count) ? el('p', { className: 'stale', textContent: `${r.steps.filter((s) => s.type !== 'm4' && s.count).length} of ${r.steps.length} seams have no room for ${SCREWS[r.options.screw].label} screws, so they use loose pins or tabs instead.` }) : null,
    badFit.length ? el('p', { className: 'warn', textContent: `${badFit.length} joint${badFit.length > 1 ? 's' : ''} failed the fit check. Try another joint type or size.` }) : null,
    el('button', { className: 'primary', textContent: 'Download all pieces (.zip)', onclick: downloadZip }));
  const flat = el('input', { type: 'checkbox', checked: split.flat }); flat.onchange = () => { split.flat = flat.checked; }; head.append(el('label', { className: 'check' }, flat, 'Turn each piece to print flat'));
  const list = el('section', {}, el('h2', { textContent: 'Pieces' }), el('ul', { className: 'list' }, ...r.pieces.map((p) => el('li', { className: `piece ${split.picked === p.id ? 'on' : ''}` },
    el('button', { className: 'name', onclick: () => { split.picked = split.picked === p.id ? null : p.id; split.step = null; render(); } }, el('span', { className: 'num', style: `background:${split.colors[p.id - 1]}`, textContent: p.id }), el('span', {}, `Piece ${p.id}`, el('span', { className: 'meta', textContent: `${dims(p.size)}${p.fits ? '' : ', too big'}` }))),
    el('button', { className: 'plain', textContent: 'STL', 'aria-label': `Download piece ${p.id} as STL`, onclick: () => download(pieceSTL(p), pieceFile(p)) })))),
    pins ? el('button', { textContent: `Download ${pins} loose pins (.stl)`, onclick: () => download(pinSTL(), 'pins.stl') }) : null);
  const shop = r.screws.length ? el('section', {}, el('h2', { textContent: 'Screws you need' }), el('ul', { className: 'list' }, ...tally(r.screws.map((x) => x.length)).map(([l, n]) => el('li', { textContent: `${n} × ${screwOf(l)} screw` })), el('li', { textContent: `${r.screws.length} × ${SCREWS[r.options.screw].label} nut` })), el('p', { className: 'hint', textContent: `Any head up to ${widestHead(r.options.screw)} mm wide fits. The screws and nuts shown in gray are not in the STL files.` })) : null;
  const steps = r.steps.length ? el('section', {}, el('h2', { textContent: 'Putting it together' }), el('p', { className: 'hint', textContent: 'Click a step to watch it.' }),
    el('ol', { className: 'steps' }, ...r.steps.map((s, i) => el('li', {}, el('button', { 'aria-pressed': split.step === s, onclick: () => { if (split.step === s) { split.step = null; render(); animate(0, 0.35, 600); viewport.view('fit'); } else { split.step = s; split.mode = 'explode'; split.picked = null; split.explode = 1; render(); viewport.view('fit'); animate(1, 0, 2200); } } }, el('b', { textContent: i + 1 }), el('span', { textContent: stepText(s) })))))) : null;
  const top = box.parentElement.scrollTop; box.replaceChildren(head, list, ...(shop ? [shop] : []), ...(steps ? [steps] : [])); box.parentElement.scrollTop = top;
}

/* ---------- wiring ---------- */
const ICONS = {
  box: '<path d="M5 11 16 5l11 6v12l-11 6-11-6z"/><path d="M5 11l11 6 11-6M16 17v12"/>', cylinder: '<path d="M6 9v14c0 2 4.500 4 10 4s10-2 10-4V9"/><ellipse cx="16" cy="9" rx="10" ry="4"/>',
  sphere: '<circle cx="16" cy="16" r="11"/><path d="M5 16c0 2.500 5 4 11 4s11-1.500 11-4" fill="none"/>', cone: '<path d="M16 4 6 24c0 2 4.500 4 10 4s10-2 10-4z"/>',
  tube: '<path d="M6 9v14c0 2 4.500 4 10 4s10-2 10-4V9"/><ellipse cx="16" cy="9" rx="10" ry="4"/><ellipse cx="16" cy="9" rx="5.500" ry="2" fill="#fff"/>', ring: '<ellipse cx="16" cy="16" rx="12" ry="8"/><ellipse cx="16" cy="15" rx="5.500" ry="3" fill="#fff"/>',
  wedge: '<path d="M4 25 4 11l10-5 14 14-9 5z"/><path d="M4 11l15 14" fill="none"/>', sketch: '<path d="M6 24 9 9l9 5 8-7-2 17z"/><g fill="#fff"><circle cx="6" cy="24" r="2"/><circle cx="9" cy="9" r="2"/><circle cx="26" cy="7" r="2"/><circle cx="24" cy="24" r="2"/></g>',
};
for (const kind of [...Object.keys(SHAPES), 'sketch']) {
  const b = el('button', { onclick: () => (kind === 'sketch' ? sketchShape() : addShape(kind)) }); b.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true">${ICONS[kind]}</svg><span>${SHAPES[kind]?.label ?? 'Sketch'}</span>`; $('shapes').append(b);
}
async function sketchShape() {
  const s = await openSketch(); if (!s) return;
  const r = await working('Making shape…', () => ask('shape', { kind: 'sketch', params: s })); if (!r) return;
  const c = recentre(r.mesh), o = makeObject(uniqueName(s.mode === 'spin' ? 'Spun shape' : 'Raised shape'), c.mesh, { kind: 'solid', pos: [beside(c.mesh), 0, 0] });
  commit({ objects: [...doc.objects, o], selected: [o.id] }); viewport.view('fit');
}
for (const group of new Set(Object.values(MODELS).map((m) => m.group))) {
  $('library-list').append(el('h3', { textContent: group }), el('div', { className: 'cards' }, ...Object.entries(MODELS).filter(([, m]) => m.group === group).map(([kind, m]) =>
    el('button', { type: 'button', onclick: () => { $('library').close(); addShape(kind); } }, el('img', { src: `img/models/${kind}.webp`, alt: '' }), el('span', { textContent: m.label }), el('small', { textContent: m.note })))));
}
$('browse').onclick = () => $('library').showModal();
document.querySelectorAll('[data-op]').forEach((b) => { b.onclick = () => combine(b.dataset.op); });
for (const id of ['duplicate', 'remove', 'centre', 'drop', 'separate']) $(id).onclick = () => chosen().length && actions[id]();
$('mirror-x').onclick = () => actions.mirror(0); $('mirror-y').onclick = () => actions.mirror(1);
$('undo').onclick = () => undo(past, future); $('redo').onclick = () => undo(future, past);
$('open').onclick = () => $('file').click(); $('file').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; setTab('model'); openFiles(f); };
$('save').onclick = () => (tab === 'puzzle' && puzzler.puzzle ? puzzler.everything() : tab === 'bricks' && brickset.set ? brickset.everything() : tab === 'split' && split.result ? downloadZip() : downloadModel());
function setTab(t) { if (tab === t) return; closeTools(); brickset.stop(); puzzler.stop(); tab = t; split.step = null; render(); viewport.view('fit'); }
document.querySelectorAll('nav [data-tab]').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });
document.querySelector('nav').addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { setTab(TABS[(TABS.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]); $(`tab-${tab}`).focus(); } });
document.querySelectorAll('[data-gizmo]').forEach((b) => { b.onclick = () => { gizmo = b.dataset.gizmo; render(); }; });
$('snap').onchange = showView;
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => viewport.view(b.dataset.view); });
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { cancelAnimationFrame(anim); split.mode = b.dataset.mode; split.step = null; render(); viewport.view(b.dataset.mode === 'plates' ? 'iso' : 'fit'); }; });
$('explode').oninput = (e) => { cancelAnimationFrame(anim); split.explode = +e.target.value; showView(); };
for (const [k, [label]] of Object.entries(PRINTERS)) $('printer').append(el('option', { value: k, textContent: label }));
$('printer').onchange = (e) => { split.printer = e.target.value; const b = PRINTERS[split.printer][1]; if (b) split.bed = [...b]; render(); };
['x', 'y', 'z'].forEach((a, i) => { $(`bed-${a}`).onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 50 && v <= 2000) { split.bed = split.bed.with(i, v); split.printer = 'custom'; } else toast('Printer sizes must be between 50 and 2000 mm.', true); render(); }; });
$('joint').onchange = (e) => { split.joint = e.target.value; render(); };
$('clearance').oninput = (e) => { split.clearance = +e.target.value; $('clear-out').textContent = `${split.clearance.toFixed(2)} mm`; }; $('clearance').onchange = render;
$('joint-screw').append(...Object.entries(SCREWS).map(([value, s]) => el('option', { value, textContent: s.label })));
$('joint-screw').onchange = (e) => { split.screw = e.target.value; render(); };
$('joint-size').onchange = (e) => { split.jointSize = +e.target.value; render(); };
$('symmetry').onchange = (e) => { split.symmetry = e.target.checked; render(); };
$('auto').onchange = (e) => { split.auto = e.target.checked; render(); };
document.querySelectorAll('[data-plane]').forEach((b) => { b.onclick = () => { const axis = +b.dataset.plane, a = 'xyz'[axis]; if (!split.box) return; split.planes = [...split.planes, { axis, position: Math.round((split.box.min[a] + split.box.max[a]) / 2) }]; clearResult(); render(); }; });
$('split').onclick = runSplit;

const view = $('view');
addEventListener('dragover', (e) => { e.preventDefault(); view.classList.add('drag'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) view.classList.remove('drag'); });
addEventListener('drop', (e) => { e.preventDefault(); view.classList.remove('drag'); if (e.dataTransfer.files.length) { setTab('model'); openFiles([...e.dataTransfer.files]); } });
addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea') || $('sketch').open || $('library').open) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const go = (f) => { e.preventDefault(); f(); };
  if (k === 'f' && !mod) return go(() => (cutter.active ? $('cut-fit').click() : viewport.view('fit')));
  if (tab !== 'model') return;
  if (cutter.active) {
    if (k === 'enter' && !e.target.matches('button')) return go(cutter.enter);
    if (k === 'escape') return go(cutter.escape);
    if (mod && k === 'z' && !e.shiftKey) return go(() => { if (!cutter.undo()) undo(past, future); });
    if (mod && (k === 'y' || k === 'z')) return go(() => undo(future, past));
    return;
  }
  if (placing() && !mod) { if (k === 'escape') go(placing().escape); else if (k === 'enter' && !e.target.matches('button')) go(placing().apply); return; }
  if (mod && k === 'z') return go(() => (e.shiftKey ? undo(future, past) : undo(past, future)));
  if (mod && k === 'y') return go(() => undo(future, past));
  if (mod && k === 'd' && chosen().length && !placing()) return go(actions.duplicate);
  if (mod) return;
  if ((k === 'delete' || k === 'backspace') && chosen().length) return go(actions.remove);
  if (k === 'escape') return select(null);
  const g = { w: 'translate', e: 'rotate', r: 'scale' }[k]; if (g) { gizmo = g; render(); }
});

startWorker(); render();
const saved = await loadState();
if (saved?.objects?.length) { doc = saved; render(); viewport.view('iso'); working('Starting the geometry engine…', () => ask('init', {})); }
else { await addShape('rcbody'); past.length = 0; doc = { ...doc, selected: [] }; render(); viewport.view('iso'); }
document.fonts?.ready.then(() => { viewport.floorKey = ''; showView(); });
