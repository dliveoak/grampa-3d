// "Screw holes": one hole of any size, or a pattern that lines up with a robot kit.
import { SCREWS, BEARINGS, PATTERNS } from './core/screws.js';
import { screwHole, insertDepth } from './core/holes.js';
import { createPlacer } from './placer.js';

const $ = (id) => document.getElementById(id);
const STYLE_HINTS = { plain: '', head: 'The head sits below the surface on the side you click.', nut: 'The nut presses into a pocket on the side you click.', insert: 'For a brass insert pushed in with a soldering iron. Check the hole size your inserts ask for.' };

export function createDriller({ viewport, el, toast, changed, objects, chosen, boxOf, test, apply }) {
  const state = { kind: 'kit', size: 'M4', style: 'plain', width: 6, pattern: 'goGrid', cols: PATTERNS.goGrid.cols, rows: PATTERNS.goGrid.rows, go: 'wall', deep: 10, room: 0.2, holes: [], shape: null, fits: null, note: '' };
  const group = (label, items) => el('optgroup', { label }, ...items.map(([value, textContent]) => el('option', { value, textContent })));
  $('hole-size').append(group('Screws', Object.entries(SCREWS).map(([k, s]) => [k, s.label])), group('Bearings', Object.entries(BEARINGS).map(([k, b]) => [k, b.label])), group('Anything else', [['other', 'Another size']]));
  for (const g of ['FTC', 'FRC', 'Motors']) $('hole-pattern').append(group(g, Object.entries(PATTERNS).filter(([, p]) => p.group === g).map(([k, p]) => [k, p.label])));

  const placer = createPlacer({ viewport, toast, objects, chosen, boxOf, measured: true, need: 'Choose a hole first.', changed: () => { state.fits = null; sync(); }, shape: () => state.shape });
  const depth = () => (state.go === 'depth' ? state.deep : state.go);

  function remake() {
    const { kind, size, style, room } = state;
    state.holes = kind === 'kit' ? PATTERNS[state.pattern].holes(state.cols, state.rows).map((h) => ({ ...h, d: h.d + room }))
      : SCREWS[size] ? [screwHole(size, style, room)] : [{ x: 0, y: 0, d: (BEARINGS[size]?.d ?? state.width) + room }];
    state.fits = null; draw(); sync();
  }
  // The preview: white where a hole will go, red where there is no room for one.
  function draw() {
    const { holes, fits } = state, out = (h) => Math.max(h.d, h.sunk?.d ?? 0) / 2 * 1.16 + 0.8;
    const width = 2 * Math.max(...holes.map((h) => Math.abs(h.x) + out(h))), height = 2 * Math.max(...holes.map((h) => Math.abs(h.y) + out(h))), s = Math.min(2048 / Math.max(width, height), 24);
    const picture = document.createElement('canvas'); picture.width = Math.max(2, Math.round(width * s)); picture.height = Math.max(2, Math.round(height * s));
    const g = picture.getContext('2d'), ring = (h, r, sides) => { g.beginPath(); for (let i = 0; i <= sides; i++) { const a = (i + (sides === 6 ? 0.5 : 0)) * 2 * Math.PI / sides; g[i ? 'lineTo' : 'moveTo']((width / 2 + h.x + r * Math.cos(a)) * s, (height / 2 - h.y - r * Math.sin(a)) * s); } g.closePath(); };
    g.lineWidth = Math.max(2, 0.35 * s); g.strokeStyle = '#16211e';
    holes.forEach((h, i) => {
      const no = fits && !fits[i]; g.fillStyle = no ? '#d5493a' : '#fff';
      if (h.sunk) { g.globalAlpha = 0.6; ring(h, h.sunk.shape === 'hex' ? h.sunk.d / 2 / Math.cos(Math.PI / 6) : h.sunk.d / 2, h.sunk.shape === 'hex' ? 6 : 48); g.fill(); g.stroke(); g.globalAlpha = 1; }
      ring(h, h.d / 2, 48); g.fill(); g.stroke();
      if (no) { const r = h.d * 0.3; for (const k of [-1, 1]) { g.beginPath(); g.moveTo((width / 2 + h.x - r) * s, (height / 2 - h.y - k * r) * s); g.lineTo((width / 2 + h.x + r) * s, (height / 2 - h.y + k * r) * s); g.stroke(); } }
    });
    state.shape = { width, height, picture };
  }

  // Ask the geometry engine which holes have room, once things stop changing.
  let job = 0, soon;
  function look() {
    const n = ++job; clearTimeout(soon); state.note = ''; if (!placer.spot) return;
    soon = setTimeout(async () => {
      const [spot] = placer.places(), r = await test(placer.spot.id, { spot, holes: state.holes, depth: depth() }).catch(() => null); if (n !== job || !placer.spot || !r) return;
      state.fits = r.fits; const { cut, left } = r.notes, why = r.why.thin ? (r.why.edge ? 'too close to an edge, or the wall is too thin' : 'the wall is too thin') : 'too close to an edge or another hole';
      state.note = !cut ? `No room here: ${why}.` : left ? `${cut} of ${cut + left} holes fit. The red ones are left out: ${why}.` : cut > 1 ? `All ${cut} holes fit.` : 'It fits.';
      draw(); show(); placer.ghost();
    }, 150);
  }
  function show() {
    $('hole-hint').textContent = !placer.spot ? 'Click the model where it should go, or pick a side.' : state.note || 'Checking for room…';
    $('hole-apply').disabled = !placer.spot || (state.fits ? !state.fits.some(Boolean) : false);
  }
  function sync() {
    const kit = state.kind === 'kit', p = PATTERNS[state.pattern], screw = !kit && SCREWS[state.size];
    document.querySelectorAll('[data-hole]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.hole === state.kind));
    $('hole-one-row').hidden = kit; $('hole-kit-row').hidden = !kit; $('hole-style-row').hidden = !screw; $('hole-width-row').hidden = kit || state.size !== 'other'; $('hole-deep-row').hidden = state.go !== 'depth';
    $('hole-style-hint').hidden = !screw || !STYLE_HINTS[state.style]; $('hole-style-hint').textContent = STYLE_HINTS[state.style];
    $('hole-cols-label').textContent = p.count[0]; $('hole-rows-label').textContent = p.count[1]; $('hole-rows-row').hidden = !!p.single; $('hole-count').hidden = !!p.fixed; $('hole-kit-note').hidden = !p.note; $('hole-kit-note').textContent = p.note ?? '';
    for (const k of ['size', 'style', 'width', 'pattern', 'cols', 'rows', 'go', 'deep', 'room']) if (document.activeElement !== $(`hole-${k}`)) $(`hole-${k}`).value = state[k];
    $('hole-room').disabled = !!screw && state.style === 'insert';
    if (placer.spot) for (const k of ['dx', 'dy', 'turn']) if (document.activeElement !== $(`hole-${k}`)) $(`hole-${k}`).value = placer.spot[k];
    $('hole-nudge').hidden = $('hole-nudge-hint').hidden = !placer.spot; $('hole-apply').textContent = kit || state.holes.length > 1 ? 'Add the holes' : 'Add the hole';
    if (state.fits === null) { draw(); look(); } show(); placer.ghost();
  }

  const number = (k, lo, hi, then, where = () => state) => { $(`hole-${k}`).onchange = (e) => { const v = parseFloat(e.target.value), on = where(); if (!on) return; if (v >= lo && v <= hi) on[k] = ['cols', 'rows'].includes(k) ? Math.round(v) : v; else toast(`Use a number between ${lo} and ${hi}.`, true); e.target.value = on[k]; then(); }; };
  const again = () => { state.fits = null; sync(); };
  number('cols', 1, 60, remake); number('rows', 1, 40, remake); number('width', 0.5, 500, remake); number('room', 0, 2, remake); number('deep', 0.2, 1000, again);
  for (const [k, most] of [['dx', 2000], ['dy', 2000], ['turn', 360]]) number(k, -most, most, again, () => placer.spot);
  document.querySelectorAll('[data-hole]').forEach((b) => { b.onclick = () => { state.kind = b.dataset.hole; if (state.kind === 'kit') state.go = 'wall'; else inserts(); remake(); }; });
  // Inserts go part way in; everything else normally goes right through.
  const inserts = () => { if (SCREWS[state.size] && state.style === 'insert') { state.go = 'depth'; state.deep = insertDepth(state.size); } };
  $('hole-size').onchange = (e) => { state.size = e.target.value; inserts(); remake(); };
  $('hole-style').onchange = (e) => { if (state.style === 'insert') state.go = 'wall'; state.style = e.target.value; inserts(); remake(); };
  $('hole-pattern').onchange = (e) => { const p = PATTERNS[state.pattern = e.target.value]; state.cols = p.cols; state.rows = p.rows; remake(); };
  $('hole-go').onchange = (e) => { state.go = e.target.value; again(); };
  document.querySelectorAll('#left-hole [data-face]').forEach((b) => { b.onclick = () => placer.face(b.dataset.face); });

  const api = {
    get active() { return placer.on; },
    start() { placer.start(); changed(); remake(); },
    stop() { if (!placer.on) return; placer.stop(); job++; clearTimeout(soon); changed(); },
    refresh() { placer.check(); again(); },
    escape() { if (placer.spot) placer.clear(); else api.stop(); },
    click: placer.click,
    async apply() {
      if (!placer.spot || $('hole-apply').disabled) return;
      job++; clearTimeout(soon); const [spot] = placer.places(), notes = await apply(placer.spot.id, { spot, holes: state.holes, depth: depth() }); if (!notes) return again();
      placer.clear();
      toast([`Added ${notes.cut} hole${notes.cut > 1 ? 's' : ''}.`, notes.left ? `${notes.left} had no room and ${notes.left > 1 ? 'were' : 'was'} left out.` : '', notes.poked ? 'The wall is thinner than that depth, so it came out the other side.' : '', notes.split ? 'The model is now in more than one part.' : '', 'Click the model to add more, or press Done.'].filter(Boolean).join(' '), false);
    },
  };
  $('hole-apply').onclick = api.apply; $('hole-done').onclick = api.stop;
  return api;
}
