// The "Brick set" workspace: turns what is on the mat into a set of studded bricks with instructions.
import { booklet, looseNote, tally } from './core/booklet.js';
import { brickArea, sizeLabel } from './brickicons.js';
import { layoutPlates, FIT_LEVELS } from './core/bricks.js';
import { colorName } from './core/paint.js';
import { makeZip } from './core/zip.js';
import { writeSTL } from './core/stl.js';

const $ = (id) => document.getElementById(id);
const FIT_NAMES = ['1 dot, loosest', '2 dots, loose', '3 dots, standard', '4 dots, snug', '5 dots, tight', '6 dots, tighter', '7 dots, very tight', '8 dots, tightest'];
// The fit that suits someone's printer rarely changes, so it is remembered in this browser.
const savedFit = () => { try { const n = +localStorage.getItem('brick-fit'); return n >= 1 && n <= FIT_LEVELS.length ? n : 3; } catch { return 3; } };

export function createBrickset({ viewport, el, targets, payload, nameOf, signature, ask, working, toast, changed, download, slug, addSolid, printer }) {
  const state = { studs: 28, scheme: 'model', hollow: true, fit: savedFit(), byColor: true, view: 'built', set: null, from: '', name: '', layer: 0, timer: 0 };
  const cm = (mm) => (mm / 10).toLocaleString('en', { maximumFractionDigits: 0 });
  const stamp = () => JSON.stringify([signature(), state.studs, state.scheme, state.hollow]);
  const stopPlay = () => { clearInterval(state.timer); state.timer = 0; $('brick-play').textContent = 'Watch it build'; };

  // The plate layout for the current set, printer and colour choice; null if the bed is too small.
  let laid = { key: '', plates: null, why: '' };
  function plates() {
    const key = JSON.stringify([printer.bed, state.byColor]); if (laid.set === state.set && laid.key === key) return laid.plates;
    laid = { set: state.set, key, plates: null, why: '' }; try { laid.plates = layoutPlates(state.set, printer.bed, { byColor: state.byColor }); } catch (e) { laid.why = e.message; }
    return laid.plates;
  }
  function show() { if (state.view === 'flat' && plates()) viewport.showBrickPlates(state.set, plates(), printer.bed); else viewport.showBricks(state.set, state.layer); }
  function look(view) { stopPlay(); if (view === 'flat' && !plates()) return toast(laid.why, true); state.view = view; if (view === 'built') state.layer = state.set.nz; changed(); viewport.view('iso'); }
  function setLayer(n) { state.layer = Math.max(1, Math.min(state.set.nz, n)); $('brick-layer').value = state.layer; $('brick-layer-text').textContent = state.layer === state.set.nz ? `Finished, ${state.set.nz} layers` : `Layer ${state.layer} of ${state.set.nz}`; show(); renderStep(); }

  async function build() {
    const list = targets(); if (!list.length) return toast('There is nothing on the mat to build.');
    const open = list.find((o) => !o.watertight); if (open) return toast(`${open.name} has gaps in its surface, so it cannot be built from bricks.`, true);
    stopPlay(); const from = stamp(), name = nameOf(list);
    const r = await working('Laying bricks…', () => ask('bricks', { items: payload(list), studs: state.studs, hollow: state.hollow, scheme: state.scheme })); if (!r) return;
    Object.assign(state, { set: r, from, name, layer: r.nz, view: 'built' }); viewport.setBricks(r); changed(); viewport.view('iso');
    play();
  }
  function play() {
    if (!state.set) return; if (state.view !== 'built') { state.view = 'built'; changed(); viewport.view('iso'); }
    if (state.timer) { stopPlay(); return setLayer(state.set.nz); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setLayer(state.set.nz);
    setLayer(1); $('brick-play').textContent = 'Skip to the end';
    state.timer = setInterval(() => { if (state.layer >= state.set.nz) return stopPlay(); setLayer(state.layer + 1); }, Math.max(70, Math.min(350, 5000 / state.set.nz)));
  }

  /* ----- files ----- */
  const instructions = () => { const keep = state.layer, s = state.set, pictures = Array.from({ length: s.nz }, (_, z) => { viewport.showBricks(s, z + 1); return viewport.snapshot(520, 420); }); viewport.showBricks(s, s.nz); const cover = viewport.snapshot(1000, 760); viewport.showBricks(s, keep); return booklet(s, `${state.name} brick set`, { cover, pictures }); };
  const partsTable = () => ['size,color,color code,count', ...state.set.parts.map((p) => `${p.size},${colorName(state.set.colors[p.color])},${state.set.colors[p.color]},${p.count}`)].join('\r\n');
  const plateColor = (p) => (p.color === null ? 'all colors' : colorName(state.set.colors[p.color]));
  const plateFile = (p, i, n) => `${n > 1 ? `plate-${String(i + 1).padStart(2, '0')}-of-${n}` : 'plate'}-${slug(plateColor(p))}-${p.items.length}-bricks.stl`;
  // One STL when everything fits on one bed, otherwise a ZIP with one STL per plate.
  async function printPlates() {
    const list = plates(); if (!list) return toast(laid.why, true); stopPlay();
    const r = await working('Laying out the plates…', async () => {
      const parts = await ask('brickParts', { sizes: sizes(), fit: FIT_LEVELS[state.fit - 1] }), files = [];
      for (const [i, p] of list.entries()) { files.push({ name: plateFile(p, i, list.length), data: writeSTL(p.items.map((it) => ({ ...parts[it.size], matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, it.x, it.y, 0, 1] })), `${state.name} plate ${i + 1}`) }); $('busy-text').textContent = `Laying out plate ${i + 1} of ${list.length}…`; await new Promise((ok) => setTimeout(ok, 0)); }
      return files;
    }); if (!r) return;
    if (r.length === 1) return download(r[0].data, `${slug(state.name)}-${r[0].name}`);
    const about = ['Print each plate once. Every brick is already lying flat, studs up. No supports needed.', '', ...list.map((p, i) => `${plateFile(p, i, list.length)}   ${plateColor(p)}: ${plateTally(p)}`), '', 'Print one small plate first and try two bricks together. If they are too loose or too tight, print the fit test from the Brick set tab, change "Brick fit" to match, and download again.'].join('\r\n');
    download(makeZip([...r, { name: 'PLATES.txt', data: about }]), `${slug(state.name)}-print-plates.zip`);
  }
  const plateTally = (p) => { const m = new Map(); for (const it of p.items) m.set(it.size, (m.get(it.size) ?? 0) + 1); return [...m].map(([k, c]) => `${c} of ${k}`).join(', '); };
  const sizes = () => [...new Set(state.set.parts.map((p) => p.size))];
  const total = (size) => state.set.parts.filter((p) => p.size === size).reduce((n, p) => n + p.count, 0);
  async function onePart(size) { const r = await working('Making the brick…', () => ask('brickParts', { sizes: [size], fit: FIT_LEVELS[state.fit - 1] })); if (r) download(writeSTL(r[size], `brick ${size}`), `brick-${size}.stl`); }
  async function everything() {
    stopPlay(); const r = await working('Packing the set…', async () => { const parts = await ask('brickParts', { sizes: sizes(), fit: FIT_LEVELS[state.fit - 1] }); return { parts, html: instructions() }; }); if (!r) return; show();
    const files = [{ name: 'instructions.html', data: r.html }, { name: 'parts-list.csv', data: partsTable() }, { name: 'READ ME FIRST.txt', data: ['Print each file in the bricks folder as many times as its name says (your slicer can make copies).', 'Or use "All bricks on plates" on the site: it lays every brick flat for your printer, ready to go.', 'Print them studs up, without supports, 0.2 mm layers or finer.', 'Print two bricks first and try them together. If they are too loose or too tight, print the fit test from the Brick set tab, change "Brick fit" to match, and download again.', 'parts-list.csv says how many of each size to print in each color.', '', 'Small parts: not for young children.', 'LEGO is a trademark of the LEGO Group, which does not sponsor or endorse this set.'].join('\r\n') },
      ...sizes().map((s) => ({ name: `bricks/brick-${s}-print-${total(s)}.stl`, data: writeSTL(r.parts[s], `brick ${s}`) }))];
    download(makeZip(files), `${slug(state.name)}-brick-set.zip`);
  }

  /* ----- panels ----- */
  function renderStep() {
    const box = $('brick-step'); if (!box || !state.set) return;
    if (state.view === 'flat' && plates()) { const list = plates(); box.replaceChildren(el('h2', { textContent: list.length === 1 ? 'The plate' : `${list.length} plates` }), el('ul', { className: 'list bricks' }, ...list.map((p, i) => el('li', {}, el('span', { className: 'dot', style: `background:${p.color === null ? 'conic-gradient(#c8281e,#f3c12c,#3f8f46,#2a63b0,#c8281e)' : state.set.colors[p.color]}` }), el('span', { className: 'grow', textContent: `Plate ${i + 1}, ${plateColor(p)}` }), el('b', { textContent: `× ${p.items.length}` }))))); return; }
    const s = state.set, z = state.layer - 1, done = state.layer === s.nz && !state.timer;
    const parts = done ? s.parts : tally(s.bricks.filter((b) => b.z === z)), note = done ? '' : looseNote(s.bricks, z);
    box.replaceChildren(el('h2', { textContent: done ? 'All the bricks' : `Add in layer ${state.layer}` }), el('ul', { className: 'list bricks' }, ...parts.map((p) => el('li', {}, brickArea(p.size, s.colors[p.color]), el('span', { className: 'grow', textContent: sizeLabel(p.size) }), el('b', { textContent: `× ${p.count}` })))), ...(note ? [el('p', { className: 'stale', textContent: note })] : []));
  }
  function render() {
    const list = targets(); $('brick-source').textContent = list.length ? nameOf(list) : 'Nothing on the mat yet.'; $('brick-build').disabled = !list.length;
    $('brick-studs').value = state.studs; $('brick-studs-text').textContent = `${state.studs} studs, about ${cm(state.studs * 8)} cm`; $('brick-scheme').value = state.scheme; $('brick-hollow').checked = state.hollow; $('brick-fit').value = state.fit;
    $('brick-printer').value = printer.key; ['x', 'y', 'z'].forEach((a, i) => { $(`brick-bed-${a}`).value = printer.bed[i]; }); $('brick-bycolor').checked = state.byColor;
    $('brick-bar').hidden = !state.set; $('brick-slide').hidden = state.view === 'flat'; document.querySelectorAll('[data-brickview]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.brickview === state.view));
    const box = $('brick-results'), s = state.set;
    if (!s) { box.replaceChildren(el('section', {}, el('h2', { textContent: 'Your set' }), el('p', { className: 'hint', textContent: 'Press “Build the set” to see it go together, with a parts list and instructions for every layer.' }))); return; }
    $('brick-layer').max = s.nz;
    const free = s.bricks.filter((b) => b.joins > b.z).length, beds = plates();
    if (!beds) state.view = 'built';
    box.replaceChildren(el('section', {}, el('p', { className: 'big', textContent: `${s.bricks.length.toLocaleString('en')} bricks` }),
      state.from !== stamp() ? el('p', { className: 'stale', textContent: 'The model or settings changed. Build the set again to update.' }) : null,
      el('dl', { className: 'facts' }, ...[['Kinds of brick', new Set(s.parts.map((p) => p.size)).size], ['Colors', s.colors.length], ['Layers', s.nz], ['Finished size', `${s.size.map(cm).join(' × ')} cm`]].flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])),
      s.groups === 1 ? el('p', { className: 'hint', textContent: 'Checked: every brick is held on by its studs, so the set stays in one piece.' }) : el('p', { className: 'warn', textContent: `This set comes out in ${s.groups} separate parts. A few more studs may join them up.` }),
      free ? el('p', { className: 'hint', textContent: `${free} brick${free > 1 ? 's' : ''} hang free until a higher layer catches them. The instructions say when.` }) : null,
      el('button', { className: 'primary', textContent: 'Download the set (.zip)', onclick: everything }),
      beds ? el('button', { className: 'bricky', textContent: beds.length === 1 ? 'All bricks on one plate (.stl)' : `All bricks on ${beds.length} plates (.zip)`, onclick: printPlates }) : el('p', { className: 'warn', textContent: laid.why }),
      el('button', { textContent: 'Instructions only (.html)', onclick: async () => { stopPlay(); const h = await working('Drawing instructions…', async () => { await new Promise((r) => setTimeout(r, 30)); return instructions(); }); if (h) { show(); download(new Blob([h], { type: 'text/html' }), `${slug(state.name)}-instructions.html`); } } }),
      el('button', { textContent: 'Put on the mat as one solid', onclick: async () => { const r = await working('Making one solid…', () => ask('brickSolid', { set: s })); if (r) addSolid(`${state.name} in bricks`, r.mesh, s.colors[0]); } })),
    el('section', { id: 'brick-step' }),
    el('section', {}, el('h2', { textContent: 'Print one kind' }), el('div', { className: 'pair' }, ...sizes().map((size) => el('button', { textContent: `${sizeLabel(size)} STL`, onclick: () => onePart(size) })))));
    renderStep();
  }

  $('brick-studs').oninput = (e) => { state.studs = +e.target.value; $('brick-studs-text').textContent = `${state.studs} studs, about ${cm(state.studs * 8)} cm`; }; $('brick-studs').onchange = render;
  $('brick-scheme').onchange = (e) => { state.scheme = e.target.value; render(); }; $('brick-hollow').onchange = (e) => { state.hollow = e.target.checked; render(); }; $('brick-fit').onchange = (e) => { state.fit = +e.target.value; try { localStorage.setItem('brick-fit', state.fit); } catch { /* private window: just for this visit */ } };
  FIT_NAMES.forEach((name, i) => $('brick-fit').append(el('option', { value: i + 1, textContent: name })));
  const fitTest = async (from, to) => { const r = await working('Making the fit test…', () => ask('shape', { kind: 'fittest', params: { from, to } })); if (!r) return; download(writeSTL(r.mesh, 'brick fit test'), `brick-fit-test-${from}-to-${to}-dots.stl`); toast('Print it at full size, then try bricks with the same number of dots together.'); };
  $('brick-fittest').onclick = () => fitTest(1, FIT_LEVELS.length); $('brick-fittest-tight').onclick = () => fitTest(6, FIT_LEVELS.length);
  for (const [k, label] of printer.list) $('brick-printer').append(el('option', { value: k, textContent: label }));
  $('brick-printer').onchange = (e) => { printer.choose(e.target.value); changed(); if (state.view === 'flat') viewport.view('iso'); };
  ['x', 'y', 'z'].forEach((a, i) => { $(`brick-bed-${a}`).onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 50 && v <= 2000) printer.resize(i, v); else toast('Printer sizes must be between 50 and 2000 mm.', true); changed(); if (state.view === 'flat') viewport.view('iso'); }; });
  $('brick-bycolor').onchange = (e) => { state.byColor = e.target.checked; changed(); if (state.view === 'flat') viewport.view('iso'); };
  document.querySelectorAll('[data-brickview]').forEach((b) => { b.onclick = () => look(b.dataset.brickview); });
  $('brick-build').onclick = build; $('brick-play').onclick = play; $('brick-layer').oninput = (e) => { stopPlay(); setLayer(+e.target.value); };
  return { render, build, everything, stop: stopPlay, get set() { return state.set; }, show() { if (!state.set) return; $('brick-layer').max = state.set.nz; if (state.view === 'flat') { show(); renderStep(); } else setLayer(state.layer); } };
}
