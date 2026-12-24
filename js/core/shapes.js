// Basic shapes. Every shape sits on the bed (z = 0), centred on the origin.
export const SHAPES = {
  box: { label: 'Box', params: { x: ['Width', 40], y: ['Depth', 40], z: ['Height', 40] },
    build: ({ Manifold }, p) => Manifold.cube([p.x, p.y, p.z], true).translate(0, 0, p.z / 2) },
  cylinder: { label: 'Cylinder', params: { d: ['Diameter', 40], h: ['Height', 40] },
    build: ({ Manifold }, p) => Manifold.cylinder(p.h, p.d / 2, p.d / 2, seg(p.d)) },
  sphere: { label: 'Sphere', params: { d: ['Diameter', 40] },
    build: ({ Manifold }, p) => Manifold.sphere(p.d / 2, seg(p.d)).translate(0, 0, p.d / 2) },
  cone: { label: 'Cone', params: { d1: ['Bottom dia.', 40], d2: ['Top dia.', 0, 0], h: ['Height', 40] },
    build: ({ Manifold }, p) => Manifold.cylinder(p.h, p.d1 / 2, p.d2 / 2, seg(Math.max(p.d1, p.d2))) },
  tube: { label: 'Tube', params: { d: ['Outer dia.', 40], i: ['Inner dia.', 30], h: ['Height', 40] },
    build: ({ Manifold }, p) => {
      if (p.i >= p.d) throw new Error('The inner diameter must be smaller than the outer diameter.');
      return Manifold.cylinder(p.h, p.d / 2, p.d / 2, seg(p.d)).subtract(Manifold.cylinder(p.h + 2, p.i / 2, p.i / 2, seg(p.d)).translate(0, 0, -1));
    } },
  ring: { label: 'Ring', params: { d: ['Diameter', 50], t: ['Thickness', 10] },
    build: ({ CrossSection }, p) => {
      if (p.t * 2 >= p.d) throw new Error('The ring is too thick for its diameter.');
      return CrossSection.circle(p.t / 2, 40).translate(p.d / 2 - p.t / 2, 0).revolve(seg(p.d)).translate(0, 0, p.t / 2);
    } },
  wedge: { label: 'Wedge', params: { x: ['Width', 40], y: ['Depth', 40], z: ['Height', 30] },
    build: ({ Manifold }, p) => Manifold.extrude([[[-p.x / 2, 0], [p.x / 2, 0], [-p.x / 2, p.z]]], p.y).rotate(90, 0, 0).translate(0, p.y / 2, 0) },
};
const seg = (d) => Math.min(128, Math.max(32, Math.round(d * 1.2) & ~3));

export function buildSketch({ CrossSection }, { points, mode, height }) {
  if (points.length < 3) throw new Error('Draw at least three points.');
  let area = 0;
  points.forEach(([x, y], i) => { const [u, v] = points[(i + 1) % points.length]; area += x * v - u * y; });
  if (Math.abs(area) < 1) throw new Error('That outline has no area.');
  const outline = CrossSection.ofPolygons([area > 0 ? points : [...points].reverse()], 'NonZero');
  if (mode === 'spin') {
    const right = outline.intersect(CrossSection.square([1e4, 2e4]).translate(0, -1e4));
    if (right.isEmpty()) throw new Error('To spin a sketch, draw it to the right of the centre line.');
    return right.revolve(96);
  }
  return outline.extrude(height);
}
