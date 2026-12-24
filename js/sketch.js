// A small outline editor: click to add corners, drag to move, double-click to remove.
const $ = (id) => document.getElementById(id), NS = 'http://www.w3.org/2000/svg';
let points = [], drag = -1;
const svg = $('sketch-svg');
const node = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const spin = () => $('sketch-mode').value === 'spin';

function draw() {
  svg.replaceChildren();
  let fine = '', bold = '';
  for (let i = -100; i <= 100; i += 5) { const d = `M${i}-100V100M-100 ${i}H100`; if (i % 50) fine += d; else bold += d; }
  svg.append(node('path', { d: fine, stroke: '#2f7365', 'stroke-width': 0.25 }), node('path', { d: bold, stroke: '#5c9a8b', 'stroke-width': 0.4 }));
  if (spin()) svg.append(node('rect', { x: -100, y: -100, width: 100, height: 200, fill: '#0f2f29', opacity: 0.6 }), node('path', { d: 'M0-100V100', stroke: '#f3c544', 'stroke-width': 0.9, 'stroke-dasharray': '4 2' }));
  if (points.length) svg.append(node('polygon', { points: points.map(([x, y]) => `${x},${-y}`).join(' '), fill: '#f3c54466', stroke: '#f3c544', 'stroke-width': 0.9, 'stroke-linejoin': 'round' }));
  points.forEach(([x, y], i) => svg.append(node('circle', { cx: x, cy: -y, r: 2.4, fill: i ? '#fff' : '#f3c544', stroke: '#143f37', 'stroke-width': 0.6, 'data-i': i, style: 'cursor:move' })));
  $('sketch-ok').disabled = points.length < 3; $('sketch-height-label').hidden = spin();
}
const at = (e) => {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const snap = (v) => Math.max(-100, Math.min(100, Math.round(v)));
  return [snap(p.x), -snap(p.y)];
};
svg.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  const hit = e.target.dataset?.i;
  if (hit !== undefined) drag = +hit; else { points.push(at(e)); drag = points.length - 1; }
  svg.setPointerCapture(e.pointerId); draw();
});
svg.addEventListener('pointermove', (e) => { if (drag >= 0) { points[drag] = at(e); draw(); } });
svg.addEventListener('pointerup', () => { drag = -1; });
svg.addEventListener('dblclick', (e) => {
  // Pointer capture hides the corner from the event target, so look for the nearest one.
  const [x, y] = at(e); let i = points.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 4);
  while (i >= 0) { points.splice(i, 1); i = points.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 1); }
  draw();
});
$('sketch-clear').onclick = () => { points = []; draw(); };
$('sketch-mode').onchange = draw;

export function openSketch() {
  points = []; draw(); const dlg = $('sketch'); dlg.returnValue = ''; dlg.showModal();
  return new Promise((resolve) => {
    let result = null;
    $('sketch-ok').onclick = () => {
      const h = parseFloat($('sketch-height').value);
      if (!spin() && !(h > 0 && h <= 1000)) { $('sketch-hint').textContent = 'Height must be between 0.5 and 1000 mm.'; return; }
      result = { points: points.map((p) => [...p]), mode: $('sketch-mode').value, height: h }; dlg.close();
    };
    dlg.addEventListener('close', () => resolve(result), { once: true });
  });
}
