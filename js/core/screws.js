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
