// STL reading, writing and light repair. No dependencies.

export function parseSTL(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 15) throw new Error('This file is too small to be an STL.');
  const view = new DataView(buffer);
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  const looksText = String.fromCharCode(...bytes.subarray(0, 5)).toLowerCase() === 'solid';
  const isBinary = bytes.length >= 84 && count > 0 &&
    (84 + count * 50 === bytes.length || (!looksText && 84 + count * 50 <= bytes.length));
  const soup = isBinary ? readBinary(view, count) : readAscii(bytes);
  if (!soup.length) throw new Error('No triangles found. Is this really an STL file?');
  for (let i = 0; i < soup.length; i++) if (!Number.isFinite(soup[i])) throw new Error('This STL contains invalid coordinates.');
  return soup;
}

function readBinary(view, count) {
  const out = new Float32Array(count * 9);
  for (let i = 0, o = 84; i < count; i++, o += 50)
    for (let k = 0; k < 9; k++) out[i * 9 + k] = view.getFloat32(o + 12 + k * 4, true);
  return out;
}

function readAscii(bytes) {
  const text = new TextDecoder().decode(bytes);
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
  const out = [];
  for (let m; (m = re.exec(text));) out.push(+m[1], +m[2], +m[3]);
  out.length -= out.length % 9;
  return Float32Array.from(out);
}

// Merge corners that sit in the same spot, so triangles share vertices.
export function weld(soup, tolerance = 0) {
  const n = soup.length / 3;
  let size = 1; while (size < n * 2) size <<= 1;
  const table = new Int32Array(size).fill(-1), mask = size - 1;
  const pos = new Float32Array(soup.length), tris = new Uint32Array(n);
  const inv = tolerance > 0 ? 1 / tolerance : 0;
  const keys = new Float64Array(soup.length);
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  let used = 0;
  for (let i = 0; i < n; i++) {
    let h = 2166136261;
    const k = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const v = soup[i * 3 + c] + 0;           // +0 turns -0 into 0
      k[c] = inv ? Math.round(v * inv) : v;
      f[0] = k[c] === 0 ? 0 : k[c];
      h = Math.imul(h ^ u[0], 16777619); h ^= h >>> 15;
    }
    let slot = h & mask;
    for (;;) {
      const id = table[slot];
      if (id < 0) {
        table[slot] = used;
        for (let c = 0; c < 3; c++) { pos[used * 3 + c] = soup[i * 3 + c]; keys[used * 3 + c] = k[c]; }
        tris[i] = used++;
        break;
      }
      if (keys[id * 3] === k[0] && keys[id * 3 + 1] === k[1] && keys[id * 3 + 2] === k[2]) { tris[i] = id; break; }
      slot = (slot + 1) & mask;
    }
  }
  return { positions: pos.slice(0, used * 3), tris };
}

// Fix the usual STL defects: zero-area and duplicate triangles, flipped faces, small open holes.
export function repair(mesh) {
  const { positions } = mesh;
  const nv = positions.length / 3;
  const seen = new Map();
  let faces = [];
  const notes = { removed: 0, flipped: 0, holesFilled: 0 };
  for (let i = 0; i < mesh.tris.length; i += 3) {
    const t = [mesh.tris[i], mesh.tris[i + 1], mesh.tris[i + 2]];
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) { notes.removed++; continue; }
    const key = [...t].sort((a, b) => a - b).join();
    if (seen.has(key)) { notes.removed++; continue; }
    seen.set(key, 1); faces.push(t);
  }

  // Make neighbouring faces agree on which side is out.
  const edges = new Map();
  const ek = (a, b) => (a < b ? a * nv + b : b * nv + a);
  faces.forEach((t, fi) => {
    for (let e = 0; e < 3; e++) {
      const k = ek(t[e], t[(e + 1) % 3]);
      if (edges.has(k)) edges.get(k).push(fi); else edges.set(k, [fi]);
    }
  });
  const has = (t, a, b) => (t[0] === a && t[1] === b) || (t[1] === a && t[2] === b) || (t[2] === a && t[0] === b);
  const done = new Uint8Array(faces.length);
  for (let s = 0; s < faces.length; s++) {
    if (done[s]) continue;
    done[s] = 1;
    const queue = [s], shell = [s];
    let flips = 0;
    while (queue.length) {
      const t = faces[queue.pop()];
      for (let e = 0; e < 3; e++) {
        const a = t[e], b = t[(e + 1) % 3], pair = edges.get(ek(a, b));
        if (pair.length !== 2) continue;
        for (const o of pair) {
          if (done[o]) continue;
          if (has(faces[o], a, b)) { faces[o] = [faces[o][0], faces[o][2], faces[o][1]]; flips++; }
          done[o] = 1; queue.push(o); shell.push(o);
        }
      }
    }
    // Only judge inside/out when we had to touch this shell; an untouched inward shell is a cavity.
    if (flips) {
      let vol = 0;
      for (const fi of shell) vol += signedVolume(positions, faces[fi]);
      if (vol < 0) { for (const fi of shell) faces[fi] = [faces[fi][0], faces[fi][2], faces[fi][1]]; flips = shell.length - flips; }
      notes.flipped += flips;
    }
  }

  // Walk open boundaries and close each loop with a fan.
  const next = new Map();
  for (const t of faces) for (let e = 0; e < 3; e++) {
    const a = t[e], b = t[(e + 1) % 3];
    if (edges.get(ek(a, b)).length === 1) { if (next.has(b)) next.get(b).push(a); else next.set(b, [a]); }
  }
  const extra = [];
  for (const start of [...next.keys()]) {
    while (next.get(start)?.length) {
      const loop = [start];
      let v = next.get(start).pop();
      while (v !== start && next.get(v)?.length && loop.length < 100000) { loop.push(v); v = next.get(v).pop(); }
      if (v !== start || loop.length < 3) break;
      if (loop.length === 3) faces.push(loop);
      else {
        const c = [0, 0, 0];
        for (const i of loop) for (let k = 0; k < 3; k++) c[k] += positions[i * 3 + k] / loop.length;
        const ci = nv + extra.length / 3;
        extra.push(...c);
        for (let i = 0; i < loop.length; i++) faces.push([loop[i], loop[(i + 1) % loop.length], ci]);
      }
      notes.holesFilled++;
    }
  }
  const pos = new Float32Array(positions.length + extra.length);
  pos.set(positions); pos.set(extra, positions.length);

  let total = 0;
  for (const t of faces) total += signedVolume(pos, t);
  if (total < 0) { faces = faces.map((t) => [t[0], t[2], t[1]]); notes.flipped = faces.length; }
  return { mesh: { positions: pos, tris: Uint32Array.from(faces.flat()) }, notes };
}

function signedVolume(p, [a, b, c]) {
  const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2], bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2],
    cx = p[c * 3], cy = p[c * 3 + 1], cz = p[c * 3 + 2];
  return (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
}

// matrix: optional column-major 4x4 applied on the way out.
export function writeSTL(meshes, name = 'Grampa 3D') {
  const list = Array.isArray(meshes) ? meshes : [meshes];
  const count = list.reduce((s, m) => s + m.tris.length / 3, 0);
  const buf = new ArrayBuffer(84 + count * 50), view = new DataView(buf);
  // The header must not begin with "solid", or readers will think the file is text.
  const header = `Binary STL, mm - ${name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i) & 127);
  view.setUint32(80, count, true);
  let o = 84;
  const v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const { positions: p, tris, matrix: m } of list) {
    const flip = m && det3(m) < 0;
    for (let i = 0; i < tris.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        const j = tris[i + (flip ? 2 - c : c)] * 3, x = p[j], y = p[j + 1], z = p[j + 2];
        if (m) for (let r = 0; r < 3; r++) v[c][r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
        else { v[c][0] = x; v[c][1] = y; v[c][2] = z; }
      }
      const [a, b, d] = v;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = d[0] - a[0], wy = d[1] - a[1], wz = d[2] - a[2];
      const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], len = Math.hypot(...n) || 1;
      for (let k = 0; k < 3; k++) view.setFloat32(o + k * 4, n[k] / len, true);
      for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) view.setFloat32(o + 12 + c * 12 + k * 4, v[c][k], true);
      o += 50;
    }
  }
  return buf;
}

const det3 = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);

// Turn an uploaded STL into a solid, repairing it if needed.
export function importSTL(kernel, buffer) {
  const { wasm } = kernel;
  const soup = parseSTL(buffer);
  let lo = Infinity, hi = -Infinity;
  for (const v of soup) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo;
  let last = null;
  for (const tol of [0, span * 1e-6, span * 1e-5, span * 1e-4]) {
    const welded = weld(soup, tol);
    last ??= welded;
    for (const fix of [false, true]) {
      try {
        const r = fix ? repair(welded) : { mesh: welded, notes: null };
        const m = new wasm.Mesh({ numProp: 3, vertProperties: r.mesh.positions, triVerts: r.mesh.tris });
        const solid = wasm.Manifold.ofMesh(m);
        const st = solid.status();
        if ((st === 'NoError' || st?.value === 0) && !solid.isEmpty() && solid.volume() > 0)
          return { solid, watertight: true, notes: r.notes };
      } catch { /* not a closed solid at this tolerance; try the next fix */ }
    }
  }
  return { mesh: last, watertight: false, notes: null };
}
