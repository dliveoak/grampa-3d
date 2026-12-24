// Loads the Manifold solid-geometry engine (WASM) and adds automatic memory clean-up.
// Every solid created between two cleanup() calls is freed together.
export const MANIFOLD_URL = 'https://cdn.jsdelivr.net/npm/manifold-3d@3.3.2/';

export async function loadKernel() {
  const { default: Module } = await import(MANIFOLD_URL + 'manifold.js');
  const wasm = await Module({ locateFile: (f) => MANIFOLD_URL + f });
  wasm.setup();

  let live = new Set();
  const keep = (v) => {
    if (v instanceof wasm.Manifold || v instanceof wasm.CrossSection) live.add(v);
    else if (Array.isArray(v)) v.forEach(keep);
    return v;
  };
  const wrap = (owner, names) => {
    for (const name of names) {
      const fn = owner[name];
      if (typeof fn === 'function') owner[name] = function (...a) { return keep(fn.apply(this, a)); };
    }
  };
  // wasm.Manifold.prototype is only a child of the prototype real solids use, so hook its parent.
  // Hooking the child looks right but silently misses every result, and memory is never freed.
  const base = (cls) => Object.getPrototypeOf(cls.prototype);
  wrap(base(wasm.Manifold), ['add', 'subtract', 'intersect', 'split', 'splitByPlane', 'trimByPlane',
    'slice', 'project', 'hull', 'decompose', 'transform', 'translate', 'rotate', 'scale', 'mirror', 'simplify']);
  wrap(base(wasm.CrossSection), ['add', 'subtract', 'intersect', 'offset', 'extrude', 'revolve', 'hull',
    'decompose', 'transform', 'translate', 'rotate', 'scale', 'mirror', 'simplify']);
  wrap(wasm.Manifold, ['cube', 'cylinder', 'sphere', 'extrude', 'revolve', 'ofMesh', 'union', 'difference',
    'intersection', 'hull', 'compose', 'levelSet']);
  wrap(wasm.CrossSection, ['square', 'circle', 'union', 'difference', 'intersection', 'hull', 'compose', 'ofPolygons']);

  const cleanup = () => {
    for (const o of live) if (!o.isDeleted()) o.delete();
    live.clear();
  };
  // Runs fn, then frees every solid it made except the ones inside its return value.
  wasm.scope = (fn) => {
    const outer = live, kept = new Set(); live = new Set();
    const find = (v, depth) => {
      if (!v || typeof v !== 'object' || depth > 5) return;
      if (v instanceof wasm.Manifold || v instanceof wasm.CrossSection) kept.add(v);
      else if (!ArrayBuffer.isView(v)) for (const x of Object.values(v)) find(x, depth + 1);
    };
    try { const r = fn(); find(r, 0); return r; } finally {
      for (const o of live) { if (kept.has(o)) outer.add(o); else if (!o.isDeleted()) o.delete(); }
      live = outer;
    }
  };
  return { wasm, cleanup };
}

// Plain mesh = { positions: Float32Array (xyz…), tris: Uint32Array (abc…) }
export function toMesh(solid) {
  const m = solid.getMesh();
  let positions = m.vertProperties;
  if (m.numProp !== 3) {
    const n = positions.length / m.numProp, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = positions[i * m.numProp + k];
    positions = p;
  }
  return { positions: Float32Array.from(positions), tris: Uint32Array.from(m.triVerts) };
}

export function toSolid(wasm, mesh, matrix) {
  const m = new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.tris });
  m.merge();
  const s = wasm.Manifold.ofMesh(m);
  return matrix ? s.transform(matrix) : s;
}
