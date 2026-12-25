// The "Puzzle" workspace: cuts what is on the mat into a 3D jigsaw puzzle, with print files and a solution.
import { PUZZLE } from './core/puzzle.js';
import { packPlates } from './core/splitter.js';
import { solution } from './core/solution.js';
import { makeZip } from './core/zip.js';
import { writeSTL } from './core/stl.js';
import { poseMatrix } from './viewport.js';

const $ = (id) => document.getElementById(id);
const level = (n) => (n < 10 ? 'easy' : n < 20 ? 'medium' : n < 36 ? 'hard' : 'very hard');
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function createPuzzler({ viewport, el, targets, payload, nameOf, signature, ask, working, toast, changed, download, slug, printer, COLORS }) {
  const state = { pieces: PUZZLE.pieces, size: PUZZLE.size, gap: PUZZLE.gap, fill: PUZZLE.fill, seed: 1, view: 'built', step: 0, lift: 0, picked: null, puzzle: null, colors: {}, from: '', name: '', anim: 0, playing: false, peek: false };
  const stamp = () => JSON.stringify([signature(), state.pieces, state.size, state.gap, state.fill, state.seed]);
  const total = () => state.puzzle.pieces.length, pad = (n) => String(n).padStart(2, '0'), file = (p) => `piece-${pad(p.id)}.stl`;
  const stop = () => { cancelAnimationFrame(state.anim); state.playing = false; state.lift = 0; $('puzzle-play').textContent = 'Watch it go together'; };
  const tooBig = () => state.puzzle.pieces.filter((p) => p.pose.size.some((v, i) => v > printer.bed[i] - (i < 2 ? 4 : 0) + 1e-3));

  // Where every piece lies on the printer; null if one is too big for it.
  let laid = {};
  function plates() {
    const key = JSON.stringify(printer.bed); if (laid.puzzle === state.puzzle && laid.key === key) return laid.plates; let p = null;
    if (!tooBig().length) {
      const [w, d] = printer.bed; p = packPlates(state.puzzle.pieces.map((x) => ({ key: x.id, size: x.pose.size })), printer.bed);
      const cols = Math.ceil(Math.sqrt(p.count)), rows = Math.ceil(p.count / cols); p.spots = Array.from({ length: p.count }, (_, i) => [(i % cols - cols / 2) * (w + 25), (rows / 2 - 1 - Math.floor(i / cols)) * (d + 25)]);
    }
    laid = { puzzle: state.puzzle, key, plates: p }; return p;
  }
  // Pieces that touch get different colors.
  function paint(z) {
    const out = {}, near = (a, b) => [0, 1, 2].every((i) => a.min[i] < b.max[i] + 1 && b.min[i] < a.max[i] + 1), used = COLORS.map(() => 0);
    for (const p of z.pieces) { const taken = new Set(z.pieces.filter((q) => out[q.id] && near(p.bounds, q.bounds)).map((q) => out[q.id])), k = COLORS.map((c, i) => i).sort((a, b) => taken.has(COLORS[a]) - taken.has(COLORS[b]) || used[a] - used[b])[0]; out[p.id] = COLORS[k]; used[k]++; }
    return out;
  }
  function show() {
    const flat = state.view === 'flat' ? plates() : null, apart = state.view === 'apart' ? 1 : 0;
    viewport.showPuzzle({ apart, step: apart || flat ? Infinity : state.step, lift: state.lift, picked: state.picked, plates: flat, bed: printer.bed });
  }
  function look(view) { stop(); if (view === 'flat' && !plates()) return toast('A piece is too big for this printer. Choose more pieces or a smaller size.', true); state.view = view; state.step = total(); changed(); viewport.view('iso'); }
  function setStep(n, lift = 0) {
    state.step = Math.max(1, Math.min(total(), n)); state.lift = lift; $('puzzle-step').value = state.step; $('puzzle-step-text').textContent = state.step === total() && !lift ? 'Finished' : `Piece ${state.step} of ${total()}`; show();
  }

  async function build() {
    const list = targets(); if (!list.length) return toast('There is nothing on the mat to cut up.');
    const open = list.find((o) => !o.watertight); if (open) return toast(`${open.name} has gaps in its surface, so it cannot be cut into a puzzle.`, true);
    stop(); const from = stamp(), name = nameOf(list), { pieces, size, gap, fill, seed } = state;
    const r = await working('Cutting the puzzle…', () => ask('puzzle', { items: payload(list), options: { pieces, size, gap, fill, seed, bed: printer.bed.map((v, i) => v - (i < 2 ? 4 : 0)) } }, ({ text }) => { $('busy-text').textContent = text; })); if (!r) return;
    Object.assign(state, { puzzle: r, from, name, colors: paint(r), view: 'built', step: r.pieces.length, picked: null, peek: false }); viewport.setPuzzle(r, state.colors); changed(); viewport.view('iso'); play();
  }
  function play() {
    if (!state.puzzle) return; if (state.playing) { stop(); return setStep(total()); }
    if (state.view !== 'built') { state.view = 'built'; changed(); } viewport.view('iso');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return setStep(total());
    state.playing = true; $('puzzle-play').textContent = 'Skip to the end';
    const each = Math.max(130, Math.min(700, 11000 / total())), high = Math.max(25, state.puzzle.size[2] * 0.35); let start = null;
    const tick = (t) => {
      start ??= t; const at = (t - start) / each, n = Math.floor(at) + 1; if (n > total()) { stop(); return setStep(total()); }
      setStep(n, Math.max(1e-3, high * (1 - Math.min(1, (at % 1) * 1.25)) ** 2)); state.anim = requestAnimationFrame(tick);
    };
    state.anim = requestAnimationFrame(tick);
  }

  /* ----- files ----- */
  const pieceSTL = (p) => writeSTL({ ...p.mesh, matrix: poseMatrix(p.pose).toArray() }, `piece ${p.id}`);
  const plateFiles = () => { const p = plates(); return p ? Array.from({ length: p.count }, (_, i) => ({ name: p.count > 1 ? `plate-${pad(i + 1)}-of-${p.count}.stl` : 'plate.stl', data: writeSTL(state.puzzle.pieces.filter((x) => p.at.get(x.id).plate === i).map((x) => { const a = p.at.get(x.id); return { ...x.mesh, matrix: poseMatrix(x.pose, a.x, a.y).toArray() }; }), `${state.name} plate ${i + 1}`) })) : []; };
  async function answer() {
    const z = state.puzzle, name = `${state.name} puzzle`, bed = printer.bed, flat = plates(), pictures = [], lift = Math.max(18, z.size[2] * 0.2), pause = () => new Promise((ok) => setTimeout(ok, 0)); await pause();
    try {
      viewport.showPuzzle({}); const cover = viewport.snapshot(900, 700);
      for (let i = 0; i < z.order.length; i++) { viewport.showPuzzle({ step: i + 1, lift }); pictures.push(viewport.snapshot(420, 360)); if (i % 8 === 7) { $('busy-text').textContent = `Drawing step ${i + 1} of ${z.order.length}…`; await pause(); } }
      let maps = []; if (flat) { viewport.showPuzzle({ plates: flat, bed }); maps = Array.from({ length: flat.count }, (_, i) => viewport.platePicture(i, flat, bed, 620)); }
      return solution(z, name, { cover, pictures, plates: maps, colors: state.colors });
    } finally { show(); }
  }
  const readme = () => [`${state.name} puzzle, ${total()} pieces`, '', 'Every piece is already turned the way it prints best.', plates() ? 'Print the files in the plates folder, or the ones in the pieces folder one at a time.' : 'Some pieces are too big for the chosen printer.', 'Use 0.2 mm layers or finer. Let your slicer add supports where a piece overhangs, and clean them off well.',
    '', `The gap is ${state.puzzle.options.gap} mm on each side. Print two pieces that sit side by side in the solution and try them first. If they are too tight, make a new puzzle with a bigger gap.`, '', `Every piece goes in by moving straight down${state.puzzle.below.length ? `, except ${many(state.puzzle.below.length, 'hanging piece')} pushed on from below` : ''}. Knobs lock pieces sideways, and pegs join one layer to the next. Pegs come in four shapes, which is a clue.`, ...(state.puzzle.notes.loose ? [`${many(state.puzzle.notes.loose, 'piece')} had no room for a knob or peg and may need a dab of glue.`] : []),
    '', 'SOLUTION.html shows the answer, so open it only if you are stuck.', '', 'Small parts: not for young children.'].join('\r\n');
  async function everything() {
    stop(); const html = await working('Drawing the solution…', answer); if (!html) return;
    download(makeZip([{ name: 'READ ME FIRST.txt', data: readme() }, { name: 'SOLUTION.html', data: html }, ...plateFiles().map((f) => ({ ...f, name: `plates/${f.name}` })), ...state.puzzle.pieces.map((p) => ({ name: `pieces/${file(p)}`, data: pieceSTL(p) }))]), `${slug(state.name)}-puzzle.zip`);
  }
  function printPlates() { stop(); const files = plateFiles(); if (files.length === 1) download(files[0].data, `${slug(state.name)}-puzzle-plate.stl`); else download(makeZip(files), `${slug(state.name)}-puzzle-plates.zip`); }

  /* ----- panels ----- */
  function renderInputs() {
    $('puzzle-pieces').value = state.pieces; $('puzzle-pieces-text').textContent = `about ${state.pieces}, ${level(state.pieces)}`; $('puzzle-size').value = state.size; $('puzzle-gap').value = state.gap; $('puzzle-gap-text').textContent = `${state.gap.toFixed(2)} mm`; $('puzzle-fill').checked = state.fill;
  }
  function render() {
    const list = targets(), z = state.puzzle, box = $('puzzle-results'); $('puzzle-source').textContent = list.length ? nameOf(list) : 'Nothing on the mat yet.'; $('puzzle-make').disabled = $('puzzle-shuffle').disabled = !list.length; renderInputs();
    $('puzzle-scale').textContent = 'The puzzle is a resized copy. Your model stays as it is.';
    $('puzzle-printer').value = printer.key; ['x', 'y', 'z'].forEach((a, i) => { $(`puzzle-bed-${a}`).value = printer.bed[i]; });
    if (!z) { box.replaceChildren(el('section', {}, el('h2', { textContent: 'Your puzzle' }), el('p', { className: 'hint', textContent: 'Press “Make the puzzle” to cut the model into jigsaw pieces. You will get files to print and a solution to hide.' }))); return; }
    const big = tooBig(), beds = plates(); if (!beds && state.view === 'flat') state.view = 'built';
    $('puzzle-slide').hidden = state.view !== 'built'; $('puzzle-step').max = total(); document.querySelectorAll('[data-puzzleview]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.puzzleview === state.view));
    const { loose, filled } = z.notes, small = z.pieces.filter((p) => Math.max(...p.pose.size) < 15).length;
    const peek = el('details', { open: state.peek }, el('summary', { textContent: 'Peek at the solution' }), el('ol', { className: 'steps' }, ...z.order.map((id, i) => el('li', {}, el('button', { onclick: () => { stop(); if (state.view !== 'built') { state.view = 'built'; changed(); viewport.view('iso'); } setStep(i + 1, Math.max(18, z.size[2] * 0.2)); } }, el('span', { className: 'num', style: `background:${state.colors[id]}`, textContent: id }), el('span', { textContent: `Piece ${id}${z.below.includes(id) ? ', from below' : ''}` })))))); peek.ontoggle = () => { state.peek = peek.open; };
    const top = box.parentElement.scrollTop;
    box.replaceChildren(el('section', {}, el('p', { className: 'big', textContent: many(total(), 'piece') }),
      state.from !== stamp() ? el('p', { className: 'stale', textContent: 'The model or settings changed. Make the puzzle again to update.' }) : null,
      el('dl', { className: 'facts' }, ...[['Difficulty', level(total())], ['Layers', z.layers], ['Jigsaw knobs', z.notes.knobs], ['Pegs', z.notes.pegs], ['Finished size', `${z.size.map((v) => Math.round(v)).join(' × ')} mm`], ...(beds ? [['Print plates', beds.count]] : [])].flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])),
      el('p', { className: 'hint', textContent: `Checked: there is an order in which every piece goes in, and no two pieces overlap.${filled ? ' The hollow inside was filled.' : ''}` }),
      loose ? el('p', { className: 'hint', textContent: `${many(loose, 'piece has', 'pieces have')} no room for a knob or peg, so ${loose === 1 ? 'it rests' : 'they rest'} in place. A dab of glue helps.` }) : null,
      small ? el('p', { className: 'hint', textContent: `${many(small, 'piece is', 'pieces are')} smaller than 15 mm. A bigger size makes them easier to hold.` }) : null,
      big.length ? el('p', { className: 'warn', textContent: `${many(big.length, 'piece is', 'pieces are')} too big for this printer. Choose more pieces or a smaller size.` }) : null,
      el('button', { className: 'primary', textContent: 'Download the puzzle (.zip)', onclick: everything }),
      beds ? el('button', { className: 'bricky', textContent: beds.count === 1 ? 'All pieces on one plate (.stl)' : `All pieces on ${beds.count} plates (.zip)`, onclick: printPlates }) : null,
      el('button', { textContent: 'Solution only (.html)', onclick: async () => { stop(); const h = await working('Drawing the solution…', answer); if (h) download(new Blob([h], { type: 'text/html' }), `${slug(state.name)}-puzzle-solution.html`); } }),
      el('p', { className: 'hint', textContent: 'Small parts: not for young children.' })),
    el('section', {}, el('h2', { textContent: 'Pieces' }), el('ul', { className: 'list' }, ...z.pieces.map((p) => el('li', { className: `piece ${state.picked === p.id ? 'on' : ''}` },
      el('button', { className: 'name', onclick: () => pick(p.id) }, el('span', { className: 'num', style: `background:${state.colors[p.id]}`, textContent: p.id }), el('span', {}, `Piece ${p.id}`, el('span', { className: 'meta', textContent: `${p.pose.size.map((v) => Math.round(v)).join(' × ')} mm` }))),
      el('button', { className: 'plain', textContent: 'STL', 'aria-label': `Download piece ${p.id} as STL`, onclick: () => download(pieceSTL(p), file(p)) }))))),
    el('section', {}, peek)); box.parentElement.scrollTop = top;
  }
  function pick(id) { if (!state.puzzle || state.playing) return; state.picked = state.picked === id ? null : id; changed(); document.querySelector('#puzzle-results .piece.on')?.scrollIntoView({ block: 'nearest' }); }

  $('puzzle-pieces').oninput = (e) => { state.pieces = +e.target.value; $('puzzle-pieces-text').textContent = `about ${state.pieces}, ${level(state.pieces)}`; }; $('puzzle-pieces').onchange = render;
  $('puzzle-size').onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 40 && v <= 1000) state.size = v; else toast('The finished size must be between 40 and 1000 mm.', true); render(); };
  $('puzzle-gap').oninput = (e) => { state.gap = +e.target.value; $('puzzle-gap-text').textContent = `${state.gap.toFixed(2)} mm`; }; $('puzzle-gap').onchange = render;
  $('puzzle-fill').onchange = (e) => { state.fill = e.target.checked; render(); };
  $('puzzle-shuffle').onclick = () => { state.seed++; build(); }; $('puzzle-make').onclick = build; $('puzzle-play').onclick = play; $('puzzle-step').oninput = (e) => { stop(); setStep(+e.target.value); };
  for (const [k, label] of printer.list) $('puzzle-printer').append(el('option', { value: k, textContent: label }));
  const refit = () => { changed(); if (state.view === 'flat') viewport.view('iso'); };
  $('puzzle-printer').onchange = (e) => { printer.choose(e.target.value); refit(); };
  ['x', 'y', 'z'].forEach((a, i) => { $(`puzzle-bed-${a}`).onchange = (e) => { const v = parseFloat(e.target.value); if (v >= 50 && v <= 2000) printer.resize(i, v); else toast('Printer sizes must be between 50 and 2000 mm.', true); refit(); }; });
  document.querySelectorAll('[data-puzzleview]').forEach((b) => { b.onclick = () => look(b.dataset.puzzleview); });
  return { render, build, everything, pick, stop, get puzzle() { return state.puzzle; }, show() { if (state.view === 'built') { if (state.playing) show(); else setStep(state.step, state.lift); } else show(); } };
}
