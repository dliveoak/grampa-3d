// Printable mounts for FRC motors. Sizes come from MOTORS in screws.js.
import { SCREWS, MOTORS, screwFor, lengthName } from './screws.js';

const HALF = 12.7, RIB = 5, CORNER = 2, FOOT_FIRST = 8;   // hole spacing, rib thickness, inside corner, first foot hole above the plate

// The motor's shaft is at x = 0, y = 0, and the motor plate lies flat on the bed.
// foot: adds a base that bolts to a tube, `height` below the shaft. Without it, a square plate with corner holes.
export function buildMount({ Manifold, CrossSection }, id, { thick: t, height, room, foot }) {
  const m = MOTORS[id], tube = SCREWS.no10.close + room;
  if (!(t >= 3 && t <= 25)) throw new Error('The thickness must be between 3 and 25 mm.');
  if (!(room >= 0 && room <= 1)) throw new Error('The extra hole width must be between 0 and 1 mm.');
  const hole = (d) => { const n = Math.min(128, Math.max(32, Math.ceil(d * 4))); return CrossSection.circle(d / 2 / Math.cos(Math.PI / n), n); };
  const motor = CrossSection.union(m.holes().map((h) => hole(h.d + room).translate(h.x, h.y))), through = (cs) => cs.extrude(t + 2).translate(0, 0, -1);
  if (!foot) {
    const s = m.square, disc = CrossSection.circle(7, 48), at = [[-s, -s], [s, -s], [s, s], [-s, s]];
    return CrossSection.hull(at.map((p) => disc.translate(p))).extrude(t).subtract(through(CrossSection.union([motor, ...at.map((p) => hole(tube).translate(p))])));
  }
  const least = Math.ceil((m.reach + CORNER + 0.5 + t) * 10) / 10;
  if (!(height >= least && height <= 200)) throw new Error(`For this motor and thickness, the shaft height must be between ${least} and 200 mm.`);
  const R = Math.max(m.circle / 2 + SCREWS[m.screw].close / 2 + 5, m.body / 2 + 1), base = -height, top = t + FOOT_FIRST + HALF + 7, floor = base + t;
  const box = (x0, x1, y0, y1, z0, z1) => Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate(x0, y0, z0);
  const face = CrossSection.hull([CrossSection.circle(R, 128), CrossSection.square([2 * R, t]).translate(-R, base)]).extrude(t);
  // Shapes drawn as (y, z) and stretched along x.
  const along = (points, x0, x1) => CrossSection.ofPolygons([points], 'NonZero').extrude(x1 - x0).rotate([90, 0, 90]).translate(x0, 0, 0);
  // Ribs at both ends, kept clear of the motor so it can go on either side of the plate.
  const inner = R - RIB, clear = m.reach + 1, rise = Math.min(top - t, height - t - Math.sqrt(Math.max(0, clear * clear - inner * inner)));
  const rib = (x) => along([[floor - 1, t - 1], [floor + rise, t - 1], [floor + rise, t], [floor, top], [floor - 1, top]], x, x + RIB);
  const corner = along([[floor - 1, t - 1], [floor + CORNER, t - 1], [floor + CORNER, t], [floor, t + CORNER], [floor - 1, t + CORNER]], -R, R);
  const cols = Math.floor((2 * inner - 9) / HALF) + 1, tools = [through(motor)];
  for (let c = 0; c < cols; c++) for (const z of [t + FOOT_FIRST, t + FOOT_FIRST + HALF]) tools.push(hole(tube).extrude(t + 2).rotate([90, 0, 0]).translate((c - (cols - 1) / 2) * HALF, floor + 1, z));
  return Manifold.union([face, box(-R, R, base, floor, 0, top), rib(-R), rib(R - RIB), corner]).subtract(Manifold.union(tools));
}

export function mountNote(id, { thick }) {
  const m = MOTORS[id], s = SCREWS[m.screw], fit = screwFor(id, thick);
  return [
    fit ? `Motor screws: ${s.label} × ${lengthName(m.screw, fit.long)}. They go ${fit.into.toFixed(1)} mm into the motor.` : `No common ${s.label} screw suits this thickness. Try ${m.thick} mm.`,
    `Never go more than ${m.deep} mm in: a longer screw can damage the motor.`,
    'Print it as it stands, without supports. Printed mounts are for light loads and trying things out.',
  ].join(' ');
}
