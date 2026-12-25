// The puzzle's solution, as one self-contained web page that prints well.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// pictures: one data URL per step; plates: one per print plate; cover: the finished puzzle.
export function solution(puzzle, name, { cover, pictures, plates, colors }) {
  const steps = puzzle.order.map((id, i) => `<section class="step"><h3><i style="background:${colors[id]}"></i>${i + 1}. Piece ${id}</h3><img src="${pictures[i]}" alt="Piece ${id} going into place">${puzzle.below.includes(id) ? '<p class="note">Lift the model and push this one on from below.</p>' : ''}</section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}: solution</title><style>
body{font:16px/1.45 "Barlow","Segoe UI",system-ui,sans-serif;color:#16211e;margin:0;background:#fff}main{max-width:1000px;margin:auto;padding:24px 16px}h1{font-size:34px;margin:0 0 4px}h2{color:#1d5b4f;margin:28px 0 8px}.cover{text-align:center}.cover img{max-width:100%;border-radius:8px}
.steps,.plates{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:18px}.step{break-inside:avoid}.step h3{margin:0 0 6px;font-size:19px;display:flex;align-items:center;gap:8px}.step i{width:16px;height:16px;border-radius:4px;border:1px solid #16211e}.step img,.plates img{width:100%;border-radius:6px;display:block}
.plates figure{margin:0;break-inside:avoid}.note{background:#fbe9b7;border:1px solid #d9a514;border-radius:4px;padding:6px 10px;margin:8px 0 0}.small{color:#54625d;font-size:14px}@media print{main{padding:0}.cover{break-after:page}}</style></head><body><main>
<div class="cover"><h1>${esc(name)}</h1><p>${puzzle.pieces.length} pieces. Finished size ${puzzle.size.map((v) => Math.round(v)).join(' × ')} mm.</p><img src="${cover}" alt="The finished puzzle"><p><b>Careful:</b> the answer starts on the next page.</p></div>
<h2>Which piece is which</h2><p>The pieces as they come off the printer, seen from above. The front of the plate is at the bottom.</p><div class="plates">${plates.map((p, i) => `<figure><img src="${p}" alt="Plate ${i + 1}"><figcaption>Plate ${i + 1}</figcaption></figure>`).join('')}</div>
<h2>Putting it together</h2><p>Every piece goes straight down into place${puzzle.below.length ? ', unless its step says otherwise' : ''}. The colors only match your print if you printed them that way.</p><div class="steps">${steps}</div>
<p class="small">Made with Grampa 3D.</p></main></body></html>`;
}
