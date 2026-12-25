import { loadKernel, toMesh, toSolid } from './core/kernel.js';
import { SHAPES, buildSketch } from './core/shapes.js';
import { buildRCBody } from './core/rcbody.js';
import { MODELS } from './core/library.js';
import { importSTL, writeSTL, parseSTL, weld } from './core/stl.js';
import { splitModel, packPlates, bodies, cavityMap } from './core/splitter.js';
import { carve, tidyStroke, sliceRegion, mirrorLoop, viewFrame, areaOf } from './core/carve.js';
import { brickify, brickPart, brickSolid, layoutPlates, fitTest, FIT_LEVELS, TEST_ROW, THIN, TALL } from './core/bricks.js';
import { booklet, looseNote } from './core/booklet.js';
import { FRAMES, colorName } from './core/paint.js';
import { buildFigure, FIGURES } from './core/figurines.js';
import { inkOf, bestLevel, traceInk, toSize } from './core/trace.js';
import { applyDecal, signOf } from './core/decal.js';
import { drill, screwHole, insertDepth } from './core/holes.js';
import { SCREWS, BEARINGS, PATTERNS, MOTORS, screwFor, lengthName } from './core/screws.js';
import { buildMount, mountNote } from './core/motors.js';
import { makePuzzle, fillHollow } from './core/puzzle.js';
import { crc32 } from './core/zip.js';

// Each case is independent, so the page hands them out to several background workers at once.
// This same file is both the page (which collects results) and the worker (which runs cases).
const isPage = typeof document !== 'undefined';
const cases = [], run = (name, fn) => cases.push({ name, fn });
let lines = [], kernel, wasm;
const say = (t, c = '') => lines.push([t, c]);
const check = (name, ok, extra = '') => say(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? '  · ' + extra : ''}`, ok ? 'ok' : 'bad');
const near = (a, b, tol) => Math.abs(a - b) <= tol;


// The piece whose bounds match this one's mirror image, allowing for a tab or peg on one side of a centre cut.
function twinOf(r, piece) {
  const i = 'XYZ'.indexOf(r.symmetry.axis), lo = [...piece.bounds.min], hi = [...piece.bounds.max];
  [lo[i], hi[i]] = [2 * r.symmetry.at - hi[i], 2 * r.symmetry.at - lo[i]];
  return r.pieces.find((q) => [0, 1, 2].every((k) => Math.abs(q.bounds.min[k] - lo[k]) < 18 && Math.abs(q.bounds.max[k] - hi[k]) < 18));
}

function checkSplit(name, solid, options) {
  const t0 = performance.now(), before = solid.volume();
  const r = splitModel(wasm, solid, options, () => {}), ms = Math.round(performance.now() - t0);
  const types = r.steps.map((s) => `${s.type}×${s.count}`).join(', ');
  say(`\n${name}: ${r.pieces.length} pieces, ${ms} ms [${types}]`);
  check('every piece fits the printer', r.pieces.every((p) => p.fits), r.pieces.map((p) => p.size.map(Math.round).join('×')).join('  '));
  const solids = r.pieces.map((p) => toSolid(wasm, p.mesh));
  check('every piece is one closed solid', solids.every((s) => s.volume() > 0 && bodies(wasm, s).length === 1), solids.map((s) => s.decompose().map((c) => c.volume().toFixed(3)).join('+')).join('  '));
  let clash = 0;
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) clash = Math.max(clash, solids[i].intersect(solids[j]).volume());
  check('no two pieces overlap', clash < 0.05, `${clash.toFixed(4)} mm³`);
  // Material may only go missing inside the joint clearances.
  const whole = wasm.Manifold.union(solids), missing = solid.subtract(whole).volume(), added = whole.subtract(solid).volume();
  check('pieces rebuild the original', missing < before * 0.02 && added < 0.05 + before * 1e-5, `missing ${missing.toFixed(1)}, added ${added.toFixed(3)} of ${before.toFixed(0)} mm³`);
  check('every joint seats and slides', r.steps.every((s) => s.check.seated && s.check.slides));
  check('every dovetail locks', r.steps.filter((s) => s.type === 'dovetail').every((s) => s.check.locks));
  const ids = new Set(r.steps.flatMap((s) => [...s.a, ...s.b]));
  check('assembly steps cover every piece', r.pieces.length === 1 || ids.size === r.pieces.length);
  return r;
}


run('shapes', () => {
  for (const [k, s] of Object.entries(SHAPES)) {
    const p = Object.fromEntries(Object.entries(s.params).map(([a, b]) => [a, b[1]])), m = s.build(wasm, p);
    check(`shape ${k}`, m.volume() > 0 && near(m.boundingBox().min[2], 0, 1e-3));
  }
  const pts = [[5, 0], [20, 0], [20, 30], [5, 30]];
  check('sketch extrude', near(buildSketch(wasm, { points: pts, mode: 'extrude', height: 10 }).volume(), 4500, 1));
  check('sketch spin', near(buildSketch(wasm, { points: pts, mode: 'spin' }).volume(), Math.PI * (400 - 25) * 30, 60));
});

run('stl', () => {
  const cube = wasm.Manifold.cube([10, 20, 30], true), mesh = toMesh(cube), bin = writeSTL(mesh);
  check('binary STL size', bin.byteLength === 84 + 12 * 50);
  check('binary round trip', near(importSTL(kernel, bin).solid.volume(), 6000, 0.01));
  const soup = parseSTL(bin);
  let txt = 'solid test\n';
  for (let i = 0; i < soup.length; i += 9) txt += `facet normal 0 0 0\nouter loop\n${[0, 3, 6].map((k) => `vertex ${soup[i + k]} ${soup[i + k + 1]} ${soup[i + k + 2]}`).join('\n')}\nendloop\nendfacet\n`;
  check('text STL', near(importSTL(kernel, new TextEncoder().encode(txt).buffer).solid.volume(), 6000, 0.01));
  const raw = weld(soup);
  const holed = { positions: raw.positions, tris: raw.tris.slice(3) };
  const h = importSTL(kernel, writeSTL(holed)); check('missing triangle is filled', h.watertight && near(h.solid.volume(), 6000, 0.01));
  const flipped = { positions: raw.positions, tris: raw.tris.slice() }; [flipped.tris[0], flipped.tris[1]] = [flipped.tris[1], flipped.tris[0]];
  const f = importSTL(kernel, writeSTL(flipped)); check('flipped triangle is fixed', f.watertight && near(f.solid.volume(), 6000, 0.01));
  const mirrored = writeSTL({ ...mesh, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
  check('mirrored export stays right side out', near(importSTL(kernel, mirrored).solid.volume(), 6000, 0.01));
  let bad = false; try { parseSTL(new TextEncoder().encode('this is certainly not an stl file').buffer); } catch { bad = true; } check('rejects a non-STL file', bad);
  check('zip checksum', crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
});

run('rc body', () => {
  const t0 = performance.now(), body = buildRCBody(wasm), b = body.boundingBox();
  check('RC body is one solid', body.volume() > 0 && bodies(wasm, body).length === 1, `${b.max.map((v, i) => (v - b.min[i]).toFixed(0)).join('×')} mm, ${(body.volume() / 1000).toFixed(0)} cm³, ${body.numTri()} triangles, ${Math.round(performance.now() - t0)} ms`);
  for (const p of [{ open: true }, { wing: false, wall: 2 }, { length: 700, width: 300, height: 190, wall: 4 }]) check(`RC body ${JSON.stringify(p)}`, buildRCBody(wasm, p).volume() > 0);
});
run('rc 180', () => { const r = checkSplit('RC body on a 180 mm printer', buildRCBody(wasm), { bed: [180, 180, 180] });
  check('every seam has joints', r.steps.every((s) => s.count > 0)); });
run('rc 220', () => checkSplit('RC body on a 220 mm printer', buildRCBody(wasm), { bed: [220, 220, 250] }));
run('rc 120', () => checkSplit('RC body on a 120 mm printer', buildRCBody(wasm), { bed: [120, 120, 120] }));
run('rc round trip', () => checkSplit('RC body after STL export and import', importSTL(kernel, writeSTL(toMesh(buildRCBody(wasm)))).solid, { bed: [180, 180, 180] }));
run('block', () => { const r = checkSplit('Solid block, auto', wasm.Manifold.cube([300, 120, 60], true), { bed: [180, 180, 180] }); check('uses pegs in thick material', r.steps[0].type === 'peg'); });
run('dowel', () => { const r = checkSplit('Solid block, loose dowels', wasm.Manifold.cube([300, 120, 60], true), { bed: [180, 180, 180], joint: 'dowel' }); check('makes loose pins', r.pins.reduce((s, p) => s + p.count, 0) === r.steps[0].count); });
run('tabs', () => checkSplit('Solid block, dovetails', wasm.Manifold.cube([300, 120, 60], true), { bed: [180, 180, 180], joint: 'dovetail' }));
run('plate', () => { const r = checkSplit('Thin plate', wasm.Manifold.cube([400, 300, 3], true), { bed: [180, 180, 180] }); check('uses dovetails in sheet', r.steps.every((s) => s.type === 'dovetail')); });
run('ball', () => checkSplit('Tilted hollow ball', wasm.Manifold.sphere(130, 96).subtract(wasm.Manifold.sphere(118, 96)).rotate(20, 30, 0), { bed: [180, 180, 180] }));
run('rod', () => checkSplit('Diagonal rod', wasm.Manifold.cylinder(500, 14, 14, 48).rotate(0, 60, 25), { bed: [180, 180, 180] }));
run('manual', () => { const r = checkSplit('Cut placed by hand', wasm.Manifold.cube([150, 60, 40], true), { bed: [180, 180, 180], planes: [{ axis: 0, position: 10 }] }); check('obeys the plane', r.steps.length === 1 && near(r.steps[0].position, 10, 1e-6)); });
for (const t of [3, 4, 6, 10, 60]) run(`flat pegs ${t}`, () => { const r = checkSplit(`Flat ${t} mm plate, pegs`, wasm.Manifold.cube([300, 120, t], true), { bed: [180, 180, 180], joint: 'peg' });
  check('has at least three pegs', r.steps.every((s) => s.type === 'peg' && s.count >= 3)); check(t < 9 ? 'thin plate uses flat tongues' : 'thick plate uses round pegs', r.steps.every((s) => s.flat === (t < 9 ? s.count : 0))); });
run('flat pins', () => { const r = checkSplit('Flat 4 mm plate, loose pins', wasm.Manifold.cube([300, 120, 4], true), { bed: [180, 180, 180], joint: 'dowel' }); check('pins are flat', r.pins.every((p) => p.width > p.dia * 2)); });
run('flat box', () => { const r = checkSplit('Hollow box with 4 mm walls, pegs', wasm.Manifold.cube([300, 120, 80], true).subtract(wasm.Manifold.cube([292, 112, 72], true)), { bed: [180, 180, 180], joint: 'peg' }); check('tongues on all four walls', r.steps[0].flat >= 6); });
run('flat rc', () => { const r = checkSplit('RC body, pegs', buildRCBody(wasm), { bed: [180, 180, 180], joint: 'peg' }); check('every seam has at least two pegs', r.steps.every((s) => s.type === 'peg' && s.count >= 2)); });
// Test prints are sets of loose parts, not models to split. Motor mounts are single small parts with their own tests.
const WHOLE = Object.entries(MODELS).filter(([k, m]) => !m.parts && !k.startsWith('mount-'));
for (const [kind, m] of WHOLE) run(`model ${kind}`, () => {
  const p = Object.fromEntries(Object.entries(m.params).map(([k, d]) => [k, d[1]])), s = m.build(wasm, p), b = s.boundingBox();
  check(`${m.label} is one solid standing on the mat`, bodies(wasm, s).length === 1 && near(b.min[2], 0, 0.01));
  const r = checkSplit(m.label, s, { bed: [180, 180, 180] });
  check('came apart into several pieces, each with joints', r.pieces.length > 1 && r.steps.every((x) => x.count > 0));
  check('its symmetry was found', !!r.symmetry, r.symmetry ? `${r.symmetry.axis}, ${(r.symmetry.score * 100).toFixed(0)}%` : '');
  if (r.symmetry?.score > 0.97) check('every piece mirrors itself or has a twin', r.pieces.every((x) => twinOf(r, x)));
});
const defaultsOf = (m) => Object.fromEntries(Object.entries(m.params).map(([k, d]) => [k, d[1]]));
run('model robot arms', () => {
  const robot = MODELS.robot.build(wasm, defaultsOf(MODELS.robot)), r = splitModel(wasm, robot, { bed: [180, 180, 180] });
  const arms = r.steps.filter((s) => s.type === 'dowel' && s.axis === 'X');
  check('robot loses both arms', arms.length === 2 && near(arms[0].position, -arms[1].position, 0.01), arms.map((s) => s.position.toFixed(2)).join(' and '));
  check('arms go on with loose pins', r.pins.reduce((n, p) => n + p.count, 0) === arms[0].count + arms[1].count && arms[0].count === arms[1].count && arms[0].count > 0);
  const [a, b] = arms.map((s) => toSolid(wasm, r.pieces.find((p) => p.id === (s.a.length < s.b.length ? s.a : s.b)[0]).mesh));
  const m = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], shared = a.transform(m).intersect(b).volume();
  check('the arms are mirror images', shared > a.volume() * 0.99 && shared > b.volume() * 0.99, `${(shared / a.volume() * 100).toFixed(2)}%`);
  check('turning symmetry off gives fewer pieces', splitModel(wasm, robot, { bed: [180, 180, 180], symmetry: false }).pieces.length < r.pieces.length);
  check('arms follow the chosen joint', splitModel(wasm, robot, { bed: [180, 180, 180], joint: 'peg' }).steps.every((s) => s.type === 'peg'));
  check('a robot that fits stays whole', splitModel(wasm, robot, { bed: [300, 300, 300] }).pieces.length === 1);
});
run('model limb pairs', () => { for (const kind of ['astronaut', 'elephant']) {
  const r = splitModel(wasm, MODELS[kind].build(wasm, defaultsOf(MODELS[kind])), { bed: [180, 180, 180] });
  check(`${kind} gives up a pair of limbs`, r.steps.filter((s) => s.type === 'dowel' && s.axis === 'X').length === 2);
} });
run('model falcon options', () => { for (const p of [{ open: false }, { trim: false, wall: 2 }, { length: 700, width: 270, height: 180, wall: 4 }]) check(`Falcon ${JSON.stringify(p)}`, MODELS.falcon.build(wasm, p).volume() > 0); });
run('small', () => check('a small model is left whole', splitModel(wasm, wasm.Manifold.cube(50), {}).pieces.length === 1));
run('drawn cuts', () => {
  const cube = wasm.Manifold.cube(40, true), all = { from: -100, to: 100 }, ring = (r, n = 64, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos(2 * Math.PI * i / n), cy + r * Math.sin(2 * Math.PI * i / n)]);
  const views = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] }, disc = areaOf(ring(10)) * 40;
  for (const [name, out] of Object.entries(views)) {
    const frame = viewFrame(out), { right: r, up: u, out: o } = frame;
    const turn = r[0] * (u[1] * o[2] - u[2] * o[1]) - r[1] * (u[0] * o[2] - u[2] * o[0]) + r[2] * (u[0] * o[1] - u[1] * o[0]);
    check(`hole from the ${name}`, near(turn, 1, 1e-9) && near(64000 - carve(wasm, cube, { loops: [ring(10)], frame, ...all }).volume(), disc, 1));
  }
  const front = viewFrame(views.front);
  // Drawing at the right of the front view must cut at +X, and high on the view at +Z.
  const corner = carve(wasm, cube, { loops: [[[10, 10], [30, 10], [30, 30], [10, 30]]], frame: front, ...all });
  check('cuts where it was drawn', near(corner.volume(), 64000 - 10 * 10 * 40, 0.1) && corner.intersect(wasm.Manifold.cube(9).translate(11, 0, 11)).volume() < 0.01);
  check('either drawing direction works', near(carve(wasm, cube, { loops: [ring(10).reverse()], frame: front, ...all }).volume(), 64000 - disc, 1));
  check('keep only what was drawn', near(carve(wasm, cube, { loops: [ring(10)], frame: front, ...all, keep: true }).volume(), disc, 1));
  // The front face is at 20 mm towards the viewer; a 5 mm cut stops 5 mm in.
  const pocket = carve(wasm, cube, { loops: [ring(10)], frame: front, ...all, depth: 5 });
  check('part-way cut stops at its depth, on the near side', near(64000 - pocket.volume(), areaOf(ring(10)) * 5, 1) && pocket.slice(0).numContour() === 1 && near(pocket.intersect(wasm.Manifold.cube([40, 20, 40], true).translate(0, 10, 0)).volume(), 32000, 0.1));
  // A step 10 mm lower than the rest: depth counts from the surface under the drawing, not from the highest point.
  const step = cube.add(wasm.Manifold.cube([10, 10, 40], true).translate(-15, -25, 0));
  check('part-way depth starts at the surface under the drawing', near(step.volume() - carve(wasm, step, { loops: [ring(4, 64, 8)], frame: front, ...all, depth: 6 }).volume(), areaOf(ring(4)) * 6, 0.5));
  const eight = Array.from({ length: 80 }, (_, i) => { const a = 2 * Math.PI * i / 80; return [12 * Math.sin(a), 8 * Math.sin(2 * a)]; });
  check('a line that crosses itself still cuts cleanly', near(64000 - carve(wasm, cube, { loops: [eight], frame: front, ...all }).volume(), 4 * 12 * 8 * 2 / 3 * 40 / 1, 250));
  check('overlapping shapes count once', near(64000 - carve(wasm, cube, { loops: [ring(10), ring(10)], frame: front, ...all }).volume(), disc, 1));
  const slant = carve(wasm, cube, { loops: [ring(5)], frame: viewFrame([1, -1, 1]), ...all });
  check('works from any angle', slant.volume() < 64000 && slant.volume() > 50000 && slant.genus() === 1);
  const slab = sliceRegion([[-30, 12], [-10, 12], [10, 12], [30, 12]], [0, 0], 200);
  check('slice line removes the side away from the middle', near(carve(wasm, cube, { loops: [slab], frame: front, ...all }).volume(), 40 * 40 * 32, 0.5));
  check('a short slice line runs on to the edges', near(carve(wasm, cube, { loops: [sliceRegion([[-5, 12], [0, 12], [5, 12]], [0, 0], 200)], frame: front, ...all }).volume(), 40 * 40 * 32, 0.5));
  check('mirrored shapes match', near(64000 - carve(wasm, cube, { loops: [ring(4, 64, 9), mirrorLoop(ring(4, 64, 9), 0)], frame: front, ...all }).volume(), areaOf(ring(4)) * 80, 1));
  const shaky = ring(20, 400).map(([x, y], i) => [x + 0.15 * Math.sin(i * 7), y + 0.15 * Math.cos(i * 5)]), clean = tidyStroke(shaky, 0.3, true);
  check('a shaky circle is tidied', clean.length < 120 && near(areaOf(clean), Math.PI * 400, 25), `${shaky.length} points to ${clean.length}`);
  let refused = 0; for (const loops of [[], [[[0, 0], [0.1, 0], [0, 0.1]]]]) try { carve(wasm, cube, { loops, frame: front, ...all }); } catch { refused++; } check('refuses an empty or tiny drawing', refused === 2);
});
run('drawn cut on a model', () => {
  const robot = MODELS.robot.build(wasm, defaultsOf(MODELS.robot)), hole = Array.from({ length: 40 }, (_, i) => [15 * Math.cos(i * Math.PI / 20), 105 + 12 * Math.sin(i * Math.PI / 20)]);
  const cut = carve(wasm, robot, { loops: [hole], frame: viewFrame([0, -1, 0]), from: -200, to: 200 });
  check('robot has a hole right through it', cut.volume() < robot.volume() - 5000 && bodies(wasm, cut).length === 1);
  const back = importSTL(kernel, writeSTL(toMesh(cut))); check('the cut model exports and re-opens watertight', back.watertight && near(back.solid.volume(), cut.volume(), cut.volume() * 1e-4));
  checkSplit('Robot with a drawn hole', cut, { bed: [180, 180, 180] });
});
// Tubes add material, but only ever on the inside: seen from any side, the model must look the same.
// Height of the first surface met on a 1 mm grid, looking along axis d from its + side (s = 1) or - side.
function firstSurface({ positions: p, tris }, d, s, { min, max }) {
  const u = (d + 1) % 3, v = (d + 2) % 3, U = Math.ceil(max[u] - min[u]), V = Math.ceil(max[v] - min[v]), top = new Float32Array(U * V).fill(-Infinity);
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const o = tris[i + k] * 3; return [p[o + u] - min[u] - 0.5137, p[o + v] - min[v] - 0.4871, p[o + d] * s]; });
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); if (Math.abs(area) < 1e-9) continue;
    for (let x = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); x < U && x <= Math.max(a[0], b[0], c[0]); x++) for (let y = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]))); y < V && y <= Math.max(a[1], b[1], c[1]); y++) {
      const wb = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area, wc = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
      if (wb < 0 || wc < 0 || wb + wc > 1) continue;
      const z = a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2]); if (z > top[x * V + y]) top[x * V + y] = z;
    }
  }
  return top;
}
function checkTubes(name, solid, options) {
  const r = splitModel(wasm, solid, { bed: [180, 180, 180], joint: 'tube', ...options }), pieces = r.pieces.map((p) => toSolid(wasm, p.mesh)), whole = wasm.Manifold.union(pieces);
  say(`\n${name}: ${r.pieces.length} pieces [${r.steps.map((s) => `${s.type}×${s.count}`).join(', ')}]`);
  check('every seam has tubes', r.steps.length > 0 && r.steps.every((s) => s.type === 'tube' && s.count >= 2));
  check('every piece fits, is one solid, and joints seat', r.pieces.every((p) => p.fits) && pieces.every((s) => bodies(wasm, s).length === 1) && r.steps.every((s) => s.check.seated && s.check.slides));
  let clash = 0; for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) clash = Math.max(clash, pieces[i].intersect(pieces[j]).volume());
  check('no two pieces overlap', clash < 0.05);
  const extra = whole.subtract(solid), isInside = cavityMap(toMesh(solid), solid.boundingBox()), lumps = extra.decompose().filter((x) => x.volume() > 5);
  check('added material is all inside', lumps.length > 0 && lumps.every((x) => { const b = x.boundingBox(); return isInside([0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2)); }), `${lumps.length} tube halves or tubes, ${(extra.volume() / solid.volume() * 100).toFixed(1)}% more material`);
  // Looking on from above and all four sides, the first surface met must be where it always was. (Through
  // a window or an open end there was nothing before, and seeing a tube there is fine.)
  const moved = [[2, 1], [0, 1], [0, -1], [1, 1], [1, -1]].map(([d, s]) => {
    const a = firstSurface(toMesh(solid), d, s, solid.boundingBox()), b = firstSurface(toMesh(whole), d, s, solid.boundingBox());
    let n = 0; a.forEach((z, i) => { if (z > -Infinity && b[i] > z + 0.3) n++; }); return n;
  });
  check('no outer surface has moved', moved.every((n) => n === 0), `${moved.join(', ')} spots`);
  // Each pin must slide in its tubes without touching anything.
  const pins = r.pins.flatMap((g) => g.items.map((it) => toSolid(wasm, it.mesh)));
  check('one pin per joint, each clear of the walls', pins.length === r.steps.reduce((n, s) => n + s.count, 0) && pins.every((x) => x.intersect(whole).volume() < 0.05), `${pins.length} pins`);
  return { r, extra, whole };
}
run('model tubes in the RC body', () => { const { extra } = checkTubes('RC body with inside tubes', MODELS.rcbody.build(wasm, defaultsOf(MODELS.rcbody))); check('nothing under the rear wing', extra.trimByPlane([0, 0, 1], 95).trimByPlane([-1, 0, 0], 184).volume() < 0.01); });
run('model tubes in the Falcon', () => checkTubes('Falcon with inside tubes', MODELS.falcon.build(wasm, defaultsOf(MODELS.falcon))));
run('model tubes in simple shells', () => {
  checkTubes('Hollow box with tubes', wasm.Manifold.cube([300, 120, 80], true).subtract(wasm.Manifold.cube([294, 114, 74], true)));
  checkTubes('Pipe with tubes', wasm.Manifold.cylinder(300, 60, 60, 96).subtract(wasm.Manifold.cylinder(310, 56, 56, 96).translate(0, 0, -5)));
  const { r } = checkTubes('Hollow box, wide gap', wasm.Manifold.cube([300, 120, 80], true).subtract(wasm.Manifold.cube([294, 114, 74], true)), { clearance: 0.4, jointSize: 12 }); check('joint size sets the tube size', near(r.pins[0].dia, 12 - 2 * (0.4 + 1.6), 0.01), `${r.pins[0].dia} mm pins`);
});
run('model tubes on solid things', () => {
  const r = splitModel(wasm, MODELS.robot.build(wasm, defaultsOf(MODELS.robot)), { bed: [180, 180, 180], joint: 'tube' });
  check('a solid model gets pins in the material instead', r.steps.every((s) => s.type === 'dowel' && s.count > 0) && r.volumeAfter < r.volumeBefore);
});
// Screw joints: every screw must drop into its hole freely and be held by exactly two pieces.
function checkScrews(name, solid, options, { all = true, shell = false, wing = null } = {}) {
  const t0 = performance.now(), r = splitModel(wasm, solid, { bed: [180, 180, 180], joint: 'm4', ...options }), pieces = r.pieces.map((p) => toSolid(wasm, p.mesh)), whole = wasm.Manifold.union(pieces);
  say(`\n${name}: ${r.pieces.length} pieces, ${Math.round(performance.now() - t0)} ms [${r.steps.map((s) => `${s.type}×${s.count}`).join(', ')}] screws ${r.screws.map((x) => x.length).join(' ')}`);
  const bolted = r.steps.filter((s) => s.type === 'm4');
  check(all ? 'every seam is screwed together' : 'most seams are screwed together', bolted.length > 0 && (all ? bolted.length === r.steps.length : bolted.length >= r.steps.length / 2) && r.steps.every((s) => s.count > 0), `${bolted.length} of ${r.steps.length}`);
  check('every piece fits the printer', r.pieces.every((p) => p.fits), r.pieces.map((p) => p.size.map(Math.round).join('×')).join('  '));
  check('every piece is one closed solid', pieces.every((s) => bodies(wasm, s).length === 1));
  check('every joint seats and slides', r.steps.every((s) => s.check.seated && s.check.slides));
  let clash = 0; for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) clash = Math.max(clash, pieces[i].intersect(pieces[j]).volume());
  check('no two pieces overlap', clash < 0.05, `${clash.toFixed(4)} mm³`);
  const screws = r.screws.map((x) => toSolid(wasm, x.mesh));
  check('one screw per joint', screws.length === bolted.reduce((n, s) => n + s.count, 0) && bolted.every((s) => s.screws.length === s.count));
  check('screws, heads and nuts touch nothing', screws.every((x) => x.intersect(whole).volume() < 0.05), screws.map((x) => x.intersect(whole).volume().toFixed(2)).join(' '));
  // Nudge a screw every way: only the pieces it runs through can get in its way.
  const nudges = [0, 1, 2].flatMap((a) => [1.2, -1.2].map((d) => { const v = [0, 0, 0]; v[a] = d; return v; }));
  const held = screws.map((x) => pieces.filter((p) => nudges.some((v) => x.translate(v).intersect(p).volume() > 0.5)).length);
  check('every screw holds two pieces', held.every((n) => n === 2), held.join(' '));
  const extra = whole.subtract(solid);
  if (shell) {
    // An open sheet such as a wing has no inside. Its tabs go underneath, so look at it separately.
    const rest = (s) => toMesh(wing ? s.subtract(wing) : s), before = rest(solid), after = rest(whole);
    if (wing) check('tabs on the wing are underneath it', extra.intersect(wing).volume() > 100 && extra.intersect(wing).boundingBox().max[2] < solid.boundingBox().max[2] - 3);
    const moved = [[2, 1], [0, 1], [0, -1], [1, 1], [1, -1]].map(([d, s]) => { const a = firstSurface(before, d, s, solid.boundingBox()), b = firstSurface(after, d, s, solid.boundingBox()); let n = 0; a.forEach((z, i) => { if (z > -Infinity && b[i] > z + 0.3) n++; }); return n; });
    check('the overlaps are inside, so no outer surface has moved', extra.volume() > 100 && moved.every((n) => n <= 2), `${moved.join(', ')} spots`);
  }
  return { r, extra, pieces, whole };
}
run('model screws in the RC body', () => checkScrews('RC body with M4 screws', MODELS.rcbody.build(wasm, defaultsOf(MODELS.rcbody)), {}, { all: false, shell: true, wing: wasm.Manifold.cube([60, 220, 60]).translate(-235, -110, 76) }));
run('model screws in the Falcon', () => checkScrews('Falcon with M4 screws', MODELS.falcon.build(wasm, defaultsOf(MODELS.falcon)), {}, { all: false, shell: true }));
for (const kind of ['robot', 'rocket', 'castle', 'dino', 'gnome']) if (MODELS[kind]) run(`model screws in the ${kind}`, () => checkScrews(`${MODELS[kind].label} with M4 screws`, MODELS[kind].build(wasm, defaultsOf(MODELS[kind])), {}, { all: false }));
run('model screws in simple shapes', () => {
  const { Manifold } = wasm, box = (t) => Manifold.cube([300, 120, 80], true).subtract(Manifold.cube([300 - 2 * t, 120 - 2 * t, 80 - 2 * t], true));
  for (const t of [2, 3, 5]) checkScrews(`Hollow box, ${t} mm walls`, box(t), {}, { shell: true });
  for (const c of [0.05, 0.5]) checkScrews(`Hollow box, ${c} mm gap`, box(3), { clearance: c }, { shell: true });
  checkScrews('Pipe', Manifold.cylinder(300, 60, 60, 96).subtract(Manifold.cylinder(310, 56, 56, 96).translate(0, 0, -5)), {}, { shell: true });
  for (const t of [3, 6]) { const { extra } = checkScrews(`Flat ${t} mm sheet`, Manifold.cube([300, 120, t], true)); check('overlaps are under the sheet', extra.volume() > 100 && extra.boundingBox().max[2] < t / 2 + 0.01); }
  for (const t of [10, 16, 22, 30, 60]) { const { extra } = checkScrews(`Solid ${t} mm slab`, Manifold.cube([300, 120, t], true)); check('nothing sticks out', extra.volume() < 0.05); }
});
/* ----- text and pictures ----- */
// A picture made from a formula: shade(x, y) gives the ink, 0 to 1, averaged over each pixel.
function paint(width, height, inked, { see = false } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let a = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) a += inked(x + (i + 0.5) / 4, y + (j + 0.5) / 4) ? 1 / 16 : 0;
    const o = (y * width + x) * 4, g = see ? 60 : 255 - a * 235; data[o] = data[o + 1] = data[o + 2] = g; data[o + 3] = see ? a * 255 : 255;
  }
  return { data, width, height };
}
const areaOfLoops = (loops) => wasm.CrossSection.ofPolygons(loops, 'EvenOdd').area();
function letters(text, tall) {
  const c = new OffscreenCanvas(1400, 420), g = c.getContext('2d'); g.font = '700 260px Arial, sans-serif'; g.textAlign = 'center'; g.fillText(text, 700, 320);
  return toSize(traceInk(inkOf(g.getImageData(0, 0, 1400, 420), 'solid'), 0.5, 0.25), { scale: tall / g.measureText('H').actualBoundingBoxAscent });
}
for (const [id, { label, thread }] of Object.entries(SCREWS)) if (id !== 'M4') run(`screw size ${label}`, () => {
  const { Manifold } = wasm, box = (t) => Manifold.cube([300, 120, 100], true).subtract(Manifold.cube([300 - 2 * t, 120 - 2 * t, 100 - 2 * t], true));
  const jobs = [['Hollow box, 3 mm walls', box(3), { shell: true }], ['Hollow box, 5 mm walls', box(5), { shell: true }], ['Solid 14 mm slab', Manifold.cube([300, 120, 14], true)], ['Solid 60 mm slab', Manifold.cube([300, 120, 60], true)]];
  for (const [name, solid, how] of jobs) {
    const { r, pieces } = checkScrews(`${name}, ${label}`, solid, { screw: id }, how);
    check('lengths can be bought', r.screws.every((x) => SCREWS[id].lengths.includes(x.length)), r.screws.map((x) => lengthName(id, x.length)).join(', '));
    // A bar as thick as the thread goes through both pieces, and one 1.2 mm thicker does not.
    const bar = (x, d, k) => { const b = toSolid(wasm, x.mesh).boundingBox(), n = x.dir.findIndex((v) => Math.abs(v) > 0.99), c = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2), rot = n === 0 ? [0, 90, 0] : n === 1 ? [90, 0, 0] : [0, 0, 0]; return n < 0 ? null : Manifold.cylinder(k, d / 2, d / 2, 32, true).rotate(rot).translate(c); };
    const grown = r.screws.map((x) => bar(x, thread + 0.3, 14)).filter(Boolean);
    check('the holes suit the thread', grown.every((g) => pieces.every((p) => g.intersect(p).volume() < 0.05)) && r.screws.map((x) => bar(x, thread + 1.2, 14)).filter(Boolean).every((g) => pieces.some((p) => g.intersect(p).volume() > 1)), `${grown.length} checked`);
  }
});
// Top of a block, or its right-hand side.
const onTop = (z, x = 0, y = 0) => ({ point: [x, y, z], right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] });
// Middle and size of every hole in a slice.
const holesIn = (solid, z) => solid.slice(z).toPolygons().map((l) => ({ l, a: l.reduce((s, [x, y], i) => { const [u, v] = l[(i + 1) % l.length]; return s + (x * v - u * y) / 2; }, 0) })).filter((o) => o.a < 0).map(({ l, a }) => ({ x: l.reduce((s, p) => s + p[0], 0) / l.length, y: l.reduce((s, p) => s + p[1], 0) / l.length, d: Math.sqrt(-a * 4 / Math.PI) }));
run('holes: robot kits', () => {
  const { Manifold } = wasm, plate = Manifold.cube([260, 160, 6], true).translate(0, 0, 3), IN = 25.4;
  const make = (id, c, r) => { const p = PATTERNS[id], holes = p.holes(c, r), out = drill(wasm, plate, { spot: onTop(6), holes }); return { holes, got: holesIn(out.solid, 3), out }; };
  for (const id of Object.keys(PATTERNS)) {
    const { holes, got, out } = make(id, PATTERNS[id].cols, PATTERNS[id].rows), far = holes.map((h) => Math.min(...got.map((g) => Math.hypot(g.x - h.x, g.y - h.y) + Math.abs(g.d - h.d))));
    check(`${PATTERNS[id].label}: every hole is where it should be`, got.length === holes.length && Math.max(...far) < 0.02 && out.notes.left === 0, `${got.length} holes, worst ${Math.max(...far).toFixed(4)} mm`);
    const gap = Math.min(...holes.flatMap((a, i) => holes.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y) - (a.d + b.d) / 2 - 0.2))); check('at least 1 mm of plastic between holes', gap >= 0.99, `${gap.toFixed(2)} mm`);
  }
  // The makers' published numbers, typed in again here so a slip in the table shows up.
  const has = (list, x, y, d) => list.some((h) => Math.hypot(h.x - x, h.y - y) < 0.05 && Math.abs(h.d - d) < 0.05);
  const go = make('goBearing', 1, 1).got; check('goBILDA: 14 mm bearing, M4 holes on 16 and 32 mm squares', has(go, 0, 0, 14) && [8, 16].every((k) => [-k, k].every((x) => [-k, k].every((y) => has(go, x, y, 4.3)))) && [-16, 16].every((k) => has(go, k, 0, 4.3) && has(go, 0, k, 4.3)) && go.length === 21, `${go.length} holes`);
  const g3 = make('goBearing', 3, 3).got.filter((h) => h.d > 10); check('goBILDA: bearings 24 mm apart', g3.length === 9 && [-24, 0, 24].every((x) => [-24, 0, 24].every((y) => has(g3, x, y, 14))));
  const rev = make('revMotion', 1, 1).got; check('REV DUO: six M3 holes on a 16 mm circle around a 9 mm seat', rev.length === 7 && has(rev, 0, 0, 9) && [0, 60, 120, 180, 240, 300].every((a) => has(rev, 8 * Math.cos(a * Math.PI / 180), 8 * Math.sin(a * Math.PI / 180), 3.2)));
  const ion = make('ionBearing', 2, 1).got; check('REV ION: columns of three #10 holes every 50.8 mm, bore midway', ion.length === 11 && [-50.8, 0, 50.8].every((x) => [-12.7, 0, 12.7].every((y) => has(ion, x, y, 4.98))) && has(ion, 25.4, 0, 28.575) && has(ion, -25.4, 0, 28.575));
  const frc = make('frcGrid', 2, 2).got; check('FRC: #10 holes 12.7 mm apart', frc.length === 4 && [-6.35, 6.35].every((x) => [-6.35, 6.35].every((y) => has(frc, x, y, 4.98))));
  const small = drill(wasm, Manifold.cube([40, 26, 4], true), { spot: onTop(2), holes: PATTERNS.goGrid.holes(9, 5) }); check('holes that would break an edge are left out', small.notes.cut === 15 && small.notes.left === 30 && holesIn(small.solid, 0).length === 15 && bodies(wasm, small.solid).length === 1, `${small.notes.cut} cut, ${small.notes.left} left out`);
  const again = drill(wasm, small.solid, { spot: onTop(2, 4), holes: PATTERNS.goGrid.holes(3, 1), test: true }); check('and so are holes that run into earlier ones', again.fits.every((f) => !f) && !again.solid);
  const t0 = performance.now(), big = drill(wasm, Manifold.cube([520, 360, 4], true), { spot: onTop(2), holes: PATTERNS.goGrid.holes(60, 40) }); check('2400 holes at once', big.notes.cut === 2400, `${Math.round(performance.now() - t0)} ms`);
  let no = 0; for (const how of [{ holes: [] }, { holes: [{ x: 0, y: 0, d: 0 }] }, { holes: [{ x: 0, y: 0, d: 4 }], depth: 0 }, { holes: [{ x: 500, y: 0, d: 4 }] }]) try { drill(wasm, plate, { spot: onTop(6), ...how }); } catch { no++; } check('bad sizes and places are refused', no === 4);
});
// The makers' published numbers, typed in again: screw circle, hole angles, most screw depth, boss, body and furthest bump.
const PUBLISHED = {
  neo: [50.8, [0, 45, 90, 135, 180, 225, 270], 5.5, 19.05, 3.5, 60, 60, 4.98], neo2: [50.8, [0, 45, 135, 180, 225, 315], 9.5, 19.05, 3.5, 60, 60, 4.98], vortex: [50.8, [0, 45, 135, 180, 225, 315], 6.35, 19.05, 0, 60, 60, 4.98],
  neo550: [25, [0, 90, 180, 270], 4.75, 13, 4.5, 35, 35, 3.2], x60: [50.8, [0, 30, 60, 90, 120, 150, 180, 210, 240, 300, 330], 6.35, 19.05, 4.7625, 60, 63.5, 4.98], x44: [34.925, [0, 30, 60, 90, 120, 150, 180, 210, 240, 300, 330], 6.35, 19.05, 4.7625, 44, 47.4, 4.98],
};
for (const [id, [circle, angles, deep, boss, high, body, bump, hole]] of Object.entries(PUBLISHED)) run(`holes: ${id} motor mount`, () => {
  const { Manifold } = wasm, m = MOTORS[id], def = MODELS[`mount-${id}`], p0 = defaultsOf(def), rod = (d, h, x = 0, y = 0, z = 0) => Manifold.cylinder(h, d / 2, d / 2, 64).translate(x, y, z), reach = bump - body / 2;
  const spots = angles.map((a) => [circle / 2 * Math.cos(a * Math.PI / 180), circle / 2 * Math.sin(a * Math.PI / 180)]);
  // The motor as published, face down on z = 0 with its boss and shaft pointing up. The bump is allowed at any angle.
  const round = wasm.CrossSection.circle(body / 2, 96), wide = body * 0.27, housing = bump > body ? wasm.CrossSection.hull([round, wasm.CrossSection.square([1, wide]).translate(reach - 1, -wide / 2)]) : round;
  const motor = (turn) => Manifold.union([housing.rotate(turn).extrude(60).translate(0, 0, -60), ...(high ? [rod(boss, high)] : []), rod(8, 30)]);
  for (const [name, p] of [['with a foot', p0], ['flat', { ...p0, foot: false }], ['thin', { ...p0, thick: 4 }], ['tall and thick', { ...p0, thick: 12, height: 90 }]]) {
    const s = def.build(wasm, p), b = s.boundingBox(), t = p.thick, got = holesIn(s, t / 2);
    check(`${m.label} ${name}: one solid on the bed`, bodies(wasm, s).length === 1 && near(b.min[2], 0, 1e-4) && b.max.every((v, i) => v - b.min[i] < 180), [0, 1, 2].map((i) => (b.max[i] - b.min[i]).toFixed(0)).join(' × '));
    const want = [[0, 0, boss], ...spots.map(([x, y]) => [x, y, hole])]; check(`${name}: matches the drawing`, want.every(([x, y, d]) => got.some((g) => Math.hypot(g.x - x, g.y - y) < 0.02 && near(g.d, d + 0.2, 0.05))) && got.length === want.length + (p.foot ? 0 : 4), `${got.length} holes`);
    // Underneath, then on the foot side, with the bump each way it can point.
    const under = Array.from({ length: bump > body ? 12 : 1 }, (_, k) => motor(k * 30)), above = under.map((x) => x.rotate([180, 0, 0]).translate(0, 0, t));
    check(`${name}: the motor sits against either side`, [...under, ...above].every((x) => x.intersect(s).volume() < 1e-3));
    const heads = SCREWS[m.screw], driver = spots.flatMap(([x, y]) => [rod(heads.thread, t + 2, x, y, -1), rod(heads.head + 0.5, 60, x, y, t)]); check(`${name}: every motor screw and a driver can reach`, driver.every((x) => x.intersect(s).volume() < 1e-3));
    if (!p.foot) continue;
    const n10 = SCREWS.no10, base = -p.height, wall = s.rotate([-90, 0, 0]), tube = holesIn(wall, -(base + t / 2)); // look down on the foot
    const xs = [...new Set(tube.map((h) => h.x.toFixed(2)))].map(Number).sort((a, c) => a - c), ys = [...new Set(tube.map((h) => h.y.toFixed(2)))].map(Number).sort((a, c) => a - c);
    check(`${name}: foot holes are 1/2 in apart and centred`, xs.length >= 2 && ys.length === 2 && tube.length === xs.length * 2 && [xs, ys].every((l) => l.slice(1).every((v, i) => near(v - l[i], 12.7, 0.02))) && near(xs[0] + xs.at(-1), 0, 0.02) && tube.every((h) => near(h.d, n10.close + 0.2, 0.05)), `${xs.length} × ${ys.length}`);
    check(`${name}: the foot is ${p.height.toFixed(1)} mm below the shaft`, near(b.min[1], -p.height, 1e-3));
    const zs = ys.map(Math.abs); check(`${name}: foot screws and a driver can reach`, xs.every((x) => zs.every((z) => Manifold.cylinder(14, n10.head / 2 + 0.25, n10.head / 2 + 0.25, 48).rotate([-90, 0, 0]).translate(x, base + t, z).intersect(s).volume() < 1e-3)));
  }
  const fit = screwFor(id, m.thick); check('the suggested screw holds and never bottoms out', fit && fit.into <= deep - 0.25 && fit.into >= m.deep * 0.4, fit && `${SCREWS[m.screw].label} × ${lengthName(m.screw, fit.long)}, ${fit.into.toFixed(1)} of ${deep} mm`);
  let bad = 0; for (let t = 3; t <= 25; t += 0.25) { const f = screwFor(id, t); if (f && f.into > deep) bad++; } check('at any thickness', bad === 0 && mountNote(id, { thick: m.thick }).includes(lengthName(m.screw, fit.long)));
  let no = 0; for (const q of [{ thick: 1 }, { height: 12 }, { room: 5 }, { height: 900 }]) try { buildMount(wasm, id, { ...p0, ...q }); } catch { no++; } check('sizes that cannot work are refused', no === 4);
  const back = importSTL(kernel, writeSTL(toMesh(def.build(wasm, p0)))); check('the STL re-opens watertight', back.watertight && near(back.solid.volume(), def.build(wasm, p0).volume(), 1));
});
run('holes: one at a time', () => {
  const { Manifold } = wasm, block = Manifold.cube([40, 40, 20], true).translate(0, 0, 10);
  for (const [id, s] of Object.entries(SCREWS)) {
    const cut = (style, depth = 'wall') => drill(wasm, block, { spot: onTop(20), holes: [screwHole(id, style)], depth }), at = (x, z) => holesIn(x.solid, z)[0]?.d ?? 0;
    const plain = cut('plain'), head = cut('head'), nut = cut('nut'), ins = cut('insert', insertDepth(id));
    check(`${s.label}: the screw goes through with a little room`, at(plain, 1) > s.thread + 0.15 && at(plain, 1) < s.thread + 0.7 && near(at(plain, 1), at(plain, 19), 1e-3), `${at(plain, 10).toFixed(2)} mm`);
    check(`${s.label}: the head sinks below the surface`, head.solid.intersect(Manifold.cylinder(s.headHigh + 0.1, s.head / 2 + 0.1, s.head / 2 + 0.1, 64).translate(0, 0, 20 - s.headHigh - 0.1)).volume() < 0.01 && at(head, 5) < s.head);
    const hex = (across) => wasm.CrossSection.circle(across / 2 / Math.cos(Math.PI / 6), 6).rotate(30).extrude(s.nutHigh + 0.1).translate(0, 0, 20 - s.nutHigh - 0.1);
    check(`${s.label}: the nut fits its pocket and cannot turn`, nut.solid.intersect(hex(s.nut)).volume() < 0.01 && nut.solid.intersect(hex(s.nut).rotate([0, 0, 30])).volume() > 0.5);
    check(`${s.label}: an insert hole is blind and deep enough`, near(at(ins, 19), s.insert, 0.02) && at(ins, 20 - s.insertLong - 0.5) > 0 && at(ins, 20 - s.insertLong - 1.6) === 0, `${at(ins, 19).toFixed(2)} mm`);
  }
  for (const [, b] of Object.entries(BEARINGS)) { const r = drill(wasm, block, { spot: onTop(20), holes: [{ x: 0, y: 0, d: b.d }] }); check(`${b.label}: the seat is the right size`, near(holesIn(r.solid, 10)[0].d, b.d, 0.02)); }
  // A hollow box: the first wall only, or right through.
  const box = Manifold.cube([60, 60, 60], true).subtract(Manifold.cube([54, 54, 54], true)), hole = { x: 0, y: 0, d: 5 }, area = Math.PI * 6.25;
  const one = drill(wasm, box, { spot: onTop(30), holes: [hole] }), all = drill(wasm, box, { spot: onTop(30), holes: [hole], depth: 'all' });
  check('“first wall” stops there', near(box.volume() - one.solid.volume(), area * 3, 0.5) && holesIn(one.solid, -28.5).length === 0); check('“everything” goes out the far side', near(box.volume() - all.solid.volume(), area * 6, 1));
  const close = Manifold.union([Manifold.cube([40, 40, 3], true), Manifold.cube([40, 40, 3], true).translate(0, 0, -3.3), Manifold.cube([2, 40, 8], true).translate(19, 0, -2)]); const c1 = drill(wasm, close, { spot: onTop(1.5), holes: [hole] }); check('a wall just behind is not marked', c1.notes.cut === 1 && near(close.trimByPlane([0, 0, -1], 1.7).volume(), c1.solid.trimByPlane([0, 0, -1], 1.7).volume(), 1e-3));
  const thin = drill(wasm, box, { spot: onTop(30), holes: [screwHole('M4', 'nut')], test: true }); check('no nut pocket where the wall is too thin', !thin.fits[0] && thin.why.thin === 1);
  const poke = drill(wasm, box, { spot: onTop(30), holes: [hole], depth: 8 }); check('says when a set depth comes out the other side', poke.notes.poked === 1);
  // On a slope, square to it.
  const k = Math.SQRT1_2, tilt = block.rotate([0, 45, 0]), mid = [20 * k, 0, 20 * k], r = drill(wasm, tilt, { spot: { point: mid, right: [k, 0, -k], up: [0, 1, 0], out: [k, 0, k] }, holes: [{ x: 5, y: 3, d: 6 }] }), flat = r.solid.rotate([0, -45, 0]), got = holesIn(flat, 10)[0];
  check('holes go in square to a sloping face', got && near(got.x, 5, 0.02) && near(got.y, 3, 0.02) && near(got.d, 6, 0.02), got && `${got.x.toFixed(3)}, ${got.y.toFixed(3)}`);
});
run('model holes', () => {
  const car = MODELS.rcbody.build(wasm, defaultsOf(MODELS.rcbody)), b = car.boundingBox(), M = toMesh(car);
  // The highest point of the roof line, then a screw through it.
  const ray = car.intersect(wasm.Manifold.cylinder(500, 0.2, 0.2, 8).translate(-20, 0, 0)), z = ray.boundingBox().max[2], r = drill(wasm, car, { spot: onTop(z, -20), holes: [screwHole('M4', 'plain')] });
  check('a screw hole through the RC roof', r.notes.cut === 1 && !r.notes.split && bodies(wasm, r.solid).length === bodies(wasm, car).length && r.solid.volume() < car.volume(), `${(car.volume() - r.solid.volume()).toFixed(1)} mm³`);
  const back = importSTL(kernel, writeSTL(toMesh(r.solid))); check('and it survives being saved', back.watertight && M.tris.length > 0 && b.max[2] > 0);
  const s = splitModel(wasm, r.solid, { bed: [180, 180, 180] }); check('and still splits for printing', s.pieces.length > 1 && s.pieces.every((p) => p.fits));
});
run('trace', () => {
  const disc = (r, x0 = 60, y0 = 60) => (x, y) => Math.hypot(x - x0, y - y0) < r, one = (pic, kind) => { const ink = inkOf(pic, kind); return traceInk(ink, bestLevel(ink)); };
  const round = one(paint(120, 120, disc(40))), off = Math.max(...round[0].map(([x, y]) => Math.abs(Math.hypot(x - 60, y - 60) - 40)));
  check('a disc traces as one round loop', round.length === 1 && off < 0.25 && near(areaOfLoops(round), Math.PI * 1600, 30), `off by ${off.toFixed(2)} px at most`);
  const ring = one(paint(120, 120, (x, y) => disc(40)(x, y) && !disc(20)(x, y))); check('a ring keeps its hole', ring.length === 2 && near(areaOfLoops(ring), Math.PI * 1200, 40));
  check('up is up', (() => { const l = one(paint(60, 60, (x, y) => x > 10 && x < 20 && y > 5 && y < 15)); return Math.min(...l[0].map((p) => p[1])) > 40; })());
  check('a shape cut off by the edge still closes', near(areaOfLoops(one(paint(80, 80, (x) => x < 30))), 2400, 90));
  check('a clear background is noticed', inkOf(paint(60, 60, disc(20, 30, 30), { see: true })).kind === 'solid' && inkOf(paint(60, 60, disc(20, 30, 30))).kind === 'dark');
  const pale = one(paint(120, 120, disc(40)), 'light'); check('light parts can be used instead', near(areaOfLoops(pale), 14400 - Math.PI * 1600, 60));
  const board = one(paint(96, 96, (x, y) => (Math.floor(x / 12) + Math.floor(y / 12)) % 2 === 0)); check('touching corners do not break it', near(areaOfLoops(board), 4608, 160), `${board.length} loops`);
  const sized = toSize(ring, { width: 50 }); check('scales to the width asked for, centered', near(sized.width, 50, 1e-6) && near(Math.min(...sized.loops.flat().map((p) => p[0])), -25, 1e-6));
  check('a blank picture gives nothing', traceInk(inkOf(paint(40, 40, () => false)), 0.5).length === 0);
});
const SQUARE = [[[-5, -5], [5, -5], [5, 5], [-5, 5]]], TOP = { right: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1] }, FRONT = { right: [1, 0, 0], up: [0, 0, 1], out: [0, -1, 0] };
run('decal basics', () => {
  const { Manifold } = wasm, box = Manifold.cube([60, 40, 20], true), on = (solid, spots, mode, depth, loops = SQUARE) => applyDecal(wasm, solid, { loops, spots, mode, depth });
  const up = on(box, [{ point: [0, 0, 10], ...TOP }], 'raised', 1.5), down = on(box, [{ point: [0, 0, 10], ...TOP }], 'cut', 1.5);
  check('raised adds exactly its own volume', near(up.solid.volume() - box.volume(), 150, 0.01) && near(up.solid.boundingBox().max[2], 11.5, 1e-4) && up.notes.parts === 1);
  check('cut in removes exactly its own volume', near(box.volume() - down.solid.volume(), 150, 0.01) && !down.notes.through && down.notes.covered > 0.999);
  const both = on(box, [{ point: [10, -20, 0], ...FRONT }, { point: [10, 20, 0], right: [-1, 0, 0], up: [0, 0, 1], out: [0, 1, 0] }], 'raised', 2); check('two sides at once', near(both.solid.volume() - box.volume(), 400, 0.01) && near(both.solid.boundingBox().min[1], -22, 1e-3) && near(both.solid.boundingBox().max[1], 22, 1e-3));
  const edge = on(box, [{ point: [30, 0, 10], ...TOP }], 'raised', 1); check('trimmed at the edge, and says so', near(edge.solid.volume() - box.volume(), 50, 0.05) && near(edge.notes.covered, 0.5, 0.01) && near(edge.solid.boundingBox().max[0], 30, 1e-4));
  const step = Manifold.union(box, Manifold.cube([20, 40, 60]).translate(12, -20, -10)), wall = on(step, [{ point: [5, 0, 10], ...TOP }], 'cut', 1); check('beside a tall wall nothing inside the wall is touched', near(step.volume() - wall.solid.volume(), 100, 1) && wall.notes.parts === 1, (step.volume() - wall.solid.volume()).toFixed(2));
  // A round can: the lettering must stand the same height off the surface everywhere.
  const can = Manifold.cylinder(80, 30, 30, 256), wide = [[[-20, -6], [20, -6], [20, 6], [-20, 6]]], wrap = on(can, [{ point: [0, -30, 40], ...FRONT }], 'raised', 1);
  const far = toMesh(wrap.solid).positions; let reach = 0; for (let i = 0; i < far.length; i += 3) reach = Math.max(reach, Math.hypot(far[i], far[i + 1])); check('follows a round surface', near(reach, 31, 0.03) && wrap.notes.covered > 0.99 && wrap.notes.parts === 1 && near(wrap.solid.volume() - can.volume(), 100, 1), `${reach.toFixed(2)} mm from the middle`);
  check('wide shape on a can', on(can, [{ point: [0, -30, 40], ...FRONT }], 'cut', 1, wide).notes.parts === 1);
  // Thin shells: nothing may appear on, or be cut from, the far wall or the inside.
  const shell = Manifold.cube([60, 60, 60], true).subtract(Manifold.cube([57, 57, 57], true)), out = on(shell, [{ point: [0, 0, 30], ...TOP }], 'raised', 3), bite = on(shell, [{ point: [0, 0, 30], ...TOP }], 'cut', 0.8), hole = on(shell, [{ point: [0, 0, 30], ...TOP }], 'cut', 2);
  check('raised on a thin wall, deeper than the wall', near(out.solid.volume() - shell.volume(), 300, 0.1) && out.notes.parts === 1, (out.solid.volume() - shell.volume()).toFixed(2));
  check('cut into a thin wall', near(shell.volume() - bite.solid.volume(), 80, 0.1) && !bite.notes.through); check('says when a cut goes right through', hole.notes.through && near(shell.volume() - hole.solid.volume(), 150, 0.1));
  const tilt = box.rotate(20, 35, 10); check('works at any angle', (() => { const m = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => { const s = Manifold.cube(1e-3, true).translate(v).rotate(20, 35, 10).boundingBox(); return s.min.map((x, i) => (x + s.max[i]) / 2); }).map((v) => { const l = Math.hypot(...v); return v.map((x) => x / l); }); const r = on(tilt, [{ point: m[2].map((x) => x * 10), right: m[0], up: m[1], out: m[2] }], 'raised', 1); return near(r.solid.volume() - tilt.volume(), 100, 0.1) && r.notes.parts === 1; })());
  let bad = 0; for (const f of [() => on(box, [{ point: [0, 0, 10], ...TOP }], 'raised', 0), () => on(box, [{ point: [500, 0, 10], ...TOP }], 'raised', 1), () => on(box, [{ point: [0, 0, 10], ...TOP }], 'raised', 1, [])]) try { f(); } catch { bad++; } check('impossible requests are refused', bad === 3);
});
run('model decals on models', () => {
  const word = letters('42', 14); check('lettering has the height asked for', near(word.height, 14, 0.6) && word.loops.length >= 3, `${word.width.toFixed(1)} × ${word.height.toFixed(1)} mm, ${word.loops.length} loops, ${word.loops.flat().length} points`);
  // Finds the outer surface looking from a side through a point, as a click would.
  const spot = (solid, d, s, x) => { const { positions: p, tris } = toMesh(solid), u = (d + 1) % 3, v = (d + 2) % 3; let best = null;
    for (let i = 0; i < tris.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => { const o = tris[i + k] * 3; return [p[o], p[o + 1], p[o + 2]]; }), area = (b[u] - a[u]) * (c[v] - a[v]) - (b[v] - a[v]) * (c[u] - a[u]); if (Math.abs(area) < 1e-9) continue;
      const wb = ((x[u] - a[u]) * (c[v] - a[v]) - (x[v] - a[v]) * (c[u] - a[u])) / area, wc = ((b[u] - a[u]) * (x[v] - a[v]) - (b[v] - a[v]) * (x[u] - a[u])) / area; if (wb < 0 || wc < 0 || wb + wc > 1) continue;
      const q = [0, 1, 2].map((k) => a[k] + wb * (b[k] - a[k]) + wc * (c[k] - a[k])); if (!best || q[d] * s > best[d] * s) best = q; }
    return best; };
  const car = MODELS.rcbody.build(wasm, defaultsOf(MODELS.rcbody)), hood = spot(car, 2, 1, [150, 0.3, 0]), door = spot(car, 1, -1, [0.3, 0, 45]);
  for (const mode of ['raised', 'cut']) for (const [name, s] of [['hood', { point: hood, ...TOP }], ['door', { point: door, ...FRONT }]]) {
    const r = applyDecal(wasm, car, { loops: word.loops, spots: [s], mode, depth: 1 }), dv = Math.abs(r.solid.volume() - car.volume()), ink = areaOfLoops(word.loops);
    check(`${mode} number on the ${name}`, r.notes.parts === 1 && !r.notes.through && r.notes.covered > 0.97 && near(dv, ink, ink * 0.12), `${dv.toFixed(0)} of ${ink.toFixed(0)} mm³, ${JSON.stringify(r.notes)}`);
    if (mode === 'raised' && name === 'door') { const back = importSTL(kernel, writeSTL(toMesh(r.solid))); check('exports and re-opens watertight', back.watertight && near(back.solid.volume(), r.solid.volume(), 1)); checkSplit('RC body with a number', r.solid, { bed: [180, 180, 180] }); }
  }
  // Cutting across the grille slats at a slant leaves crumbs, which must not end up as loose parts.
  const nose = spot(car, 0, 1, [0, -30, 30]), star = applyDecal(wasm, car, { loops: letters('X*8', 25).loops, spots: [{ point: nose, right: [0, 1, 0], up: [0, 0, 1], out: [1, 0, 0] }], mode: 'cut', depth: 1 }); check('no crumbs after cutting across the grille', star.notes.parts === 1 && star.solid.volume() < car.volume(), JSON.stringify(star.notes));
  for (const kind of ['rocket', 'robot', 'gnome']) { const s = MODELS[kind].build(wasm, defaultsOf(MODELS[kind])), z = s.boundingBox().max[2] * 0.42, p = spot(s, 1, -1, [0.3, 0, z]), small = letters('A1', 8), r = applyDecal(wasm, s, { loops: small.loops, spots: [{ point: p, ...FRONT }], mode: 'raised', depth: 1 }); check(`letters on the ${kind}`, r.notes.parts === 1 && r.solid.volume() > s.volume(), `${(r.notes.covered * 100).toFixed(0)}% on the surface`); }
});
run('signs', () => {
  const word = letters('Team 42', 12), area = areaOfLoops(word.loops), sign = (how) => signOf(wasm, { loops: word.loops, ...how });
  const plate = sign({ base: 'plate' }), b = plate.solid.boundingBox(); check('a plate with raised letters is one part', plate.notes.parts === 1 && near(b.max[2] - b.min[2], 5, 1e-4) && near(b.max[0] - b.min[0], word.width + 10, 0.01));
  const cut = sign({ base: 'plate', mode: 'cut', depth: 1 }); check('letters can be cut into the plate', cut.notes.parts === 1 && near(cut.solid.boundingBox().max[2], 3, 1e-4) && near(plate.solid.volume() - cut.solid.volume(), area * 3, area * 0.02));
  for (const ring of [false, true]) { const s = sign({ base: 'outline', margin: 2, ring }); check(`a base that follows the outline is one part${ring ? ', with a key ring hole' : ''}`, s.notes.parts === 1 && s.solid.genus() === (ring ? 1 : 0), `genus ${s.solid.genus()}`); }
  check('without a base the letters are loose', sign({ base: 'none' }).notes.parts >= 6);
  let bad = false; try { sign({ base: 'plate', mode: 'cut', depth: 3 }); } catch { bad = true; } check('a cut deeper than the base is refused', bad);
  check('thin lines are noticed', signOf(wasm, { loops: [[[0, 0], [20, 0], [20, 0.4], [0, 0.4]]] }).notes.thin > 0.9 && plate.notes.thin < 0.05);
});
// Checks a brick set from scratch, without trusting the builder's own bookkeeping.
function checkSet(name, set) {
  const at = new Map(), key = (x, y, z) => `${x},${y},${z}`; let clash = 0, outside = 0, odd = 0;
  const sold = new Set(['1x1', '1x2', '1x3', '1x4', '1x6', '2x2', '2x3', '2x4', '2x6']);
  set.bricks.forEach((b, i) => { if (!sold.has(`${Math.min(b.w, b.d)}x${Math.max(b.w, b.d)}`)) odd++; for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) { if (x < 0 || y < 0 || x >= set.nx || y >= set.ny || b.z >= set.nz) outside++; if (at.has(key(x, y, b.z))) clash++; at.set(key(x, y, b.z), i); } });
  const seen = new Set([0]), queue = [0];
  while (queue.length) { const b = set.bricks[queue.pop()]; for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) for (const s of [-1, 1]) { const n = at.get(key(x, y, b.z + s)); if (n !== undefined && !seen.has(n)) { seen.add(n); queue.push(n); } } }
  check(`${name}: standard bricks, none overlapping`, clash === 0 && outside === 0 && odd === 0, `${set.bricks.length} bricks`);
  check(`${name}: every brick is held by studs, in one piece`, seen.size === set.bricks.length && set.groups === 1);
  check(`${name}: parts list adds up`, set.parts.reduce((n, p) => n + p.count, 0) === set.bricks.length);
}
const plainSet = (solid, options, color = '#c8281e') => { const m = toMesh(solid); return brickify([{ positions: m.positions, tris: m.tris, colorAt: () => color }], options); };
// Takes a finished puzzle apart for real, rather than trusting what the cutter says about it.
function checkPuzzle(name, solid, options = {}, { count = [0.6, 1.5], loose = 0.15 } = {}) {
  const t0 = performance.now(), r = makePuzzle(wasm, solid, options), ms = Math.round(performance.now() - t0), want = r.options.pieces, n = r.pieces.length;
  say(`\n${name}: ${n} pieces of ${want} asked, ${r.layers} layers, ${r.notes.knobs} knobs, ${r.notes.pegs} pegs, ${r.notes.loose} loose, ${ms} ms`);
  const solids = new Map(r.pieces.map((p) => [p.id, toSolid(wasm, p.mesh)])), list = [...solids.values()], vol = list.map((s) => s.volume());
  check(`${name}: about as many pieces as asked`, n >= want * count[0] && n <= want * count[1], `${n} of ${want}`);
  check(`${name}: every piece is one closed solid`, list.every((s) => s.volume() > 0 && bodies(wasm, s).length === 1), list.map((s) => bodies(wasm, s).length).filter((x) => x !== 1).join());
  check(`${name}: no crumbs`, Math.min(...vol) > r.volume / want * 0.1, `smallest ${Math.min(...vol).toFixed(0)}, average ${(r.volume / n).toFixed(0)} mm³`);
  let clash = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) clash = Math.max(clash, wasm.scope(() => list[i].intersect(list[j]).volume())); check(`${name}: no two pieces overlap`, clash < 0.05, `${clash.toFixed(4)} mm³`);
  // Put it together in the given order; each piece must come straight down past everything already there.
  let stuck = ''; check(`${name}: the order uses each piece once`, new Set(r.order).size === n && r.order.every((id) => solids.has(id)));
  r.order.forEach((id, k) => { for (const up of [0.4, 1.5, 4, 9, 20, 45, 90]) wasm.scope(() => { const s = solids.get(id).translate(0, 0, r.below.includes(id) ? -up : up), sb = s.boundingBox(); for (const q of r.order.slice(0, k)) { const p = r.pieces.find((x) => x.id === q).bounds; if ([0, 1, 2].every((a) => sb.min[a] < p.max[a] && p.min[a] < sb.max[a]) && s.intersect(solids.get(q)).volume() > 0.05) stuck ||= `piece ${id} on ${q} at ${up} mm`; } }); });
  check(`${name}: every piece goes straight into place`, !stuck, stuck || (r.below.length ? `${r.below.length} from below` : ''));
  const b = solid.boundingBox(), k = r.scale; let ref = solid.translate(-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]).scale(k); if (r.options.fill) ref = fillHollow(wasm, ref).solid;
  const whole = wasm.Manifold.union(list), added = whole.subtract(ref).volume(), missing = ref.subtract(whole).volume(); check(`${name}: together they make the model`, added < 0.1 + r.volume * 2e-5 && missing < r.volume * 0.09, `missing ${(missing / r.volume * 100).toFixed(1)}%, added ${added.toFixed(2)} mm³`);
  check(`${name}: nearly every piece is held`, r.notes.loose <= Math.max(1, n * loose), `${r.notes.loose} of ${n}`);
  return { r, solids };
}
for (const [kind, m] of WHOLE) run(`puzzle ${kind}`, () => { const { r } = checkPuzzle(m.label, m.build(wasm, defaultsOf(m))); check('finished in good time and lost nothing that shows', r.notes.lost < 60, `${r.notes.lost.toFixed(1)} mm³`); });
run('puzzle: plain shapes and settings', () => {
  const box = wasm.Manifold.cube([100, 60, 60]);
  checkPuzzle('Box', box); checkPuzzle('Box in 2', box, { pieces: 2 }, { count: [1, 1] }); checkPuzzle('Box in 36, loose fit', box, { pieces: 36, gap: 0.3 });
  checkPuzzle('Flat plate', wasm.Manifold.cube([200, 150, 4]), { pieces: 24 }); checkPuzzle('Small ball', wasm.Manifold.sphere(50, 96), { size: 80, pieces: 12 });
  const a = makePuzzle(wasm, box), b = makePuzzle(wasm, box), c = makePuzzle(wasm, box, { seed: 2 }), key = (r) => r.pieces.map((p) => p.volume.toFixed(2)).join(); check('the same settings give the same puzzle', key(a) === key(b)); check('shuffling gives another one', key(a) !== key(c));
  check('scaled to the size asked for', Math.abs(Math.max(...a.size) - 140) < 0.01);
  // The gap: two boxes' worth of knob, measured across a seam.
  for (const gap of [0.1, 0.25]) { const r = makePuzzle(wasm, box, { pieces: 2, gap }), [p, q] = r.pieces.map((x) => toSolid(wasm, x.mesh)); check(`a ${gap} mm gap is left on each side`, Math.abs(p.minGap(q, 3) - gap * 2) < 0.02, p.minGap(q, 3).toFixed(3)); }
  const shell = box.subtract(wasm.Manifold.cube([94, 54, 57]).translate(3, 3, 0)), full = fillHollow(wasm, shell); check('an open box is filled', full.filled && full.solid.volume() / box.volume() > 0.97 && full.solid.volume() < box.volume() + 1, (full.solid.volume() / box.volume()).toFixed(3)); check('and still looks the same outside', full.solid.subtract(box).volume() < 0.5);
  const sealed = box.subtract(wasm.Manifold.cube([80, 40, 40]).translate(10, 10, 10)); check('a sealed hollow is filled', Math.abs(fillHollow(wasm, sealed).solid.volume() - box.volume()) < 1); check('a solid box is left alone', !fillHollow(wasm, box).filled);
  for (const [name, bad] of [['too small', { size: 10 }], ['one piece', { pieces: 1 }], ['huge gap', { gap: 2 }]]) { let said = ''; try { makePuzzle(wasm, box, bad); } catch (e) { said = e.message; } check(`refuses ${name}`, said.includes('between'), said); }
});
for (const kind of ['robot', 'ship', 'castle', 'gnome', 'rcbody']) run(`puzzle ${kind} in 36`, () => { const m = MODELS[kind]; checkPuzzle(`${m.label} in 36`, m.build(wasm, defaultsOf(m)), { pieces: 36, seed: 3 }, { loose: 0.3 }); });
run('bricks: every model', () => { for (const [kind, m] of WHOLE) {
  const p = defaultsOf(m), mesh = toMesh(m.build(wasm, p)), set = brickify([{ positions: mesh.positions, tris: mesh.tris, colorAt: m.paint(p) }], { studs: 28 }); kernel.cleanup();
  checkSet(m.label, set); if (kind !== 'dinosaur') check(`${m.label}: has its colors`, set.colors.length >= 3 && set.colors.every((c) => /^#[0-9a-f]{6}$/.test(c)), `${set.colors.length}`);
} });
run('bricks: color frames', () => { for (const [kind] of FIGURES) { const f = {}; buildFigure(wasm, kind, { height: 100 }, f); kernel.cleanup(); check(`color scheme lines up with the ${kind}`, [f.x, f.y, f.z, f.tall].every((v, i) => near(v, FRAMES[kind][i], 0.05)), [f.x, f.y, f.z, f.tall].map((v) => v.toFixed(3)).join(', ')); } });
run('bricks: shapes', () => {
  const block = plainSet(wasm.Manifold.cube([80, 40, 48]), { studs: 10, hollow: false }); checkSet('Solid block', block);
  check('a block is the size it should be', block.nx === 10 && block.ny === 5 && block.nz === 5 && block.bricks.reduce((n, b) => n + b.w * b.d, 0) === 250);
  const ball = wasm.Manifold.sphere(50, 64), full = plainSet(ball, { studs: 30, hollow: false }), hollow = plainSet(ball, { studs: 30 }); checkSet('Ball', full); checkSet('Hollow ball', hollow); check('hollow uses fewer bricks', hollow.bricks.length < full.bricks.length * 0.85, `${hollow.bricks.length} against ${full.bricks.length}`);
  checkSet('Hanging arch', plainSet(wasm.Manifold.cube([120, 20, 80]).subtract(wasm.Manifold.cube([90, 30, 65]).translate(15, -5, -1)), { studs: 24 }));
  checkSet('One-brick-thick plate', plainSet(wasm.Manifold.cube([200, 200, 9]), { studs: 24 }));
  checkSet('Two separate posts', plainSet(wasm.Manifold.union([wasm.Manifold.cube([20, 20, 60]), wasm.Manifold.cube([20, 20, 60]).translate(60, 0, 0)]), { studs: 16 }));
  const [a, b] = [wasm.Manifold.cube(40), wasm.Manifold.cube(40).translate(0, 0, 40)].map(toMesh), two = brickify([{ positions: a.positions, tris: a.tris, colorAt: () => '#111111' }, { positions: b.positions, tris: b.tris, colorAt: () => '#eeeeee' }], { studs: 12 });
  checkSet('Two colors', two); check('each object keeps its color', two.bricks.every((k) => two.colors[k.color] === (k.z < two.nz / 2 ? '#111111' : '#eeeeee')));
  check('the same model always gives the same set', JSON.stringify(plainSet(ball, { studs: 20 })) === JSON.stringify(plainSet(ball, { studs: 20 })));
  let no = 0; for (const s of [2, 500]) try { plainSet(ball, { studs: s }); } catch { no++; } check('refuses silly sizes', no === 2);
});
run('bricks: printed parts clip together', () => {
  for (const size of ['1x1', '1x2', '1x4', '2x2', '2x3', '2x4', '2x6']) {
    const b = brickPart(wasm, size), [d, w] = size.split('x').map(Number), box = b.boundingBox();
    check(`${size} is one solid of the right size`, bodies(wasm, b).length === 1 && near(box.max[0] - box.min[0], w * 8 - 0.2, 0.01) && near(box.max[1] - box.min[1], d * 8 - 0.2, 0.01) && near(box.max[2], 11.4, 0.01) && near(box.min[2], 0, 1e-6));
    const press = (part) => part.translate(0, 0, 9.6).intersect(part).volume(), nudge = (part) => part.translate(0.15, 0, 9.6).intersect(part).volume();
    // Seated: the studs just touch the walls and tubes. Nudged sideways: they bite at once, so there is no slop.
    check(`${size} stacks with a light grip`, press(b) < 1.2 * w * d && nudge(b) > press(b) + 0.05, `${press(b).toFixed(2)} mm³, nudged ${nudge(b).toFixed(2)}`);
    check(`${size} sits beside its neighbour`, b.translate(w * 8, 0, 0).intersect(b).volume() < 1e-6);
  }
  const grip = (fit) => { const b = brickPart(wasm, '2x4', fit); return b.translate(0, 0, 9.6).intersect(b).volume(); }; check('higher levels grip harder', grip(0.15) > grip(0.1) && grip(0.1) > grip(0.05) && grip(0.05) > grip(0) && grip(0) >= grip(-0.1), FIT_LEVELS.map((f) => grip(f).toFixed(2)).join(' < '));
});
run('bricks: fit test', () => {
  const all = fitTest(wasm), box = all.boundingBox(), parts = bodies(wasm, all), size = [0, 1].map((i) => box.max[i] - box.min[i]);
  check('48 separate parts, flat on the bed', parts.length === FIT_LEVELS.length * TEST_ROW.length && parts.length === 48 && parts.every((b) => near(b.boundingBox().min[2], 0, 1e-4)), `${(all.volume() / 1000).toFixed(0)} cm³`);
  check('fits a small printer', size.every((v) => v <= 176), size.map((v) => v.toFixed(0)).join(' × ') + ' mm');
  const boxes = parts.map((b) => b.boundingBox()); let gap = Infinity; boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => { gap = Math.min(gap, Math.max(...[0, 1].map((k) => Math.max(a.min[k] - b.max[k], b.min[k] - a.max[k])))); })); check('parts are well apart', gap > 2.5, `${gap.toFixed(2)} mm`);
  for (const [name, tall] of [['full height', TALL], ['thin', THIN]]) {
    // How hard same-dot bricks press on each other must rise with every dot, for every size.
    for (const s of ['1x2', '2x2', '2x4']) { const press = FIT_LEVELS.map((f, i) => { const b = brickPart(wasm, s, f, { tall, dots: i + 1 }); return b.translate(0, 0, tall).intersect(b).volume(); }); check(`${name} ${s}: 1 to 8 dots goes from loose to tight`, press[0] < 1e-3 && press[2] < 0.3 && press.slice(3).every((v, i) => v > press[i + 2] + 1e-3), press.map((v) => v.toFixed(2)).join(', ')); }
    const plain = brickPart(wasm, '1x2', 0, { tall }).volume(), dot = Math.PI * 0.64 * 0.6; check(`${name}: the dots can be counted`, [1, 6].every((n) => near(plain - brickPart(wasm, '1x2', 0, { tall, dots: n }).volume(), n * dot, n * 0.04)));
    // Slice through the dots from the front: each one must be a separate mark, with plastic between.
    const marks = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => brickPart(wasm, '1x2', 0, { tall, dots: n }).rotate([90, 0, 0]).slice(-3.7).toPolygons().length - 1); check(`${name}: 1 to 8 separate dots, even on the shortest brick`, marks.every((m, i) => m === i + 1), marks.join(' '));
  }
  const thick = brickPart(wasm, '2x4', 0), thin = brickPart(wasm, '2x4', 0, { tall: THIN }); check('thin and full bricks clip onto each other', near(thin.boundingBox().max[2], 5, 0.01) && thin.translate(0, 0, TALL).intersect(thick).volume() < 0.3 && thick.translate(0, 0, THIN).intersect(thin).volume() < 0.3 && bodies(wasm, thin).length === 1);
  const back = importSTL(kernel, writeSTL(toMesh(all))); check('the STL re-opens watertight with all its parts', back.watertight && bodies(wasm, back.solid).length === 48);
  check('dots match the Brick fit setting', FIT_LEVELS.length === 8 && FIT_LEVELS[2] === 0 && near(FIT_LEVELS[5], 0.15, 1e-9));
  const some = fitTest(wasm, { from: 6, to: 8 }), tail = brickPart(wasm, '2x4', FIT_LEVELS[7], { dots: 8 }).volume(); check('6 to 8 dots on their own', bodies(wasm, some).length === 18 && bodies(wasm, some).some((b) => near(b.volume(), tail, 0.01)) && some.boundingBox().max[1] - some.boundingBox().min[1] < 62);
  let no = 0; for (const p of [{ from: 0 }, { to: 9 }, { from: 5, to: 4 }, { from: 1.5 }]) try { fitTest(wasm, p); } catch { no++; } check('refuses levels that do not exist', no === 4);
});
run('bricks: print plates', () => {
  const p = defaultsOf(MODELS.robot), mesh = toMesh(MODELS.robot.build(wasm, p)), set = brickify([{ positions: mesh.positions, tris: mesh.tris, colorAt: MODELS.robot.paint(p) }], { studs: 28 }); kernel.cleanup();
  const reach = (size) => { const [d, w] = size.split('x').map(Number); return [w * 4 - 0.1, d * 4 - 0.1]; };
  const sound = (name, plates, bed) => {
    const all = plates.flatMap((q) => q.items), sizes = new Map(set.bricks.map((b) => [b.n, `${Math.min(b.w, b.d)}x${Math.max(b.w, b.d)}`]));
    check(`${name}: every brick is there exactly once`, all.length === set.bricks.length && new Set(all.map((i) => i.n)).size === all.length && all.every((i) => sizes.get(i.n) === i.size), `${plates.length} plates`);
    check(`${name}: all inside the bed`, all.every((i) => { const [a, b] = reach(i.size); return i.x - a >= 2.99 && i.y - b >= 2.99 && i.x + a <= bed[0] - 2.99 && i.y + b <= bed[1] - 2.99; }));
    let tight = Infinity; for (const q of plates) q.items.forEach((i, k) => { for (const j of q.items.slice(k + 1)) { const [a, b] = reach(i.size), [c, d] = reach(j.size); tight = Math.min(tight, Math.max(Math.abs(i.x - j.x) - a - c, Math.abs(i.y - j.y) - b - d)); } });
    check(`${name}: bricks keep their distance`, tight > 2.9, `${tight === Infinity ? 'single bricks' : tight.toFixed(2) + ' mm'}`);
  };
  for (const bed of [[180, 180, 180], [220, 220, 250], [250, 210, 220], [60, 60, 60]]) { const sorted = layoutPlates(set, bed), mixed = layoutPlates(set, bed, { byColor: false }); sound(`${bed[0]} × ${bed[1]} bed`, sorted, bed); sound(`${bed[0]} × ${bed[1]} bed, mixed`, mixed, bed);
    check('one color per plate when asked, and mixing never needs more', sorted.every((q) => q.items.every((i) => set.bricks[i.n].color === q.color)) && mixed.length <= sorted.length, `${sorted.length} sorted, ${mixed.length} mixed`); }
  check('a small set fits on one plate', layoutPlates(plainSet(wasm.Manifold.cube([40, 40, 48]), { studs: 8 }), [180, 180, 180]).length === 1);
  let no = 0; for (const bed of [[40, 200, 200], [200, 200, 5]]) try { layoutPlates(set, bed); } catch { no++; } check('says so when the bed is too small', no === 2);
  // Write a real plate, read it back, and count what is on it.
  const plate = layoutPlates(set, [180, 180, 180], { byColor: false })[0], parts = Object.fromEntries([...new Set(plate.items.map((i) => i.size))].map((s) => [s, toMesh(brickPart(wasm, s))]));
  const stl = writeSTL(plate.items.map((i) => ({ ...parts[i.size], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i.x, i.y, 0, 1] }))), back = importSTL(kernel, stl), loose = bodies(wasm, back.solid), box = back.solid.boundingBox();
  check('a plate STL holds separate, watertight bricks', back.watertight && loose.length === plate.items.length, `${loose.length} bricks, ${(stl.byteLength / 1e6).toFixed(1)} MB`);
  check('all lying flat on the bed, studs up', loose.every((b) => near(b.boundingBox().min[2], 0, 0.01) && near(b.boundingBox().max[2], 11.4, 0.01)) && box.min[0] >= 2.9 && box.max[0] <= 177.1 && box.max[1] <= 177.1);
  check('colors get everyday names', colorName('#c8281e') === 'red' && colorName('#ffffff') === 'white' && colorName('#000000') === 'black' && colorName('#2060c0') === 'blue');
});
run('bricks: one solid, and instructions', () => {
  const p = defaultsOf(MODELS.robot), mesh = toMesh(MODELS.robot.build(wasm, p)), set = brickify([{ positions: mesh.positions, tris: mesh.tris, colorAt: MODELS.robot.paint(p) }], { studs: 24 }), solid = brickSolid(wasm, set);
  check('the set as one solid is closed and in one piece', bodies(wasm, solid).length === 1 && solid.volume() > set.bricks.reduce((n, b) => n + b.w * b.d, 0) * 8 * 8 * 9.6, `${(solid.volume() / 1000).toFixed(0)} cm³`);
  const back = importSTL(kernel, writeSTL(toMesh(solid))); check('and survives being saved as an STL', back.watertight && near(back.solid.volume(), solid.volume(), solid.volume() * 1e-3));
  const html = booklet(set, '<script>alert(1)</script>', { cover: '', pictures: [] }), drawn = (html.match(/class="step"/g) ?? []).length;
  check('one step per layer', drawn === new Set(set.bricks.map((b) => b.z)).size, `${drawn} steps`); check('a model name cannot inject code', !html.includes('<script>'));
  // A brick that floats must be announced, and must really be joined by the layer it names.
  const ok = set.bricks.every((b) => { const at = new Map(set.bricks.filter((k) => k.z <= b.joins).flatMap((k) => { const o = []; for (let y = k.y; y < k.y + k.d; y++) for (let x = k.x; x < k.x + k.w; x++) o.push([`${x},${y},${k.z}`, k]); return o; })); const seen = new Set([b]), q = [b]; while (q.length) { const k = q.pop(); if (k.z === 0) return true; for (let y = k.y; y < k.y + k.d; y++) for (let x = k.x; x < k.x + k.w; x++) for (const s of [-1, 1]) { const n = at.get(`${x},${y},${k.z + s}`); if (n && !seen.has(n)) { seen.add(n); q.push(n); } } } return false; });
  check('hanging bricks are joined when the instructions say', ok && set.bricks.some((b) => b.joins > b.z) && Array.from({ length: set.nz }, (_, z) => looseNote(set.bricks, z)).some((n) => n.includes('joined by layer')));
});
run('memory is released', () => {
  const heap = () => (wasm.HEAPU8 ?? wasm.HEAP8).length / 1e6, mesh = toMesh(MODELS.robot.build(wasm, defaultsOf(MODELS.robot)));
  const once = () => { kernel.cleanup(); const s = toSolid(wasm, mesh), r = splitModel(wasm, s, { bed: [180, 180, 180] }); kernel.cleanup(); return [s, r]; };
  const [source] = once(), first = heap(); for (let i = 0; i < 4; i++) once();
  check('five splits in a row need no more memory than one', heap() - first < 60, `${Math.round(first)} MB, then ${Math.round(heap())} MB`);
  const probe = wasm.Manifold.cube(5), made = [probe, probe.transform([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1]), probe.decompose()[0], probe.slice(1), wasm.CrossSection.ofPolygons([[[0, 0], [1, 0], [0, 1]]])];
  kernel.cleanup(); check('every kind of solid is freed', [source, ...made].every((o) => o.isDeleted()));
});
run('pack', () => {
  const items = Array.from({ length: 9 }, (_, i) => ({ key: i, size: [50, 50, 10] })), r = packPlates(items, [180, 180, 180]);
  check('nine tiles pack on one plate', r.count === 1);
});

if (isPage) {
  const only = new URLSearchParams(location.search).get('only'), todo = cases.map((c, i) => i).filter((i) => !only || only.split(",").some((t) => cases[i].name.includes(t)));
  const log = document.getElementById('log'), sum = document.getElementById('sum'), slots = new Map(), t0 = performance.now();
  for (const i of todo) { const d = document.createElement('div'); slots.set(i, d); log.append(d); }
  // Leave some of the computer free. Whole models take longest, so they go first.
  const count = Math.min(todo.length, 6, Math.max(1, (navigator.hardwareConcurrency || 4) - 2)), queue = [...todo].sort((a, b) => /^(model|bricks)/.test(cases[b].name) - /^(model|bricks)/.test(cases[a].name));
  let pass = 0, fail = 0, left = todo.length;
  const show = () => { sum.textContent = `${pass} passed, ${fail} failed${left ? `, ${left} of ${todo.length} cases still running` : ` in ${Math.round((performance.now() - t0) / 1000)} s`}`; if (!left) window.__done = { pass, fail }; };
  const finish = (i, result) => {
    for (const [t, c] of result) { const d = document.createElement('div'); d.textContent = t; d.className = c; slots.get(i).append(d); if (c === 'ok') pass++; if (c === 'bad') fail++; }
    left--; show();
  };
  show();
  for (let k = 0; k < count; k++) {
    const w = new Worker(import.meta.url, { type: 'module' }); let now = null;
    const next = () => { now = queue.shift() ?? null; if (now === null) w.terminate(); else w.postMessage(now); };
    w.onmessage = ({ data }) => { if (!data.ready) finish(now, data.lines); next(); };
    w.onerror = (e) => { finish(now ?? queue.shift(), [[`FAIL  the test worker stopped: ${e.message}`, 'bad']]); w.terminate(); };
  }
} else {
  kernel = await loadKernel(); wasm = kernel.wasm;
  onmessage = ({ data: i }) => {
    lines = [];
    try { cases[i].fn(); } catch (e) { check(cases[i].name, false, e.message); }
    kernel.cleanup(); postMessage({ lines });
  };
  postMessage({ ready: true });
}
