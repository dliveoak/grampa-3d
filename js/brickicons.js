// Little top-down pictures of bricks for the parts list.
const NS = 'http://www.w3.org/2000/svg';
export const sizeLabel = (size) => size.replace('x', ' × ');
export function brickArea(size, color) {
  const [d, w] = size.split('x').map(Number), s = 8, svg = document.createElementNS(NS, 'svg'), add = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); };
  svg.setAttribute('viewBox', `-1 -1 ${w * s + 2} ${d * s + 2}`); svg.setAttribute('width', w * s + 2); svg.setAttribute('height', d * s + 2); svg.setAttribute('aria-hidden', 'true');
  add('rect', { width: w * s, height: d * s, rx: 1, fill: color, stroke: '#16211e', 'stroke-width': 0.8 });
  for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) add('circle', { cx: (x + 0.5) * s, cy: (y + 0.5) * s, r: 2.4, fill: '#fff', 'fill-opacity': 0.3, stroke: '#16211e', 'stroke-width': 0.5 });
  return svg;
}
