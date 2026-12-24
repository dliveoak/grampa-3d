// "Text and pictures": makes an outline from lettering or an image, then places it on a model or turns it into a sign.
import { inkOf, bestLevel, traceInk, toSize } from './core/trace.js';
import { createPlacer } from './placer.js';

const $ = (id) => document.getElementById(id);
// [label, CSS family, weight, comes from Google Fonts]
const FONTS = {
  plain: ['Plain and bold', 'Barlow Semi Condensed', 700, false], block: ['Tall block', 'Bebas Neue', 400, true], college: ['College team', 'Graduate', 400, true],
  heavy: ['Extra heavy', 'Rubik Mono One', 400, true], stencil: ['Stencil', 'Black Ops One', 400, true], round: ['Soft and round', 'Fredoka', 700, true],
  script: ['Joined-up script', 'Pacifico', 400, true], comic: ['Comic book', 'Bangers', 400, true], pixel: ['Pixels', 'Press Start 2P', 400, true], serif: ['Classic serif', 'Georgia', 700, false],
};
const SHEET = `https://fonts.googleapis.com/css2?${['Bebas Neue', 'Graduate', 'Rubik Mono One', 'Black Ops One', 'Fredoka:wght@700', 'Pacifico', 'Bangers', 'Press Start 2P'].map((f) => `family=${f.replaceAll(' ', '+')}`).join('&')}&display=swap`;

export function createMarker({ viewport, el, toast, changed, objects, chosen, boxOf, apply, sign }) {
  const state = { kind: 'text', text: 'GRAMPA', font: 'plain', cap: 15, picture: null, name: '', ink: 'auto', level: 0.5, width: 50, relief: 'raised', depth: 1, base: 'plate', thick: 3, margin: 5, ring: false, shape: null, stamp: null };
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
  const placer = createPlacer({ viewport, toast, objects, chosen, boxOf, need: 'Type some words or open a picture first.', changed: () => sync(), shape: () => state.shape && { width: state.shape.width, height: state.shape.height, picture: state.stamp } });

  function sync() {
    const text = state.kind === 'text';
    document.querySelectorAll('[data-mark]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mark === state.kind)); document.querySelectorAll('[data-relief]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.relief === state.relief));
    $('mark-text-row').hidden = !text; $('mark-picture-row').hidden = text;
    for (const [id, k] of [['text', 'text'], ['font', 'font'], ['cap', 'cap'], ['ink', 'ink'], ['level', 'level'], ['width', 'width'], ['depth', 'depth'], ['base', 'base'], ['thick', 'thick'], ['margin', 'margin']]) if (document.activeElement !== $(`mark-${id}`)) $(`mark-${id}`).value = state[k];
    $('mark-ring').checked = state.ring; $('mark-both').checked = placer.both; $('mark-level').disabled = $('mark-ink').disabled = !state.picture;
    $('mark-depth-label').textContent = state.relief === 'raised' ? 'How far it stands out (mm)' : 'How deep it goes (mm)';
    if (placer.spot) for (const k of ['dx', 'dy', 'turn']) if (document.activeElement !== $(`mark-${k}`)) $(`mark-${k}`).value = placer.spot[k];
    $('mark-hint').textContent = placer.spot ? 'Fine-tune it here, or click somewhere else to move it.' : 'Click the model where it should go, or pick a side.';
    $('mark-nudge').hidden = !placer.spot; $('mark-apply').disabled = !placer.spot || !state.shape; $('mark-sign').disabled = !state.shape;
    $('mark-base-row').hidden = $('mark-ring-row').hidden = state.base === 'none';
    placer.ghost();
  }
  const warnings = (n) => [n.thin > 0.12 ? 'Some lines are thinner than 0.8 mm and may not print. Make it bigger or pick heavier lettering.' : '', n.covered < 0.93 ? 'Part of it ran past the edge of the model.' : '', n.through ? 'The cut went right through the wall. Undo and use a smaller depth if you did not want that.' : '', n.split ? 'The model is now in more than one part.' : ''].filter(Boolean).join(' ');

  const number = (id, k, lo, hi, then = sync, where = () => state) => { $(`mark-${id}`).onchange = (e) => { const v = parseFloat(e.target.value), on = where(); if (!on) return; if (v >= lo && v <= hi) on[k] = v; else { toast(`Use a number between ${lo} and ${hi}.`, true); e.target.value = on[k]; } then(); }; };
  number('cap', 'cap', 2, 500, remake); number('width', 'width', 3, 1000, remake); number('depth', 'depth', 0.1, 50); for (const [k, most] of [['dx', 2000], ['dy', 2000], ['turn', 360]]) number(k, k, -most, most, sync, () => placer.spot); number('thick', 'thick', 0.4, 100); number('margin', 'margin', 0.5, 200);
  let typing; $('mark-text').oninput = (e) => { state.text = e.target.value; clearTimeout(typing); typing = setTimeout(remake, 200); };
  $('mark-font').onchange = (e) => { state.font = e.target.value; remake(); };
  $('mark-open').onclick = () => $('mark-file').click(); $('mark-file').onchange = (e) => { const [f] = e.target.files; e.target.value = ''; if (f) openPicture(f); };
  $('mark-ink').onchange = (e) => { state.ink = e.target.value; guess(); remake(); }; $('mark-level').oninput = (e) => { state.level = +e.target.value; clearTimeout(typing); typing = setTimeout(remake, 60); };
  document.querySelectorAll('[data-mark]').forEach((b) => { b.onclick = () => { state.kind = b.dataset.mark; remake(); }; });
  document.querySelectorAll('[data-relief]').forEach((b) => { b.onclick = () => { state.relief = b.dataset.relief; sync(); }; });
  document.querySelectorAll('#left-mark [data-face]').forEach((b) => { b.onclick = () => placer.face(b.dataset.face); });
  $('mark-base').onchange = (e) => { state.base = e.target.value; sync(); }; $('mark-ring').onchange = (e) => { state.ring = e.target.checked; }; $('mark-both').onchange = (e) => { placer.both = e.target.checked; sync(); };

  const label = () => (state.kind === 'text' ? state.text.trim().split('\n')[0].slice(0, 30) : state.name) || 'Sign';
  const api = {
    get active() { return placer.on; },
    start() { placer.start(); changed(); remake(); },
    stop() { if (!placer.on) return; placer.stop(); changed(); },
    refresh() { placer.check(); sync(); },
    escape() { if (placer.spot) placer.clear(); else api.stop(); },
    click: placer.click,
    async apply() {
      if (!placer.spot || !state.shape) return;
      const { id } = placer.spot, spots = placer.places(), twice = placer.both && spots.length < 2;
      const notes = await apply(id, { loops: state.shape.loops, spots, mode: state.relief, depth: state.depth }); if (!notes) return;
      placer.clear(); const w = `${twice ? 'There was no surface on the opposite side, so it is only on this one. ' : ''}${warnings(notes)}`; toast(w || `${state.relief === 'raised' ? 'Added' : 'Cut'}. Click the model again to add another, or press Done.`, false);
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
