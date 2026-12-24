// The building instructions, as one self-contained web page that prints well.
import { PITCH } from './bricks.js';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const label = (size) => size.replace('x', ' × ');

// A brick seen from above.
function icon(size, color) {
  const [d, w] = size.split('x').map(Number), s = 9; let o = `<svg class="ic" width="${w * s + 2}" height="${d * s + 2}" viewBox="-1 -1 ${w * s + 2} ${d * s + 2}"><rect width="${w * s}" height="${d * s}" rx="1" fill="${color}" stroke="#222" stroke-width=".8"/>`;
  for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) o += `<circle cx="${(x + 0.5) * s}" cy="${(y + 0.5) * s}" r="2.700" fill="#fff" fill-opacity=".28" stroke="#222" stroke-width=".5"/>`;
  return o + '</svg>';
}
// One layer from above: earlier layers in grey, this layer in colour. Front is at the bottom.
function plan(set, z) {
  const s = 14, W = set.nx * s, H = set.ny * s, at = (b) => `x="${b.x * s}" y="${H - (b.y + b.d) * s}" width="${b.w * s}" height="${b.d * s}"`;
  let o = `<svg class="plan" viewBox="-8 -8 ${W + 16} ${H + 26}" style="max-width:${Math.min(620, W + 16)}px" role="img" aria-label="Layer ${z + 1} from above"><path d="${Array.from({ length: set.nx + 1 }, (_, i) => `M${i * s} 0V${H}`).join('')}${Array.from({ length: set.ny + 1 }, (_, i) => `M0 ${i * s}H${W}`).join('')}" stroke="#e3e7e5" stroke-width=".7"/>`;
  for (const b of set.bricks) if (b.z === z - 1) o += `<rect ${at(b)} fill="#d4dad7" stroke="#aeb7b3" stroke-width=".7"/>`;
  for (const b of set.bricks) if (b.z === z) {
    o += `<rect ${at(b)} rx="1.500" fill="${set.colors[b.color]}" stroke="#1b1f1e" stroke-width="1.500"${b.joins > b.z ? ' stroke-dasharray="4 2"' : ''}/>`;
    for (let y = 0; y < b.d; y++) for (let x = 0; x < b.w; x++) o += `<circle cx="${(b.x + x + 0.5) * s}" cy="${H - (b.y + y + 0.5) * s}" r="4" fill="#fff" fill-opacity=".25" stroke="#1b1f1e" stroke-opacity=".6" stroke-width=".6"/>`;
  }
  return `${o}<text x="${W / 2}" y="${H + 14}" text-anchor="middle" font-size="11" fill="#54625d">front</text></svg>`;
}
export function tally(bricks) {
  const m = new Map(); for (const b of bricks) { const k = `${Math.min(b.w, b.d)}x${Math.max(b.w, b.d)}|${b.color}`; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].map(([k, count]) => { const [size, color] = k.split('|'); return { size, color: +color, count }; }).sort((a, b) => a.color - b.color || b.size.localeCompare(a.size));
}
export function looseNote(bricks, z) {
  const free = bricks.filter((b) => b.z === z && b.joins > z); if (!free.length) return '';
  const last = Math.max(...free.map((b) => b.joins)) + 1;
  return `${free.length === 1 ? '1 brick' : `${free.length} bricks`} with a dashed edge ${free.length === 1 ? 'does' : 'do'} not touch the main build yet. Stack ${free.length === 1 ? 'it' : 'them'} on the table beside it; everything is joined by layer ${last}.`;
}

// pictures: one data URL per layer, plus the finished set as `cover`.
export function booklet(set, name, { cover, pictures }) {
  const list = (parts) => `<ul class="parts">${parts.map((p) => `<li>${icon(p.size, set.colors[p.color])}<b>${p.count}×</b> ${label(p.size)}</li>`).join('')}</ul>`;
  const steps = Array.from({ length: set.nz }, (_, z) => { const here = set.bricks.filter((b) => b.z === z), note = looseNote(set.bricks, z);
    return here.length ? `<section class="step"><h2>${z + 1}</h2><div class="cols"><div>${pictures[z] ? `<img src="${pictures[z]}" alt="The set after layer ${z + 1}">` : ''}</div><div>${plan(set, z)}</div></div>${list(tally(here))}${note ? `<p class="note">${note}</p>` : ''}</section>` : ''; }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}: building instructions</title><style>
body{font:16px/1.45 "Barlow","Segoe UI",system-ui,sans-serif;color:#16211e;margin:0;background:#fff}main{max-width:1000px;margin:auto;padding:24px 16px}h1{font-size:34px;margin:0 0 4px}.cover{text-align:center;padding-bottom:20px}.cover img{max-width:100%;border-radius:8px}
.step{border-top:2px solid #1d5b4f;padding:14px 0 18px;break-inside:avoid}.step h2{margin:0 0 6px;font-size:30px;color:#1d5b4f}.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:center}.cols img{width:100%;border-radius:6px}.plan{width:100%;height:auto;display:block;margin:auto}
.parts{list-style:none;padding:0;margin:12px 0 0;display:flex;flex-wrap:wrap;gap:8px 18px}.parts li{display:flex;align-items:center;gap:7px}.note{background:#fbe9b7;border:1px solid #d9a514;border-radius:4px;padding:8px 11px;margin:12px 0 0}.small{color:#54625d;font-size:14px}
@media(max-width:640px){.cols{grid-template-columns:1fr}}@media print{main{padding:0}.cover{break-after:page}}</style></head><body><main>
<div class="cover"><h1>${esc(name)}</h1><p>${set.bricks.length} bricks, ${set.nz} layers. Finished size ${set.size.map((v) => (v / 10).toFixed(0)).join(' × ')} cm.</p>${cover ? `<img src="${cover}" alt="The finished set">` : ''}<h3>You will need</h3>${list(set.parts)}
<p class="small">Build from the bottom up. In each drawing, grey is the layer below and colored bricks are the ones to add. Studs are ${PITCH} mm apart.</p></div>${steps}
<p class="small">Made with Grampa 3D. LEGO® is a trademark of the LEGO Group, which does not sponsor or endorse this set.</p></main></body></html>`;
}
