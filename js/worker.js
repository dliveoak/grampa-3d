// All geometry runs here, off the main thread, so the page never freezes.
import { loadKernel, toMesh, toSolid } from './core/kernel.js';
import { SHAPES, buildSketch } from './core/shapes.js';
import { MODELS } from './core/library.js';
import { importSTL } from './core/stl.js';
import { splitModel, bodies } from './core/splitter.js';
import { carve } from './core/carve.js';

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
