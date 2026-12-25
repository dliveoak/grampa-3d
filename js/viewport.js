// The 3D view: cutting-mat floor, objects, drag handles, split results.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const rad = Math.PI / 180;
export function matrixOf(o) {
  return new THREE.Matrix4().compose(new THREE.Vector3(...o.pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot.map((r) => r * rad))), new THREE.Vector3(...o.scale));
}
export function boundsOf(mesh, matrix) {
  const box = new THREE.Box3(), v = new THREE.Vector3(), p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) { v.set(p[i], p[i + 1], p[i + 2]); if (matrix) v.applyMatrix4(matrix); box.expandByPoint(v); }
  return box;
}
// Print pose (row-major rotation + offset) followed by a move, as a Matrix4.
export function poseMatrix({ rotation: R, offset: o }, x = 0, y = 0, z = 0) {
  return new THREE.Matrix4().set(R[0], R[1], R[2], o[0] + x, R[3], R[4], R[5], o[1] + y, R[6], R[7], R[8], o[2] + z, 0, 0, 0, 1);
}

// Flat faces stay crisp, curved ones shade smoothly; also returns the sharp edges as lines.
const cache = new WeakMap();
function drawable(mesh) {
  if (cache.has(mesh)) return cache.get(mesh);
  const { positions: p, tris } = mesh, nt = tris.length / 3, nv = p.length / 3;
  const fn = new Float32Array(nt * 3), area = new Float32Array(nt), thin = new Uint8Array(nt), start = new Uint32Array(nv + 1);
  for (let i = 0; i < nt; i++) {
    const a = tris[i * 3] * 3, b = tris[i * 3 + 1] * 3, c = tris[i * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    // Triangles thinner than 0.02 mm are rounding noise with random directions; never outline them.
    thin[i] = l < 0.02 * Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz)) ? 1 : 0;
    area[i] = l; if (l) { fn[i * 3] = x / l; fn[i * 3 + 1] = y / l; fn[i * 3 + 2] = z / l; }
  }
  for (let i = 0; i < nt * 3; i++) start[tris[i] + 1]++;
  for (let i = 0; i < nv; i++) start[i + 1] += start[i];
  const fill = start.slice(), ring = new Uint32Array(nt * 3);
  for (let i = 0; i < nt * 3; i++) ring[fill[tris[i]]++] = (i / 3) | 0;
  const pos = new Float32Array(nt * 9), nor = new Float32Array(nt * 9), lines = [], CREASE = Math.cos(36 * rad);
  for (let i = 0; i < nt; i++) for (let k = 0; k < 3; k++) {
    const v = tris[i * 3 + k], w = tris[i * 3 + (k + 1) % 3], o = (i * 3 + k) * 3;
    let x = 0, y = 0, z = 0;
    for (let r = start[v]; r < start[v + 1]; r++) {
      const f = ring[r], dot = fn[f * 3] * fn[i * 3] + fn[f * 3 + 1] * fn[i * 3 + 1] + fn[f * 3 + 2] * fn[i * 3 + 2];
      if (dot > CREASE) { x += fn[f * 3] * area[f]; y += fn[f * 3 + 1] * area[f]; z += fn[f * 3 + 2] * area[f]; }
      else if (v < w && f > i && !thin[f] && !thin[i] && (tris[f * 3] === w || tris[f * 3 + 1] === w || tris[f * 3 + 2] === w))
        lines.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], p[w * 3], p[w * 3 + 1], p[w * 3 + 2]);
      else if (v > w && f > i && !thin[f] && !thin[i] && (tris[f * 3] === w || tris[f * 3 + 1] === w || tris[f * 3 + 2] === w))
        lines.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], p[w * 3], p[w * 3 + 1], p[w * 3 + 2]);
    }
    const l = Math.hypot(x, y, z) || 1;
    for (let c = 0; c < 3; c++) pos[o + c] = p[v * 3 + c];
    nor[o] = x / l; nor[o + 1] = y / l; nor[o + 2] = z / l;
  }
  const outline = tidyLines(lines);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.BufferAttribute(outline, 3));
  const out = { geometry, edges };
  cache.set(mesh, out);
  return out;
}

// Sculpted surfaces have ragged little creases. Keep an edge only if it is long or runs on smoothly
// into its neighbours, so real edges are outlined and texture noise is not.
function tidyLines(l) {
  const n = l.length / 6, at = new Map(), dir = new Float32Array(n * 3), len = new Float32Array(n), key = (i) => `${l[i]},${l[i + 1]},${l[i + 2]}`;
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < l.length; i++) { const k = i % 3; if (l[i] < lo[k]) lo[k] = l[i]; if (l[i] > hi[k]) hi[k] = l[i]; }
  const long = 0.03 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const ends = Array.from({ length: n }, (_, i) => {
    const o = i * 6, d = [l[o + 3] - l[o], l[o + 4] - l[o + 1], l[o + 5] - l[o + 2]]; len[i] = Math.hypot(...d) || 1;
    for (let k = 0; k < 3; k++) dir[i * 3 + k] = d[k] / len[i];
    return [key(o), key(o + 3)].map((k) => { if (!at.has(k)) at.set(k, []); at.get(k).push(i); return k; });
  });
  const runsOn = (i, k, among) => at.get(k).some((j) => j !== i && (!among || among[j]) && Math.abs(dir[i * 3] * dir[j * 3] + dir[i * 3 + 1] * dir[j * 3 + 1] + dir[i * 3 + 2] * dir[j * 3 + 2]) > 0.93);
  const core = new Uint8Array(n), out = [];
  for (let i = 0; i < n; i++) core[i] = len[i] > long || (runsOn(i, ends[i][0]) && runsOn(i, ends[i][1])) ? 1 : 0;
  for (let i = 0; i < n; i++) if (core[i] ? len[i] > long || runsOn(i, ends[i][0], core) || runsOn(i, ends[i][1], core) : runsOn(i, ends[i][0], core) || runsOn(i, ends[i][1], core)) for (let k = 0; k < 6; k++) out.push(l[i * 6 + k]);
  return Float32Array.from(out);
}

function matTexture(w, h, { label, centred }) {
  const scale = Math.min(4, 4096 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext('2d'); g.scale(scale, scale);
  g.fillStyle = '#1d5b4f'; g.fillRect(0, 0, w, h);
  const ox = centred ? w / 2 : 0, oy = centred ? h / 2 : 0;
  for (const [step, style, lw] of [[10, '#2f7365', 0.5], [50, '#5c9a8b', 0.7]]) {
    g.strokeStyle = style; g.lineWidth = lw; g.beginPath();
    for (let x = ox % step; x <= w; x += step) { g.moveTo(x, 0); g.lineTo(x, h); }
    for (let y = oy % step; y <= h; y += step) { g.moveTo(0, y); g.lineTo(w, y); }
    g.stroke();
  }
  const font = Math.max(5, Math.min(w, h) / 60);
  g.fillStyle = '#cfe3dc'; g.font = `600 ${font}px "Barlow Semi Condensed", sans-serif`; g.textBaseline = 'middle';
  if (label) { g.font = `700 ${font * 2}px "Barlow Semi Condensed", sans-serif`; g.fillText(label, 6, h - font * 1.8); }
  else {
    g.textAlign = 'center';
    for (let x = -Math.floor(ox / 50) * 50; x < w - ox; x += 50) if (ox + x > 12) g.fillText(x, ox + x, h - font * 0.8);
    g.textAlign = 'left';
    for (let y = -Math.floor(oy / 50) * 50; y < h - oy; y += 50) if (oy - y > 12 && oy - y < h - 14) g.fillText(y, 2, oy - y);
  }
  g.strokeStyle = '#cfe3dc'; g.lineWidth = 1.4; g.strokeRect(0.7, 0.7, w - 1.4, h - 1.4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export class Viewport {
  constructor(canvas, { onPick, onTransform }) {
    this.canvas = canvas; this.items = new Map(); this.pieces = []; this.mode = 'model';
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    const s = this.scene = new THREE.Scene(); s.background = new THREE.Color('#dfe6e2');
    const cam = this.camera = new THREE.PerspectiveCamera(38, 1, 1, 20000); cam.up.set(0, 0, 1); cam.position.set(420, -520, 380);
    s.add(new THREE.HemisphereLight('#ffffff', '#8fa59d', 1.9));
    const sun = this.sun = new THREE.DirectionalLight('#fff6e6', 2.3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
    s.add(sun, sun.target);
    const fillLight = new THREE.DirectionalLight('#dfeaff', 0.7); fillLight.position.set(-3, 2, 1); s.add(fillLight);
    this.floor = new THREE.Group(); this.objects = new THREE.Group(); this.result = new THREE.Group(); this.planes = new THREE.Group(); this.brickwork = new THREE.Group(); this.jig = new THREE.Group(); this.jigPieces = [];
    s.add(this.floor, this.objects, this.result, this.planes, this.brickwork, this.jig);

    const orbit = this.orbit = new OrbitControls(cam, canvas); orbit.maxPolarAngle = Math.PI * 0.94; orbit.addEventListener('change', () => this.draw());
    const giz = this.gizmo = new TransformControls(cam, canvas); s.add(giz.getHelper());
    giz.addEventListener('change', () => this.draw());
    giz.addEventListener('dragging-changed', (e) => {
      orbit.enabled = !e.value;
      if (e.value) this.gizmoUsed = true;
      else if (giz.object) {
        const m = giz.object, e3 = m.rotation, round = (v) => Math.round(v * 1000) / 1000;
        onTransform(m.userData.id, {
          pos: m.position.toArray().map(round), rot: [e3.x, e3.y, e3.z].map((v) => round(v / rad)),
          scale: m.scale.toArray().map((v) => Math.max(0.01, Math.abs(v))),
        });
      }
    });

    let down = null;
    canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; this.gizmoUsed = false; }, true);
    canvas.addEventListener('pointerup', (e) => {
      if (!down || e.button !== 0 || this.gizmoUsed || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      onPick(this.pick(e), e.shiftKey || e.ctrlKey || e.metaKey, e);
    });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize(); this.setFloor(500, 400);
  }

  draw() { if (!this.pending) { this.pending = true; requestAnimationFrame(() => this.renderNow()); } }
  renderNow() { this.pending = false; this.renderer.render(this.scene, this.flat ? this.flat.camera : this.camera); }
  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); if (this.flat) this.aimFlat(); this.draw();
  }

  /* ----- flat drawing view: no perspective, so what is drawn is exactly what is cut ----- */
  direction() { return this.camera.position.clone().sub(this.orbit.target).normalize().toArray(); }
  // frame: { right, up, out }; box: extent of the shown objects along those three directions.
  showFlat(ids, frame, box, refit) {
    this.gizmo.detach(); this.orbit.enabled = false; this.floor.visible = false;
    for (const [id, m] of this.items) m.visible = ids.includes(id);
    if (!this.flat) this.flat = { camera: new THREE.OrthographicCamera(), x: 0, y: 0, half: 100 };
    const f = this.flat, w = box.max[0] - box.min[0], h = box.max[1] - box.min[1]; Object.assign(f, { frame, box });
    if (refit) { f.x = (box.min[0] + box.max[0]) / 2; f.y = (box.min[1] + box.max[1]) / 2; f.half = Math.max(5, h / 2, w / 2 / this.camera.aspect) * 1.2; }
    // A cutting mat stands behind the model, squared up to the viewer.
    const size = Math.min(4000, Math.ceil(Math.max(w, h, 100) * 2.6 / 100) * 100), basis = new THREE.Matrix4().makeBasis(...[frame.right, frame.up, frame.out].map((v) => new THREE.Vector3(...v)));
    if (this.backing?.userData.size !== size) {
      this.dropBacking();
      this.backing = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: matTexture(size, size, { centred: true }) })); this.backing.userData.size = size; this.scene.add(this.backing);
    }
    const mid = new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, box.min[2] - 5).applyMatrix4(basis);
    this.backing.quaternion.setFromRotationMatrix(basis); this.backing.position.copy(mid);
    const c = this.contentBox(); this.light(c);
    // Light the side being looked at.
    const r = this.sun.position.distanceTo(this.sun.target.position), v = (a) => new THREE.Vector3(...a);
    this.sun.position.copy(this.sun.target.position).addScaledVector(v(frame.out), r * 0.8).addScaledVector(v(frame.up), r * 0.45).addScaledVector(v(frame.right), -r * 0.4);
    this.aimFlat(); this.draw();
  }
  aimFlat() {
    const f = this.flat, cam = f.camera, aspect = this.camera.aspect, { right, up, out } = f.frame, deep = f.box.max[2] - f.box.min[2] + 200;
    cam.left = -f.half * aspect; cam.right = f.half * aspect; cam.top = f.half; cam.bottom = -f.half; cam.near = 1; cam.far = deep * 2 + 200;
    cam.position.set(...[0, 1, 2].map((i) => right[i] * f.x + up[i] * f.y + out[i] * (f.box.max[2] + 100)));
    cam.up.set(...up); cam.lookAt(...[0, 1, 2].map((i) => cam.position.getComponent(i) - out[i])); cam.updateProjectionMatrix();
  }
  moveFlat(dx, dy) { this.flat.x += dx; this.flat.y += dy; this.aimFlat(); this.draw(); }
  zoomFlat(k, at) {
    const f = this.flat, half = Math.min(5000, Math.max(1, f.half * k)), s = half / f.half;
    if (at) { f.x = at[0] + (f.x - at[0]) * s; f.y = at[1] + (f.y - at[1]) * s; }
    f.half = half; this.aimFlat(); this.draw();
  }
  dropBacking() { if (this.backing) { this.scene.remove(this.backing); this.backing.geometry.dispose(); this.backing.material.map.dispose(); this.backing.material.dispose(); this.backing = null; } }
  leaveFlat() { this.flat = null; this.dropBacking(); this.floor.visible = true; this.orbit.enabled = true; this.draw(); }

  pick(e) {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    const group = this.mode === 'model' ? this.objects : this.mode.startsWith('puzzle') ? this.jig : this.result;
    const hit = ray.intersectObjects(group.children, true).find((h) => h.object.isMesh && h.object.visible && h.object.parent.visible);
    if (!hit) return null;
    return hit.object.userData.id ?? null;
  }

  /* ----- finding a spot on a model, for text and pictures ----- */
  rayAt(e) {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera);
    return [ray.ray.origin.toArray(), ray.ray.direction.toArray()];
  }
  // First surface met from `from` heading `dir`: { id, point, normal }, or null. Only looks at object `id` if given.
  cast(from, dir, id = null) {
    const d = new THREE.Vector3(...dir).normalize(), ray = new THREE.Raycaster(new THREE.Vector3(...from), d), list = [];
    for (const [k, m] of this.items) if (m.visible && (id === null || k === id)) { m.updateMatrixWorld(true); list.push(m); }
    const hit = ray.intersectObjects(list, false)[0]; if (!hit) return null;
    const n = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize(); if (n.dot(d) > 0) n.negate();
    return { id: hit.object.userData.id, point: hit.point.toArray(), normal: n.toArray() };
  }
  // Looks at the model from direction `out`, a little to one side so depth still shows.
  lookAlong(out) { this.view(null, Math.abs(out[2]) > 0.5 ? [out[0], out[1] - 0.35, out[2]] : [out[0] + out[1] * 0.3, out[1] - out[0] * 0.3, 0.3]); }
  cameraUp() { return new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion).toArray(); }
  // See-through pictures of where shapes will go. spots: [{ point, right, up, out }]; picture is a canvas, w × h mm.
  showGhosts(spots, picture, w, h) {
    if (!this.ghosts) { this.ghosts = new THREE.Group(); this.scene.add(this.ghosts); }
    for (const g of this.ghosts.children) { g.material.dispose(); g.geometry.dispose(); } this.ghosts.clear();
    if (picture !== this.ghostPicture) { this.ghostMap?.dispose(); this.ghostPicture = picture; this.ghostMap = picture ? new THREE.CanvasTexture(picture) : null; if (this.ghostMap) this.ghostMap.colorSpace = THREE.SRGBColorSpace; }
    for (const s of spots) {
      const v = (a) => new THREE.Vector3(...a), m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.ghostMap, transparent: true, opacity: 0.85, depthTest: false }));
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v(s.right), v(s.up), v(s.out))); m.position.copy(v(s.point)).addScaledVector(v(s.out), 0.3); m.renderOrder = 5; this.ghosts.add(m);
    }
    this.draw();
  }

  makeMesh(mesh, color, matrix) {
    const { geometry, edges } = drawable(mesh);
    const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0, side: THREE.DoubleSide }));
    m.castShadow = m.receiveShadow = true;
    m.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: '#10211c', transparent: true, opacity: 0.5 })));
    if (matrix) { m.matrixAutoUpdate = false; m.matrix.copy(matrix); }
    return m;
  }

  setFloor(w, h, plates) {
    const key = `${w}|${h}|${plates ?? ''}`; if (key === this.floorKey) return; this.floorKey = key;
    for (const c of this.floor.children) { c.material.map?.dispose(); c.material.dispose(); c.geometry.dispose(); }
    this.floor.clear();
    const add = (x, y, opts) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: matTexture(w, h, opts), roughness: 0.95 }));
      p.position.set(x, y, -0.15); p.receiveShadow = true; this.floor.add(p);
    };
    if (plates) plates.forEach(([x, y], i) => add(x + w / 2, y + h / 2, { label: `Plate ${i + 1}` }));
    else add(0, 0, { centred: true });
    this.draw();
  }

  light(box) {
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(120, box.getSize(new THREE.Vector3()).length() * 0.75);
    this.sun.target.position.copy(c); this.sun.position.set(c.x + r * 0.7, c.y - r * 0.9, c.z + r * 1.7);
    const s = this.sun.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = 1; s.far = r * 5; s.updateProjectionMatrix();
  }

  contentBox() {
    const box = new THREE.Box3(), group = this.mode === 'model' ? this.objects : this.result;
    if (this.mode === 'brickplates') { box.expandByObject(this.floor); box.max.z = 12; return box; }
    if (this.mode === 'puzzle') return box.copy(this.jigBox);
    if (this.mode === 'puzzleplates') { box.expandByObject(this.floor); box.max.z = 30; return box; }
    if (this.mode === 'bricks' && this.set) { const [x, y, z] = this.set.size; return box.set(new THREE.Vector3(-x / 2, -y / 2, 0), new THREE.Vector3(x / 2, y / 2, z + 2)); }
    for (const m of group.children) if (m.visible) { m.updateMatrixWorld(true); m.geometry.boundingBox ?? m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld)); }
    if (this.mode === 'plates') box.expandByObject(this.floor);
    if (box.isEmpty()) box.set(new THREE.Vector3(-100, -100, 0), new THREE.Vector3(100, 100, 60));
    return box;
  }

  view(name = 'fit', along = null) {
    const box = this.contentBox(), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const dir = { iso: [0.62, -0.68, 0.5], top: [0, -0.001, 1], front: [0, -1, 0.02], side: [1, 0, 0.02] }[name] ?? along;
    const d = dir ? new THREE.Vector3(...dir) : this.camera.position.clone().sub(this.orbit.target); d.normalize();
    // Smallest distance that keeps every corner of the box inside the frame.
    const up = new THREE.Vector3(0, 0, 1), right = new THREE.Vector3().crossVectors(up, d).normalize(), top = new THREE.Vector3().crossVectors(d, right);
    const tv = Math.tan(this.camera.fov * rad / 2) * 0.86, th = tv * this.camera.aspect; let dist = 60;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? size.x : -size.x, i & 2 ? size.y : -size.y, i & 4 ? size.z : -size.z).multiplyScalar(0.5);
      dist = Math.max(dist, v.dot(d) + Math.abs(v.dot(right)) / th, v.dot(d) + Math.abs(v.dot(top)) / tv);
    }
    this.camera.position.copy(c).addScaledVector(d, dist); this.camera.near = dist / 200; this.camera.far = dist * 20; this.camera.updateProjectionMatrix();
    this.orbit.target.copy(c); this.orbit.update(); this.light(box); this.draw();
  }

  /* ----- modelling ----- */
  showModel(objects, selected, gizmoMode, snap) {
    this.mode = 'model'; this.result.visible = this.brickwork.visible = this.jig.visible = false; this.objects.visible = true; this.planes.visible = false;
    const seen = new Set();
    for (const o of objects) {
      seen.add(o.id);
      let m = this.items.get(o.id);
      if (!m || m.userData.source !== o.mesh) {
        if (m) this.objects.remove(m);
        m = this.makeMesh(o.mesh, o.color); m.userData = { id: o.id, source: o.mesh }; this.items.set(o.id, m); this.objects.add(m);
      }
      m.position.set(...o.pos); m.rotation.set(...o.rot.map((r) => r * rad)); m.scale.set(...o.scale); m.visible = o.visible;
      const on = selected.includes(o.id);
      m.material.color.set(o.color); m.material.emissive.set(on ? '#5a3c00' : '#000000');
      m.children[0].material.color.set(on ? '#ffd24a' : '#10211c'); m.children[0].material.opacity = on ? 0.95 : 0.5;
    }
    for (const [id, m] of this.items) if (!seen.has(id)) { this.objects.remove(m); this.items.delete(id); }
    const only = selected.length === 1 ? this.items.get(selected[0]) : null;
    if (only?.visible) this.gizmo.attach(only); else this.gizmo.detach();
    this.gizmo.setMode(gizmoMode); this.gizmo.setSpace(gizmoMode === 'scale' ? 'local' : 'world');
    this.gizmo.setTranslationSnap(snap ? 1 : null); this.gizmo.setRotationSnap(snap ? 15 * rad : null); this.gizmo.setScaleSnap(snap ? 0.05 : null);
    const box = this.contentBox(), reach = (a, b) => Math.max(Math.abs(a), Math.abs(b));
    const up = (v, min) => Math.min(3000, Math.max(min, Math.ceil((v * 2 + 60) / 100) * 100));
    this.setFloor(up(reach(box.min.x, box.max.x), 400), up(reach(box.min.y, box.max.y), 400));
    this.light(box); this.draw();
  }

  /* ----- brick sets ----- */
  setBricks(set) {
    for (const m of this.brickwork.children) { m.geometry.dispose(); m.material.dispose(); m.dispose(); }
    this.brickwork.clear(); this.set = set; if (!set) return;
    const kinds = new Map(); for (const b of set.bricks) { const k = `${b.w}x${b.d}`; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(b); }
    const at = new THREE.Matrix4(), tint = new THREE.Color();
    for (const [k, list] of kinds) {
      const [w, d] = k.split('x').map(Number), parts = [new THREE.BoxGeometry(w * 8 - 0.35, d * 8 - 0.35, 9.45).translate(0, 0, 4.72)];
      for (let x = 0; x < w; x++) for (let y = 0; y < d; y++) parts.push(new THREE.CylinderGeometry(2.4, 2.4, 1.8, 18).rotateX(Math.PI / 2).translate((x - (w - 1) / 2) * 8, (y - (d - 1) / 2) * 8, 10.3));
      const m = new THREE.InstancedMesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ roughness: 0.38 }), list.length); parts.forEach((g) => g.dispose());
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.userData.list = list;     // already in layer order
      list.forEach((b, i) => { m.setMatrixAt(i, this.homeOf(set, b, at)); m.setColorAt(i, tint.set(set.colors[b.color])); });
      this.brickwork.add(m);
    }
  }
  homeOf(set, b, at) { return at.makeTranslation((b.x + b.w / 2 - set.nx / 2) * 8, (b.y + b.d / 2 - set.ny / 2) * 8, b.z * 9.6); }
  // Every brick laid out on printer beds. plates come from layoutPlates; bed is [x, y, z] in mm.
  showBrickPlates(set, plates, bed) {
    this.gizmo.detach(); this.mode = 'brickplates'; this.jig.visible = this.objects.visible = this.result.visible = this.planes.visible = false; this.brickwork.visible = true; this.laidFlat = true;
    const cols = Math.ceil(Math.sqrt(plates.length)), rows = Math.ceil(plates.length / cols), gap = 25, tint = new THREE.Color(), at = new THREE.Matrix4(), turn = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
    const spots = plates.map((_, i) => [(i % cols - cols / 2) * (bed[0] + gap), (rows / 2 - 1 - Math.floor(i / cols)) * (bed[1] + gap)]), where = new Map();
    plates.forEach((p, i) => p.items.forEach((it) => where.set(it.n, [spots[i][0] + it.x, spots[i][1] + it.y])));
    for (const m of this.brickwork.children) {
      m.count = m.userData.list.length;
      m.userData.list.forEach((b, i) => { const [x, y] = where.get(b.n); at.makeTranslation(x, y, 0); if (b.d > b.w) at.multiply(turn); m.setMatrixAt(i, at); m.setColorAt(i, tint.set(set.colors[b.color])); });
      m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
    }
    this.setFloor(bed[0], bed[1], spots); for (const f of this.floor.children) { f.material.transparent = false; f.material.opacity = 1; f.material.depthWrite = true; }
    this.light(this.contentBox()); this.draw();
  }
  // Shows the set built up to `layer`; earlier layers fade a little so the newest stands out.
  showBricks(set, layer) {
    this.gizmo.detach(); this.mode = 'bricks'; this.jig.visible = this.objects.visible = this.result.visible = this.planes.visible = false; this.brickwork.visible = true;
    const tint = new THREE.Color(), pale = new THREE.Color('#dfe6e2'), last = layer >= set.nz;
    if (this.laidFlat) { const at = new THREE.Matrix4(); this.laidFlat = false; for (const m of this.brickwork.children) { m.userData.list.forEach((b, i) => m.setMatrixAt(i, this.homeOf(set, b, at))); m.instanceMatrix.needsUpdate = true; } }
    for (const m of this.brickwork.children) {
      const { list } = m.userData; let n = 0; while (n < list.length && list[n].z < layer) n++; m.count = n;
      for (let i = 0; i < n; i++) { const b = list[i]; tint.set(set.colors[b.color]).multiplyScalar(1 + ((b.n * 37) % 11 - 5) * 0.008); if (!last && b.z < layer - 1) tint.lerp(pale, 0.45); m.setColorAt(i, tint); }
      m.instanceColor.needsUpdate = true;
    }
    const up = (v) => Math.max(200, Math.ceil((v + 80) / 100) * 100); this.setFloor(up(set.size[0]), up(set.size[1])); for (const f of this.floor.children) { f.material.transparent = false; f.material.opacity = 1; f.material.depthWrite = true; }
    this.light(this.contentBox()); this.draw();
  }
  // A picture of the current scene from a standard angle, as a JPEG data URL.
  snapshot(w, h) {
    const cam = this.camera, keep = [cam.position.clone(), this.orbit.target.clone(), cam.aspect, cam.near, cam.far], ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false); cam.aspect = w / h; this.view('iso'); this.renderer.render(this.scene, cam); const url = this.canvas.toDataURL('image/jpeg', 0.82);
    [cam.aspect, cam.near, cam.far] = keep.slice(2); cam.position.copy(keep[0]); this.orbit.target.copy(keep[1]); this.renderer.setPixelRatio(ratio); this.resize(); this.orbit.update(); return url;
  }

  /* ----- puzzles ----- */
  setPuzzle(puzzle, colors) {
    for (const { m } of this.jigPieces) { m.material.dispose(); m.children[0].material.dispose(); }
    this.jig.clear(); this.jigPieces = []; this.puzzle = puzzle; if (!puzzle) return;
    for (const p of puzzle.pieces) {
      const m = this.makeMesh(p.mesh, colors[p.id]); m.matrixAutoUpdate = false; m.userData = { id: p.id, color: colors[p.id] };
      this.jigPieces.push({ piece: p, m, c: new THREE.Vector3(...[0, 1, 2].map((i) => (p.bounds.min[i] + p.bounds.max[i]) / 2)) }); this.jig.add(m);
    }
  }
  // apart: 0..1 pulls the pieces away from each other. step: how many pieces are in; the last of them is still `lift` mm
  // from its place. plates: { at, spots } lays the pieces out on printer beds of size `bed` instead.
  showPuzzle({ apart = 0, step = Infinity, lift = 0, picked = null, plates = null, bed = null }) {
    const z = this.puzzle, [w, d, h] = z.size, steps = step < z.pieces.length || lift > 0, newest = z.order[Math.min(step, z.order.length) - 1], below = z.below.includes(newest), pale = new THREE.Color('#dfe6e2');
    this.gizmo.detach(); this.mode = plates ? 'puzzleplates' : 'puzzle'; this.objects.visible = this.result.visible = this.planes.visible = this.brickwork.visible = false; this.jig.visible = true;
    const room = new THREE.Vector3(w * (0.5 + apart * 0.45), d * (0.5 + apart * 0.45), 0); this.jigBox = new THREE.Box3(new THREE.Vector3(-room.x, -room.y, 0), new THREE.Vector3(room.x, room.y, h * (1 + apart * 0.9) + (steps ? h * 0.2 : 0)));
    for (const { piece, m, c } of this.jigPieces) {
      const at = z.order.indexOf(piece.id) + 1, fresh = steps && at === step, on = picked === piece.id; m.visible = !!plates || at <= step;
      if (plates) { const a = plates.at.get(piece.id), o = plates.spots[a.plate]; m.matrix.copy(poseMatrix(piece.pose, o[0] + a.x, o[1] + a.y)); }
      // A piece that goes on from below is shown on the mat side, so everything else is held up instead.
      else m.matrix.makeTranslation(c.x * apart * 0.9, c.y * apart * 0.9, piece.layer / Math.max(1, z.layers) * h * apart * 0.9 + (steps && lift > 0 ? (below ? (fresh ? 0 : lift) : fresh ? lift : 0) : 0));
      m.material.color.set(m.userData.color); if (steps && !fresh && !plates) m.material.color.lerp(pale, 0.55);
      m.material.emissive.set(on ? '#5a3c00' : '#000'); m.children[0].material.color.set(on ? '#fff3c4' : '#10211c'); m.children[0].material.opacity = on ? 1 : 0.5; m.matrixWorldNeedsUpdate = true;
    }
    const up = (v) => Math.max(200, Math.ceil((v + 80) / 100) * 100); if (plates) this.setFloor(bed[0], bed[1], plates.spots); else this.setFloor(up(w * (1 + apart)), up(d * (1 + apart)));
    for (const f of this.floor.children) { f.material.transparent = false; f.material.opacity = 1; f.material.depthWrite = true; }
    this.light(this.contentBox()); this.draw();
  }
  // Plate number i seen straight from above, with every piece's number on it. The plates must be on show.
  platePicture(i, plates, bed, width) {
    const [x, y] = plates.spots[i], k = width / bed[0], height = Math.round(bed[1] * k), cam = new THREE.OrthographicCamera(-bed[0] / 2, bed[0] / 2, bed[1] / 2, -bed[1] / 2, 1, 3000), ratio = this.renderer.getPixelRatio(), out = document.createElement('canvas'), g = out.getContext('2d');
    cam.position.set(x + bed[0] / 2, y + bed[1] / 2, 1500); cam.lookAt(x + bed[0] / 2, y + bed[1] / 2, 0); out.width = width; out.height = height;
    this.renderer.setPixelRatio(1); this.renderer.setSize(width, height, false); this.renderer.render(this.scene, cam); g.drawImage(this.canvas, 0, 0); this.renderer.setPixelRatio(ratio); this.resize();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 17px "Segoe UI", sans-serif';
    for (const { piece } of this.jigPieces) { const a = plates.at.get(piece.id); if (a.plate !== i) continue; const px = (a.x + piece.pose.size[0] / 2) * k, py = height - (a.y + piece.pose.size[1] / 2) * k; g.fillStyle = '#fff'; g.beginPath(); g.arc(px, py, 13, 0, 7); g.fill(); g.strokeStyle = '#16211e'; g.stroke(); g.fillStyle = '#16211e'; g.fillText(piece.id, px, py + 1); }
    return out.toDataURL('image/jpeg', 0.85);
  }

  /* ----- split results ----- */
  setResult(result, colors) {
    this.result.clear(); this.pieces = [];
    this.data = result; if (!result) return;
    const whole = new THREE.Box3();
    for (const p of result.pieces) {
      const m = this.makeMesh(p.mesh, colors[p.id - 1]); m.matrixAutoUpdate = false; m.userData = { id: p.id };
      const c = new THREE.Vector3(...[0, 1, 2].map((i) => (p.bounds.min[i] + p.bounds.max[i]) / 2));
      whole.union(new THREE.Box3(new THREE.Vector3(...p.bounds.min), new THREE.Vector3(...p.bounds.max)));
      this.pieces.push({ piece: p, m, c }); this.result.add(m);
    }
    this.pinMeshes = result.pins.flatMap((g) => g.items.map((it) => { const m = this.makeMesh(it.mesh, '#d8d2c4'); m.matrixAutoUpdate = false; this.result.add(m); return { m, it }; }));
    this.screwMeshes = result.screws.map((it) => { const m = this.makeMesh(it.mesh, '#8b949b'); m.matrixAutoUpdate = false; this.result.add(m); return { m, it, c: boundsOf(it.mesh).getCenter(new THREE.Vector3()) }; });
    this.middle = whole.getCenter(new THREE.Vector3()); this.whole = whole;
  }

  // layout: { mode: 'explode'|'plates', explode: 0..1, step, picked, plates }
  showSplit({ mode, explode, step, picked, plates, bed, planes, source }) {
    this.gizmo.detach(); this.brickwork.visible = this.jig.visible = false;
    const hasResult = !!this.data;
    this.mode = hasResult ? (mode === 'plates' ? 'plates' : 'split') : 'model';
    this.objects.visible = !hasResult; this.result.visible = hasResult;
    if (!hasResult) for (const [id, m] of this.items) { m.visible = source.includes(id); m.material.emissive.set('#000'); m.children[0].material.color.set('#10211c'); m.children[0].material.opacity = 0.5; }
    if (hasResult) {
      for (const { piece, m, c } of this.pieces) {
        if (mode === 'plates') { const a = plates.at.get(`p${piece.id}`), o = plates.spots[a.plate]; m.matrix.copy(poseMatrix(piece.pose, o[0] + a.x, o[1] + a.y)); m.visible = true; }
        else if (step) {
          const inA = step.a.includes(piece.id), axis = 'XYZ'.indexOf(step.slide), v = [0, 0, 0];
          // Pegs come apart along the peg, so side A (low side) has to back away downwards.
          if (inA) v[axis] = (step.type === 'dovetail' ? 1 : -1) * explode * 130;
          m.matrix.makeTranslation(...v); m.visible = inA || step.b.includes(piece.id);
        } else { const d = c.clone().sub(this.middle).multiplyScalar(explode * 0.9); m.matrix.makeTranslation(d.x, d.y, d.z); m.visible = true; }
        const on = picked === piece.id;
        m.material.emissive.set(on ? '#5a3c00' : '#000'); m.children[0].material.color.set(on ? '#fff3c4' : '#10211c'); m.children[0].material.opacity = on ? 1 : 0.5;
        m.matrixWorldNeedsUpdate = true;
      }
      this.pinMeshes.forEach(({ m, it }, i) => {
        if (mode === 'plates') { const a = plates.at.get(`n${i}`), o = plates.spots[a.plate]; m.matrix.copy(poseMatrix(it.pose, o[0] + a.x, o[1] + a.y)); m.visible = true; }
        else {
          const b = boundsOf(it.mesh).getCenter(new THREE.Vector3()), d = b.sub(this.middle).multiplyScalar(explode * 0.9);
          m.matrix.makeTranslation(d.x, d.y, d.z); m.visible = !step;
        }
        m.matrixWorldNeedsUpdate = true;
      });
    }
    // Screws back out the way they came. In a step, only that step's screws are shown.
    if (hasResult) for (const { m, it, c } of this.screwMeshes) {
      const d = step ? new THREE.Vector3() : c.clone().sub(this.middle).multiplyScalar(explode * 0.9); d.addScaledVector(new THREE.Vector3(...it.dir), -explode * (step ? 60 : 40));
      m.matrix.makeTranslation(d.x, d.y, d.z); m.visible = mode !== 'plates' && (!step || step.id === it.seam); m.matrixWorldNeedsUpdate = true;
    }
    if (this.mode === 'plates') this.setFloor(bed[0], bed[1], plates.spots);
    else {
      const b = hasResult ? this.whole : this.contentBox(), up = (v) => Math.min(3000, Math.max(400, Math.ceil((v * 2 + 60) / 100) * 100));
      this.setFloor(up(Math.max(Math.abs(b.min.x), Math.abs(b.max.x))), up(Math.max(Math.abs(b.min.y), Math.abs(b.max.y))));
    }
    // An exploded or stepped view can dip below the mat, so let the mat go see-through there.
    const low = hasResult && mode !== 'plates' && explode > 0.02;
    for (const f of this.floor.children) { f.material.transparent = low; f.material.opacity = low ? 0.35 : 1; f.material.depthWrite = !low; }
    this.showPlanes(planes);
    this.light(this.contentBox()); this.draw();
  }

  showPlanes(planes) {
    for (const c of this.planes.children) { c.geometry.dispose(); c.material.dispose(); }
    this.planes.clear(); this.planes.visible = !this.data && planes.length > 0; if (!this.planes.visible) return;
    const box = this.contentBox().expandByScalar(12), s = box.getSize(new THREE.Vector3()).toArray(), c = box.getCenter(new THREE.Vector3()).toArray();
    for (const { axis, position } of planes) {
      const size = [...s], at = [...c]; size[axis] = 0.6; at[axis] = position;
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color: '#f3c544', transparent: true, opacity: 0.38, depthWrite: false }));
      m.position.set(...at); this.planes.add(m);
    }
  }
}
