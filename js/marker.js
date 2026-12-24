// "Text and pictures": makes an outline from lettering or an image, then places it on a model or turns it into a sign.
import { inkOf, bestLevel, traceInk, toSize } from './core/trace.js';

const $ = (id) => document.getElementById(id);
// [label, CSS family, weight, comes from Google Fonts]
const FONTS = {
  plain: ['Plain and bold', 'Barlow Semi Condensed', 700, false], block: ['Tall block', 'Bebas Neue', 400, true], college: ['College team', 'Graduate', 400, true],
  heavy: ['Extra heavy', 'Rubik Mono One', 400, true], stencil: ['Stencil', 'Black Ops One', 400, true], round: ['Soft and round', 'Fredoka', 700, true],
  script: ['Joined-up script', 'Pacifico', 400, true], comic: ['Comic book', 'Bangers', 400, true], pixel: ['Pixels', 'Press Start 2P', 400, true], serif: ['Classic serif', 'Georgia', 700, false],
};
const SHEET = `https://fonts.googleapis.com/css2?${['Bebas Neue', 'Graduate', 'Rubik Mono One', 'Black Ops One', 'Fredoka:wght@700', 'Pacifico', 'Bangers', 'Press Start 2P'].map((f) => `family=${f.replaceAll(' ', '+')}`).join('&')}&display=swap`;
const FACES = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k), unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Axes for a shape lying on a surface that faces `out`: level on walls, square to the mat on tops.
// Of the four ways round, takes the one that looks upright on screen. `turn` is in degrees.
export function layOn(out, screenUp, turn = 0) {
  const ref = Math.abs(out[2]) > 0.7 ? [0, 1, 0] : [0, 0, 1]; let up = unit(add(ref, out, -dot(ref, out))), right = cross(up, out);
  if (screenUp && Math.abs(out[2]) > 0.7) {
    const ways = [up, right, up.map((x) => -x), right.map((x) => -x)]; up = ways.reduce((a, b) => (dot(b, screenUp) > dot(a, screenUp) + 0.01 ? b : a)); right = cross(up, out);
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

export function createMarker({ viewport, el, toast, changed, objects, chosen, boxOf, apply, sign }) {
  const state = { on: false, kind: 'text', text: 'GRAMPA', font: 'plain', cap: 15, picture: null, name: '', ink: 'auto', level: 0.5, width: 50, relief: 'raised', depth: 1, base: 'plate', thick: 3, margin: 5, ring: false, both: false, dx: 0, dy: 0, turn: 0, shape: null, stamp: null, spot: null, hover: null };
  for (const [k, [label]] of Object.entries(FONTS)) $('mark-font').append(el('option', { value: k, textContent: label }));

  /* ----- the outline ----- */
  let job = 0;
  async function lettering() {
    const [, family, weight, web] = FONTS[state.font], text = state.text.replace(/\s+$/, ''); if (!text.trim()) return null;
    const face = (px) => `${weight} ${px}px "${family}", "Barlow", sans-serif`;
    if (web && !document.querySelector('link[data-marks]')) await new Promise((ok) => { const l = el('link', { rel: 'stylesheet', href: SHEET, onload: ok, onerror: ok }); l.dataset.marks = ''; document.head.append(l); });
    if (web) { const got = await document.fonts.load(face(40), text).catch(() => []); if (!got.length && !document.fonts.check(face(40), text)) toast('That lettering could not be downloaded, so a plain one is shown.', true); }
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }), lines = text.split('\n');
    // Large enough for crisp corners, small enough to stay quick.
    let px = 260; g.font = face(px); const wide = Math.max(...lines.map((l) => g.measureText(l).width)), tall = lines.length * px * 1.15; px *= Math.min(1, 5000 / (wide + px * 2), 4000 / (tall + px * 2), Math.sqrt(9e6 / ((wide + px * 2) * (tall + px * 2))));
    g.font = face(px); c.width = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width)) + px * 1.6); c.height = Math.ceil((lines.length * 1.15 + 1.2) * px);
    g.font = face(px); g.textAlign = 'center'; g.fillStyle = '#000'; lines.forEach((l, i) => g.fillText(l, c.width / 2, px * (1.2 + i * 1.15)));
    const cap = g.measureText('H').actualBoundingBoxAscent || px * 0.7;
    return toSize(traceInk(inkOf(g.getImageData(0, 0, c.width, c.height), 'solid'), 0.5, 0.25), { scale: state.cap / cap });
  }
  const drawing = () => (state.picture ? toSize(traceInk(inkOf(state.picture, state.ink), 1 - state.level, 0.3), { width: state.width }) : null);

  async function remake() {
    const n = ++job, shape = state.kind === 'text' ? await lettering() : drawing(); if (n !== job) return;
    state.shape = shape?.loops.length ? shape : null; state.stamp = null;
    const c = $('mark-preview'), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
    if (state.shape) {
      const { width: w, height: h } = state.shape, k = Math.min((c.width - 24) / w, (c.height - 24) / h); trace(g, state.shape.loops, k, c.width / 2, c.height / 2, '#1d5b4f');
      const s = Math.min(2048 / Math.max(w, h), 24), p = state.stamp = document.createElement('canvas'); p.width = Math.max(2, Math.round(w * s)); p.height = Math.max(2, Math.round(h * s)); trace(p.getContext('2d'), state.shape.loops, s, p.width / 2, p.height / 2, '#fff', Math.min(p.width, p.height) * 0.02 + 2);
    }
    $('mark-size').textContent = state.shape ? `${state.shape.width.toFixed(1)} × ${state.shape.height.toFixed(1)} mm` : state.kind === 'text' ? 'Type something above.' : state.picture ? 'Nothing found with these settings. Move the slider.' : '';
    sync();
  }
  function trace(g, loops, k, x, y, color, edge = 0) { g.beginPath(); for (const l of loops) { l.forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](x + a * k, y - b * k)); g.closePath(); } g.fillStyle = color; g.fill('evenodd'); if (edge) { g.lineWidth = edge; g.lineJoin = 'round'; g.strokeStyle = '#16211e'; g.stroke(); } }

  async function openPicture(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const w = img.naturalWidth || 800, h = img.naturalHeight || 800, k = Math.min(/svg/.test(file.type) ? 8 : 1, 900 / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      state.picture = g.getImageData(0, 0, c.width, c.height); state.name = file.name.replace(/\.[^.]+$/, ''); guess(); await remake();
    } catch { toast(`${file.name} could not be opened as a picture.`, true); } finally { URL.revokeObjectURL(url); }
  }
  function guess() { if (!state.picture) return; const ink = inkOf(state.picture, state.ink); state.level = 1 - (ink.kind === 'solid' ? 0.5 : bestLevel(ink)); }

  /* ----- where it goes ----- */
  // The way the surface faces under the whole shape, not just under the pointer, so bumps do not tilt it.
  function facing(hit) {
    const r = Math.max(1, Math.min(state.shape.width, state.shape.height) * 0.4), { right, up } = layOn(hit.normal), sum = [...hit.normal];
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, from = add(add(add(hit.point, right, r * Math.cos(a)), up, r * Math.sin(a)), hit.normal, r * 2 + 1), h = viewport.cast(from, hit.normal.map((x) => -x), hit.id);
      if (h && dot(h.normal, hit.normal) > 0.6 && dot(add(h.point, hit.point, -1), hit.normal) > -r * 1.5) sum.forEach((_, k) => { sum[k] += h.normal[k]; });
    }
    const n = unit(sum), flat = n.findIndex((x) => Math.abs(x) > Math.cos(3 * Math.PI / 180));
    return flat < 0 ? n : [0, 1, 2].map((k) => (k === flat ? Math.sign(n[k]) : 0));
  }
  const spotOf = (hit) => ({ id: hit.id, point: hit.point, out: facing(hit), screenUp: viewport.cameraUp() });
  // Applies the nudge and turn, and finds the matching place on the far side if asked.
  function places(spot) {
    const flat = layOn(spot.out, spot.screenUp), f = layOn(spot.out, spot.screenUp, state.turn), moved = add(add(spot.point, flat.right, state.dx), flat.up, state.dy);
    const hit = state.dx || state.dy ? viewport.cast(add(moved, spot.out, 100), spot.out.map((x) => -x), spot.id) : null, list = [{ point: hit?.point ?? moved, ...f }];
    if (state.both) {
      const over = straight(spot.out), back = over.map((x) => -x), h = viewport.cast(add(list[0].point, back, 1e4), over, spot.id);
      if (h) { const n = Math.abs(dot(h.normal, back)) > 0.5 ? h.normal : back, m = facing({ ...h, normal: n }); list.push({ point: h.point, ...layOn(m, flat.up, state.turn) }); }
    }
    return list;
  }
  function ghost() { const s = state.spot ?? state.hover; viewport.showGhosts(state.on && s && state.stamp ? places(s) : [], state.stamp, state.shape?.width ?? 1, state.shape?.height ?? 1); }

  let waiting = null;
  viewport.canvas.addEventListener('pointermove', (e) => {
    if (!state.on || state.spot || e.buttons || !state.shape || e.pointerType === 'touch') return;
    if (!waiting) requestAnimationFrame(() => { const p = waiting; waiting = null; if (!state.on || state.spot || !state.shape) return; const h = viewport.cast(...viewport.rayAt(p)); state.hover = h && spotOf(h); ghost(); });
    waiting = { clientX: e.clientX, clientY: e.clientY };
  });
  viewport.canvas.addEventListener('pointerleave', () => { if (state.on && state.hover) { state.hover = null; ghost(); } });

  function put(hit) { state.spot = hit && spotOf(hit); state.hover = null; state.dx = state.dy = state.turn = 0; sync(); }
  function onFace(name) {
    const list = objects(), o = list.find((x) => x.id === (state.spot?.id ?? chosen())) ?? list[0]; if (!o) return toast('There is nothing on the mat to put it on.');
    if (!state.shape) return toast('Type some words or open a picture first.');
    const b = boxOf(o), mid = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2], out = FACES[name];
    const hit = viewport.cast(add(mid, out, 1e4), out.map((x) => -x), o.id); if (!hit) return toast('There is no surface in the middle of that side. Click the model instead.');
    // Look at that side, so the result is in view.
    viewport.lookAlong(out); put(hit); if (state.spot) { state.spot.screenUp = Math.abs(out[2]) ? [0, 1, 0] : [0, 0, 1]; ghost(); }
  }

  function sync() {
    const text = state.kind === 'text';
    document.querySelectorAll('[data-mark]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mark === state.kind)); document.querySelectorAll('[data-relief]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.relief === state.relief));
    $('mark-text-row').hidden = !text; $('mark-picture-row').hidden = text;
    for (const [id, k] of [['text', 'text'], ['font', 'font'], ['cap', 'cap'], ['ink', 'ink'], ['level', 'level'], ['width', 'width'], ['depth', 'depth'], ['dx', 'dx'], ['dy', 'dy'], ['turn', 'turn'], ['base', 'base'], ['thick', 'thick'], ['margin', 'margin']]) if (document.activeElement !== $(`mark-${id}`)) $(`mark-${id}`).value = state[k];
    $('mark-ring').checked = state.ring; $('mark-both').checked = state.both; $('mark-level').disabled = $('mark-ink').disabled = !state.picture;
    $('mark-depth-label').textContent = state.relief === 'raised' ? 'How far it stands out (mm)' : 'How deep it goes (mm)';
    $('mark-hint').textContent = state.spot ? 'Fine-tune it here, or click somewhere else to move it.' : 'Click the model where it should go, or pick a side.';
    $('mark-nudge').hidden = !state.spot; $('mark-apply').disabled = !state.spot || !state.shape; $('mark-sign').disabled = !state.shape;
    $('mark-base-row').hidden = $('mark-ring-row').hidden = state.base === 'none';
    ghost();
  }
  const warnings = (n) => [n.thin > 0.12 ? 'Some lines are thinner than 0.8 mm and may not print. Make it bigger or pick heavier lettering.' : '', n.covered < 0.93 ? 'Part of it ran past the edge of the model.' : '', n.through ? 'The cut went right through the wall. Undo and use a smaller depth if you did not want that.' : '', n.split ? 'The model is now in more than one part.' : ''].filter(Boolean).join(' ');

  const number = (id, k, lo, hi, then = sync) => { $(`mark-${id}`).onchange = (e) => { const v = parseFloat(e.target.value); if (v >= lo && v <= hi) state[k] = v; else { toast(`Use a number between ${lo} and ${hi}.`, true); e.target.value = state[k]; } then(); }; };
  number('cap', 'cap', 2, 500, remake); number('width', 'width', 3, 1000, remake); number('depth', 'depth', 0.1, 50); number('dx', 'dx', -2000, 2000); number('dy', 'dy', -2000, 2000); number('turn', 'turn', -360, 360); number('thick', 'thick', 0.4, 100); number('margin', 'margin', 0.5, 200);
  let typing; $('mark-text').oninput = (e) => { state.text = e.target.value; clearTimeout(typing); typing = setTimeout(remake, 200); };
  $('mark-font').onchange = (e) => { state.font = e.target.value; remake(); };
  $('mark-open').onclick = () => $('mark-file').click(); $('mark-file').onchange = (e) => { const [f] = e.target.files; e.target.value = ''; if (f) openPicture(f); };
  $('mark-ink').onchange = (e) => { state.ink = e.target.value; guess(); remake(); }; $('mark-level').oninput = (e) => { state.level = +e.target.value; clearTimeout(typing); typing = setTimeout(remake, 60); };
  document.querySelectorAll('[data-mark]').forEach((b) => { b.onclick = () => { state.kind = b.dataset.mark; remake(); }; });
  document.querySelectorAll('[data-relief]').forEach((b) => { b.onclick = () => { state.relief = b.dataset.relief; sync(); }; });
  document.querySelectorAll('[data-face]').forEach((b) => { b.onclick = () => onFace(b.dataset.face); });
  $('mark-base').onchange = (e) => { state.base = e.target.value; sync(); }; $('mark-ring').onchange = (e) => { state.ring = e.target.checked; }; $('mark-both').onchange = (e) => { state.both = e.target.checked; sync(); };

  const label = () => (state.kind === 'text' ? state.text.trim().split('\n')[0].slice(0, 30) : state.name) || 'Sign';
  const api = {
    get active() { return state.on; },
    start() { state.on = true; state.spot = state.hover = null; changed(); remake(); },
    stop() { if (!state.on) return; state.on = false; state.spot = state.hover = null; viewport.showGhosts([], null); changed(); },
    // The document changed under us (an undo, say): forget a spot whose object has gone.
    refresh() { if (state.spot && !objects().some((o) => o.id === state.spot.id)) state.spot = null; sync(); },
    escape() { if (state.spot) { state.spot = null; sync(); } else api.stop(); },
    click(e) { if (!state.shape) return toast('Type some words or open a picture first.'); const h = viewport.cast(...viewport.rayAt(e)); if (h) put(h); },
    async apply() {
      if (!state.spot || !state.shape) return;
      const { id } = state.spot, spots = places(state.spot), twice = state.both && spots.length < 2;
      const notes = await apply(id, { loops: state.shape.loops, spots, mode: state.relief, depth: state.depth }); if (!notes) return;
      state.spot = null; sync(); const w = `${twice ? 'There was no surface on the opposite side, so it is only on this one. ' : ''}${warnings(notes)}`; toast(w || `${state.relief === 'raised' ? 'Added' : 'Cut'}. Click the model again to add another, or press Done.`, false);
    },
    async sign() {
      if (!state.shape) return;
      const notes = await sign(label(), { loops: state.shape.loops, mode: state.relief, depth: state.depth, base: state.base, thick: state.thick, margin: state.margin, ring: state.ring }); if (!notes) return;
      api.stop(); viewport.view('fit'); toast(`Added to the mat.${notes.parts > 1 ? ` It is in ${notes.parts} loose parts; choose a base to join them.` : ''} ${notes.thin > 0.12 ? warnings({ thin: notes.thin }) : ''}`);
    },
  };
  $('mark-apply').onclick = api.apply; $('mark-sign').onclick = api.sign; $('mark-done').onclick = api.stop;
  return api;
}
