// All geometry runs here, off the main thread, so the page never freezes.
import { loadKernel, toMesh, toSolid } from './core/kernel.js';
import { SHAPES, buildSketch } from './core/shapes.js';
import { MODELS } from './core/library.js';
import { importSTL } from './core/stl.js';
import { splitModel, bodies } from './core/splitter.js';
import { carve } from './core/carve.js';
import { applyDecal, signOf } from './core/decal.js';
import { drill } from './core/holes.js';
import { makePuzzle } from './core/puzzle.js';
import { brickify, brickPart, brickSolid } from './core/bricks.js';

const ready = loadKernel();

const jobs = {
  init: () => ({}),
  shape: ({ wasm }, { kind, params }) => {
    for (const v of Object.values(params)) if (typeof v === 'number' && !(v >= 0 && v <= 5000)) throw new Error('Sizes must be between 0 and 5000 mm.');
    const s = MODELS[kind] ? MODELS[kind].build(wasm, params) : kind === 'sketch' ? buildSketch(wasm, params) : SHAPES[kind].build(wasm, params);
    if (s.isEmpty() || s.volume() <= 0) throw new Error('Those sizes make an empty shape.');
    return { mesh: toMesh(s), volume: s.volume() };
  },
  importSTL: (kernel, { buffer }) => {
    const r = importSTL(kernel, buffer);
    return { mesh: r.solid ? toMesh(r.solid) : r.mesh, watertight: r.watertight, notes: r.notes, volume: r.solid?.volume() ?? 0 };
  },
  // items: [{ mesh, matrix }]
  combine: ({ wasm }, { op, items }) => {
    const solids = items.map((i) => toSolid(wasm, i.mesh, i.matrix));
    const { Manifold } = wasm;
    const out = op === 'hull' ? Manifold.hull(solids) : op === 'subtract' ? Manifold.difference(solids) : op === 'intersect' ? Manifold.intersection(solids) : Manifold.union(solids);
    if (out.isEmpty()) throw new Error(op === 'intersect' ? 'These shapes do not overlap, so nothing would be left.' : 'Nothing would be left after that.');
    return { mesh: toMesh(out), volume: out.volume() };
  },
  // Cuts each item with the same drawn shapes. Items the cut misses come back as null.
  carve: ({ wasm }, { items, cut }) => {
    let removed = 0;
    const out = items.map((i) => {
      const s = toSolid(wasm, i.mesh, i.matrix), before = s.volume(), r = carve(wasm, s, cut), after = r.volume();
      if (before - after < Math.max(0.01, before * 1e-7)) return null;
      removed += before - after;
      return after < 0.01 ? { empty: true } : { mesh: toMesh(r), parts: bodies(wasm, r).length };
    });
    if (!removed) throw new Error('The shape you drew does not touch the model.');
    if (out.every((x) => x?.empty) && out.length === items.length) throw new Error('That would remove the whole model.');
    return { items: out, removed };
  },
  // Text and pictures: on a model, or as an object of their own.
  decal: ({ wasm }, { item, ...how }) => { const { solid, notes } = applyDecal(wasm, toSolid(wasm, item.mesh, item.matrix), how); return { mesh: toMesh(solid), notes }; },
  sign: ({ wasm }, how) => { const { solid, notes } = signOf(wasm, how); return { mesh: toMesh(solid), notes }; },
  // With how.test, only reports which holes have room.
  holes: ({ wasm }, { item, ...how }) => { const { solid, ...rest } = drill(wasm, toSolid(wasm, item.mesh, item.matrix), how); return { ...rest, mesh: solid && toMesh(solid) }; },
  // items: [{ mesh, matrix, inverse, color, kind, params }]
  bricks: (_, { items, studs, hollow, scheme }) => {
    const move = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
    let lo = Infinity, hi = -Infinity;
    const objects = items.map(({ mesh, matrix, inverse, color, kind, params }) => {
      const p = mesh.positions, q = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3) { const v = move(matrix, p[i], p[i + 1], p[i + 2]); q.set(v, i); lo = Math.min(lo, v[2]); hi = Math.max(hi, v[2]); }
      const paint = scheme === 'model' && params ? MODELS[kind]?.paint?.(params) : null;
      const bands = ['#c8281e', '#e8792b', '#f3c12c', '#3f8f46', '#2a63b0', '#7e4fa0'];
      const colorAt = scheme === 'rainbow' ? (x, y, z) => bands[Math.min(5, Math.max(0, Math.floor((hi - z) / (hi - lo) * 6)))] : paint ? (x, y, z) => paint(...move(inverse, x, y, z)) : () => color;
      return { positions: q, tris: mesh.tris, colorAt };
    });
    return brickify(objects, { studs, hollow });
  },
  brickParts: ({ wasm }, { sizes, fit }) => Object.fromEntries(sizes.map((s) => [s, toMesh(brickPart(wasm, s, fit))])),
  brickSolid: ({ wasm }, { set }) => ({ mesh: toMesh(brickSolid(wasm, set)) }),
  puzzle: ({ wasm }, { items, options }, progress) => {
    const solids = items.map((i) => toSolid(wasm, i.mesh, i.matrix));
    return makePuzzle(wasm, solids.length > 1 ? wasm.Manifold.union(solids) : solids[0], options, (text) => progress({ text }));
  },
  separate: ({ wasm }, { item }) => bodies(wasm, toSolid(wasm, item.mesh, item.matrix)).map((s) => ({ mesh: toMesh(s), volume: s.volume() })),
  split: ({ wasm }, { items, options }, progress) => {
    const solids = items.map((i) => toSolid(wasm, i.mesh, i.matrix));
    return splitModel(wasm, solids.length > 1 ? wasm.Manifold.union(solids) : solids[0], options, progress);
  },
};

onmessage = async ({ data: { id, type, payload } }) => {
  try {
    const kernel = await ready;
    try {
      const result = jobs[type](kernel, payload, (p) => postMessage({ id, progress: p }));
      postMessage({ id, result });
    } finally { kernel.cleanup(); }
  } catch (e) {
    const net = /fetch|import|network|load/i.test(String(e?.message)) && type === 'init';
    postMessage({ id, error: net ? 'The geometry engine could not be downloaded. Check the internet connection and reload.' : (e?.message || String(e)) });
  }
};
