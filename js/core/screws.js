// Every screw, bearing and robot kit measurement used by the site, in mm, with where it came from.
// Checked 24 December 2026.
const IN = 25.4;

// thread: outside of the thread. close: close-fit clearance hole. head, headHigh: socket head cap screw.
// nut: across the flats. nutHigh: the thickest common nut, so any of them fits below the surface.
// insert, insertLong: hole and length for a brass heat-set insert.
//   Holes, metric:   ISO 273 close fit (albanycountyfasteners.com clearance hole chart)
//   Holes, inch:     sendcutsend.com and AndyMark's FRC structure standards (#10: 0.196 in close)
//   Heads:           ISO 4762 for metric; ASME B18.3 for inch (fastenere.com chart)
//   Nuts, metric:    DIN 934 (westfieldfasteners.co.uk); M5 uses the taller ISO 4032 nut
//   Nuts, inch:      machine screw nuts for #8 and #10 (albanycountyfasteners.com), full nut for 1/4 (amesweb.info)
//   Inserts:         xometry.com/standard-inserts
export const SCREWS = {
  M3: { label: 'M3', thread: 3, close: 3.2, head: 5.5, headHigh: 3, nut: 5.5, nutHigh: 2.4, insert: 4, insertLong: 4.8, lengths: [6, 8, 10, 12, 14, 16, 20, 25, 30] },
  M4: { label: 'M4', thread: 4, close: 4.3, head: 7, headHigh: 4, nut: 7, nutHigh: 3.2, insert: 5.6, insertLong: 8, lengths: [8, 10, 12, 16, 20, 25, 30] },
  M5: { label: 'M5', thread: 5, close: 5.3, head: 8.5, headHigh: 5, nut: 8, nutHigh: 4.7, insert: 6.4, insertLong: 9.5, lengths: [8, 10, 12, 16, 20, 25, 30, 35, 40] },
  no8: { label: '#8-32', inch: true, thread: 0.164 * IN, close: 0.169 * IN, head: 0.27 * IN, headHigh: 0.164 * IN, nut: 11 / 32 * IN, nutHigh: IN / 8, insert: 0.206 * IN, insertLong: 0.312 * IN, lengths: [3 / 8, 1 / 2, 5 / 8, 3 / 4, 1, 1.25, 1.5].map((x) => x * IN) },
  no10: { label: '#10-32', inch: true, thread: 0.19 * IN, close: 0.196 * IN, head: 0.312 * IN, headHigh: 0.19 * IN, nut: 3 / 8 * IN, nutHigh: IN / 8, insert: 0.246 * IN, insertLong: 0.375 * IN, lengths: [3 / 8, 1 / 2, 5 / 8, 3 / 4, 1, 1.25, 1.5].map((x) => x * IN) },
  quarter: { label: '1/4-20', inch: true, thread: 0.25 * IN, close: 0.257 * IN, head: 0.375 * IN, headHigh: 0.25 * IN, nut: 7 / 16 * IN, nutHigh: 0.226 * IN, insert: 0.316 * IN, insertLong: 0.5 * IN, lengths: [1 / 2, 5 / 8, 3 / 4, 1, 1.25, 1.5, 1.75, 2].map((x) => x * IN) },
};
// "12 mm", or "1 1/4 in" for inch screws.
export function lengthName(size, mm) {
  if (!SCREWS[size].inch) return `${mm} mm`;
  const eighths = Math.round(mm / IN * 8), whole = Math.floor(eighths / 8); let a = eighths % 8, b = 8;
  while (a && a % 2 === 0) { a /= 2; b /= 2; }
  return `${[whole || '', a ? `${a}/${b}` : ''].filter(Boolean).join(' ')} in`;
}

// Round seats for common robot bearings.
//   goBILDA 14 mm:   drawing of the 1123 series pattern plate (gobilda.com)
//   REV 9 mm:        REV DUO documentation, "9mm bearing seat"
//   FRC 1.125 in:    REV ION system standards and AndyMark's FRC structure standards
export const BEARINGS = { go14: { label: '14 mm bearing (goBILDA)', d: 14 }, rev9: { label: '9 mm bearing (REV DUO)', d: 9 }, frc: { label: '1.125 in bearing (FRC 1/2 in hex)', d: 1.125 * IN } };

const grid = (cols, rows, step, d) => Array.from({ length: cols * rows }, (_, i) => ({ x: (i % cols - (cols - 1) / 2) * step, y: (Math.floor(i / cols) - (rows - 1) / 2) * step, d }));
// Seats in rows and columns, then every screw hole that stays clear of them.
const around = (seats, holes) => [...seats, ...holes.filter((h) => seats.every((s) => Math.hypot(s.x - h.x, s.y - h.y) > (s.d + h.d) / 2 + 1))];

// Layouts that line up with each kit. holes(cols, rows) gives [{ x, y, d }], centred on 0,0.
//   goBILDA:  8 mm grid, 14 mm bearing holes every 24 mm (1123 series drawing). Its slots are patented and left out.
//   REV DUO:  brackets have M3 holes 8 mm apart. The motion pattern puts M3 holes on an 8 mm triangular
//             lattice with a 9 mm bearing seat every 16 mm (docs.revrobotics.com, Introduction to Structure).
//   FRC tube: #10 holes on a 1/2 in grid (AndyMark, REV ION system standards).
//   REV ION:  columns of three #10 holes 1/2 in apart, every 2 in, with a bore midway (MAX Pattern Plate drawing).
//             The plate's splined bore is replaced by a plain bearing seat.
export const PATTERNS = {
  goGrid: { group: 'FTC', label: 'goBILDA grid (M4)', screw: 'M4', cols: 6, rows: 3, count: ['Holes across', 'Holes up'], holes: (c, r) => grid(c, r, 8, SCREWS.M4.close) },
  goBearing: { group: 'FTC', label: 'goBILDA with bearings', screw: 'M4', cols: 2, rows: 1, count: ['Bearings across', 'Bearings up'], holes: (c, r) => around(grid(c, r, 24, 14), grid(c * 3 + 2, r * 3 + 2, 8, SCREWS.M4.close)) },
  revGrid: { group: 'FTC', label: 'REV DUO grid (M3)', screw: 'M3', cols: 5, rows: 2, count: ['Holes across', 'Holes up'], holes: (c, r) => grid(c, r, 8, SCREWS.M3.close) },
  revMotion: { group: 'FTC', label: 'REV DUO with bearings', screw: 'M3', cols: 2, rows: 1, single: true, count: ['Bearings across', ''], holes: (c) => around(grid(c, 1, 16, 9), [...grid(c + 1, 1, 16, SCREWS.M3.close), ...[-1, 1].flatMap((s) => grid(c * 2, 1, 8, SCREWS.M3.close).map((h) => ({ ...h, y: s * 8 * Math.sqrt(3) / 2 })))]) },
  frcGrid: { group: 'FRC', label: 'FRC tube grid (#10)', screw: 'no10', cols: 6, rows: 3, count: ['Holes across', 'Holes up'], holes: (c, r) => grid(c, r, IN / 2, SCREWS.no10.close) },
  ionBearing: { group: 'FRC', label: 'REV ION with bearings', screw: 'no10', cols: 1, rows: 1, single: true, count: ['Bearings across', ''], holes: (c) => around(grid(c, 1, 2 * IN, 1.125 * IN), [-1, 0, 1].flatMap((k) => grid(c + 1, 1, 2 * IN, SCREWS.no10.close).map((h) => ({ ...h, y: k * IN / 2 })))) },
};

// FRC motors. circle: across the bolt circle. angles: where the screw holes are, in degrees, with the motor facing you
// and the wires as in the drawing. deep: how far a screw may go in. pilot, pilotHigh: the round boss on the face
// (0 high: no boss, just room for the shaft). body: diameter. reach: furthest point from the shaft, bumps included, wires not.
// thick, height: default size of the printed mount. square: half the spacing of a flat mount's corner holes.
//   NEO V1.1:    drawing REV-21-1650-V1.1-DR     NEO 2.0:  drawing REV-21-1653-DR
//   NEO Vortex:  drawing REV-21-1652-REV-11-2159-DR, with a SPARK Flex; docs.revrobotics.com for the Solo Adapter
//   NEO 550:     drawing REV-21-1651-DR (all four on revrobotics.com)
//   Kraken:      docs.wcproducts.com, "Physical Specifications" and "Mounting" pages for the X60 and X44
const every30 = Array.from({ length: 12 }, (_, i) => i * 30).filter((a) => a !== 270), six = [0, 45, 135, 180, 225, 315];
export const MOTORS = {
  neo: { label: 'NEO V1.1', screw: 'no10', circle: 2 * IN, angles: [0, 45, 90, 135, 180, 225, 270], deep: 5.5, pilot: 0.75 * IN, pilotHigh: 3.5, body: 60, reach: 30, thick: 8, height: 1.75 * IN, square: 2.5 * IN / 2 },
  neo2: { label: 'NEO 2.0', screw: 'no10', circle: 2 * IN, angles: six, deep: 9.5, pilot: 0.75 * IN, pilotHigh: 3.5, body: 60, reach: 30, thick: 8, height: 1.75 * IN, square: 2.5 * IN / 2 },
  vortex: { label: 'NEO Vortex', screw: 'no10', circle: 2 * IN, angles: six, deep: 6.3, pilot: 0.75 * IN, pilotHigh: 0, body: 60, reach: 30, thick: 8, height: 1.75 * IN, square: 2.5 * IN / 2 },
  neo550: { label: 'NEO 550', screw: 'M3', circle: 25, angles: [0, 90, 180, 270], deep: 4.75, pilot: 13, pilotHigh: 4.5, body: 35, reach: 17.5, thick: 6, height: 1.25 * IN, square: 1.5 * IN / 2 },
  x60: { label: 'Kraken X60', screw: 'no10', circle: 2 * IN, angles: every30, deep: 6.35, pilot: 0.75 * IN, pilotHigh: 0.1875 * IN, body: 60, reach: 33.5, thick: 8, height: 1.75 * IN, square: 2.5 * IN / 2 },
  x44: { label: 'Kraken X44', screw: 'no10', circle: 1.375 * IN, angles: every30, deep: 6.35, pilot: 0.75 * IN, pilotHigh: 0.1875 * IN, body: 44, reach: 25.4, thick: 8, height: 1.5 * IN, square: IN },
};
for (const m of Object.values(MOTORS)) m.holes = () => [{ x: 0, y: 0, d: m.pilot }, ...m.angles.map((a) => ({ x: m.circle / 2 * Math.cos(a * Math.PI / 180), y: m.circle / 2 * Math.sin(a * Math.PI / 180), d: SCREWS[m.screw].close }))];
// The longest common screw that holds through `thick` mm without bottoming out in the motor.
export function screwFor(id, thick) {
  const m = MOTORS[id], s = SCREWS[m.screw], long = s.lengths.filter((l) => l - thick <= m.deep - 0.3 && l - thick >= s.thread * 0.6).at(-1);
  return long ? { long, into: long - thick } : null;
}
for (const [id, m] of Object.entries(MOTORS)) PATTERNS[`motor-${id}`] = { group: 'Motors', label: m.label, screw: m.screw, cols: 1, rows: 1, fixed: true, count: ['', ''], holes: m.holes, note: `Screws can go ${m.deep} mm into this motor at most. Add the thickness of your plate to get the longest safe length.` };
