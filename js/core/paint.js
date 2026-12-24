// Colour schemes, used when a model is rebuilt from bricks. Each takes a point in the model's own drawing
// coordinates (x, y, z as in the file that builds it) and names a colour.
const C = { red: '#c8281e', dark: '#7a1712', orange: '#e8792b', yellow: '#f3c12c', lime: '#9ccb3b', green: '#3f8f46', forest: '#2d5f3a', aqua: '#7cc3bd', sky: '#63a9dc', blue: '#2a63b0', navy: '#22365e', purple: '#7e4fa0', pink: '#ee9fc0', white: '#f4f4ef', cream: '#eadcb6', tan: '#d3b27c', brown: '#7b4a2b', cocoa: '#54321f', skin: '#f0bd92', light: '#b4bcc2', grey: '#7d868d', black: '#25292c', glass: '#2f4552' };
// The closest everyday name for a colour, for file names and parts lists.
const NAMES = { red: C.red, 'dark red': C.dark, orange: C.orange, yellow: C.yellow, lime: C.lime, green: C.green, 'dark green': C.forest, aqua: C.aqua, 'light blue': C.sky, blue: C.blue, navy: C.navy, purple: C.purple, pink: C.pink, white: C.white, cream: C.cream, tan: C.tan, brown: C.brown, 'dark brown': C.cocoa, peach: C.skin, 'light gray': C.light, gray: C.grey, black: C.black, 'smoky blue': C.glass };
export function colorName(hex) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), a = rgb(hex); let best = null;
  for (const [name, h] of Object.entries(NAMES)) { const b = rgb(h), d = 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2; if (!best || d < best.d) best = { name, d }; }
  return best.name;
}
const near = (x, y, z, a, b, c, r) => Math.hypot(x - a, y - b, z - c) < r;

const SCHEMES = {
  gnome: (x, y, z) => { const X = Math.abs(x); return z > 66 ? C.red : y < -5 && X < 14 - (58 - z) * 0.25 && z > 27 && z < 58 ? C.white : z > 47 && X < 18 ? C.skin : X > 15 && y < -14 && z > 27 && z < 42 ? C.skin : z < 13 ? C.cocoa : z < 28.5 && z > 21 ? (X < 6 && y < -16 ? C.yellow : C.black) : C.blue; },
  astronaut: (x, y, z) => { const X = Math.abs(x); return near(x, y, z, 0, -11, 81, 13) && y < -9 ? C.orange : z < 12 ? C.grey : y > 13 && z > 28 && z < 68 && X < 15 ? C.light : y < -10 && z > 37 && z < 52 && X < 10 ? C.blue : Math.abs(z - 63) < 3.5 || z > 98 ? C.light : near(x, y, z, 23, -15, 34, 8) || (x < -26 && z > 75) ? C.light : C.white; },
  dinosaur: (x, y, z) => (z < 5 ? C.forest : Math.abs(x) < 7 && y > -8 && y < 32 && z > 51 ? C.orange : y < -52 && z > 86 ? C.lime : z < 26 && Math.abs(x) < 9 && y > -10 && y < 22 ? C.yellow : C.lime),
  robot: (x, y, z) => { const X = Math.abs(x); return z > 99 ? C.red : y < -11 && z > 78 && z < 92 && X > 2 && X < 14 ? C.yellow : y < -11 && z > 71 && z < 79 && X < 10 ? C.black : z > 70 ? (X > 18 ? C.red : C.light) : y < -11 && X < 15 && z > 40 && z < 60 ? (z < 48 ? C.red : z < 58 && X < 11 ? C.yellow : C.navy) : X > 21 ? (z > 49 ? C.red : z < 28 ? C.red : C.grey) : z < 9 ? C.red : z < 25 ? C.grey : z > 62 ? C.grey : C.sky; },
  rocket: (x, y, z) => { const r = Math.hypot(x, y); return z > 80 ? C.red : r > 17.5 && !(y < -14 && Math.abs(x) < 7) ? C.red : y < -12 && (near(x, 0, z, 0, 0, 56, 6) || near(x, 0, z, 0, 0, 38, 5)) ? C.sky : z < 15 ? C.grey : Math.abs(z - 66) < 4 || Math.abs(z - 26) < 4 ? C.red : C.white; },
  cat: (x, y, z) => { const X = Math.abs(x); return Math.abs(z - 53) < 3 && Math.hypot(x, y) < 17 ? C.red : y < -16 && z > 68 && z < 76 && X > 4 && X < 12 ? C.green : y < -15 && z > 58 && z < 67 && X < 9 ? C.white : z < 7 && y < -13 && X < 14 ? C.white : y < -6 && X < 7 && z > 22 && z < 48 ? C.cream : z > 88 ? C.brown : (y > -4 && Math.floor(z / 8) % 3 === 0) ? C.brown : C.orange; },
  bear: (x, y, z) => { const X = Math.abs(x); return y < -14 && X < 17 && z > 47 && z < 58 ? C.red : y < -24 && X < 5 && z > 70 && z < 77 ? C.black : y < -15 && X > 5 && X < 12 && z > 75 && z < 82 ? C.black : y < -16 && X < 11 && z > 60 && z < 77 ? C.tan : y < -38 ? C.tan : y < -8 && X < 14 && z > 14 && z < 48 ? C.tan : C.brown; },
  owl: (x, y, z) => { const X = Math.abs(x); return z < 11.5 ? C.cocoa : z < 17 && y < -8 ? C.orange : y < -15 && z > 60 && z < 71 && X < 4 ? C.orange : y < -15 && Math.hypot(X - 11, z - 74) < 5 ? C.black : y < -13 && Math.hypot(X - 11, z - 74) < 12 ? C.yellow : y < -8 && X < 18 && z < 60 ? C.cream : X > 21 ? C.cocoa : C.brown; },
  elephant: (x, y, z) => { const X = Math.abs(x); return y < -40 && X > 6 && X < 15 && z > 40 && z < 56 ? C.white : X > 14 && y < -12 && y > -38 && z > 44 && z < 80 && X < 38 && y < -22 ? C.pink : y < -38 && X > 8 && z > 63 && z < 71 ? C.black : z < 5 ? C.white : C.light; },
  octopus: (x, y, z) => { const X = Math.abs(x); return y < -25 && Math.hypot(X - 11, z - 58) < 5 ? C.black : y < -17 && Math.hypot(X - 11.5, z - 58) < 9 ? C.white : z < 8 && Math.hypot(x, y) > 14 ? C.pink : C.purple; },
  duck: (x, y, z) => { const X = Math.abs(x); return y < -32 && z > 62 && z < 78 && X < 13 ? C.orange : y < -28 && z > 77 && z < 86 && X > 6 ? C.black : C.yellow; },
  snowman: (x, y, z) => { const X = Math.abs(x), r = Math.hypot(x, y); return z > 90 && z < 95 && r < 14 ? C.red : z > 86 ? C.black : z > 72 && z < 80 && y < -13 ? C.orange : (y < -10 && ((z > 79 && X > 3 && X < 8) || (z > 70 && z < 73))) ? C.black : (Math.abs(z - 67) < 5 || (x > 4 && x < 15 && y < -12 && z > 43 && z < 67)) ? C.red : X > 18 && z > 54 ? C.brown : y < -14 && X < 3 && z > 41 && z < 62 ? C.black : C.white; },
  dragon: (x, y, z) => { const X = Math.abs(x); return z > 90 && X > 4 ? C.cream : y < -15 && z > 83 && z < 91 && X > 4 ? C.yellow : y < -10 && X < 11 && z > 12 && z < 52 ? C.yellow : X > 16 && z > 44 && y > 5 ? C.orange : y > 14 && X < 3 && z > 18 && z < 74 ? C.orange : z < 8 && y < -20 && X > 9 ? C.cream : C.red; },
  unicorn: (x, y, z) => { const X = Math.abs(x); return z > 95 && y < -33 && X < 5 ? C.yellow : z < 9 ? C.purple : y > 33 ? (z > 45 ? C.pink : z > 30 ? C.purple : C.sky) : y > -26 && y < -2 && z > 62 && X < 7 && y > -50 + (105 - z) * 0.75 ? (z > 88 ? C.pink : z > 74 ? C.purple : C.sky) : y < -45 ? C.pink : y < -32 && X > 5 && z > 85 && z < 91 ? C.black : C.white; },
  castle: (x, y, z) => { const t = Math.hypot(Math.abs(x) - 40, Math.abs(y) - 40), k = Math.hypot(x, y - 8); return z < 6 ? C.green : (z > 80 && t < 9) || (z > 92 && k < 12) ? C.yellow : z > 55 && t < 16 ? C.blue : z > 73 && k < 12 ? C.blue : y < -43 && Math.abs(x) < 8 && z < 27 ? C.brown : z < 10 ? C.grey : C.light; },
  ship: (x, y, z) => { const X = Math.abs(x); return z > 101 && x > 1.5 ? C.black : z > 91 && z < 100 && Math.abs(y - 12) < 7 ? C.brown : z > 42 && y < 26 && X > 2.6 ? C.white : z > 42 && y < 26 ? C.brown : y > 28 && z > 46 ? C.yellow : X > 17 && Math.abs(z - 27) < 3 ? C.black : z < 10 ? C.grey : Math.abs(z - 34) < 4 ? C.red : C.brown; },
  train: (x, y, z) => { const X = Math.abs(x); return y > 20 && z > 65 ? C.red : y > 26 && z > 20 ? C.green : z > 73 && y < -28 ? C.yellow : z > 51 && y < -52 ? C.yellow : z > 51 && y > -40 ? C.yellow : z > 50 ? C.black : y < -46 && z < 26 ? C.red : X > 12 && z < 29 ? (X > 19 ? C.light : C.red) : y < -34 && z > 20 ? C.black : z < 22 ? C.black : Math.abs(y + 12) < 3 || Math.abs(y - 6) < 3 ? C.yellow : C.green; },
  ufo: (x, y, z) => { const r = Math.hypot(x, y), X = Math.abs(x); return z > 55.5 && r < 23 ? (y < -9 && Math.hypot(X - 8, z - 82) < 7 ? C.black : z > 97 ? C.pink : C.lime) : z < 5 ? C.grey : z > 44 && r > 34 && r < 43 ? C.yellow : z > 49 ? C.sky : z < 28 ? C.grey : z > 37 && z < 45 && r > 42 ? C.purple : C.light; },
};

// Where each figure's drawing coordinates sit in the finished model: centre x, centre y, lowest z, height.
export const FRAMES = {
  gnome: [0, -3.543, 0, 104.4], astronaut: [-1.637, 1.855, 0, 106.365], dinosaur: [2.717, 10.992, 0, 104.925], robot: [0, -3.35, 0, 106.6], rocket: [0, 0, 0, 104], cat: [5.185, 1.556, 0, 96.039], bear: [0, -11.301, 0.004, 99.796],
  owl: [0, 0.269, 0, 102.233], elephant: [0, -12.584, 0, 83.202], octopus: [0, 0, 0, 100.998], duck: [0, -1.481, 0.002, 99.998], snowman: [0, -0.004, 0, 108], dragon: [0, 2.748, 0, 101.985], unicorn: [0, 0.206, 0, 114.122], castle: [0, 0, 0, 101], ship: [0, -6.547, 0, 111], train: [0, -1.25, 0, 81], ufo: [0, 0, 0, 104.5],
};
const figure = (kind) => ({ height }) => { const [cx, cy, z0, tall] = FRAMES[kind], k = tall / height, f = SCHEMES[kind]; return (x, y, z) => f(x * k + cx, y * k + cy, z * k + z0); };

export const PAINT = {
  ...Object.fromEntries(Object.keys(SCHEMES).map((k) => [k, figure(k)])),
  falcon: ({ length, width, height }) => (x, y, z) => {
    x *= 460 / length; y *= 178 / width; z *= 118 / height; const X = Math.abs(x), Y = Math.abs(y);
    return z > 106 ? C.white : z > 69 && x > -118 && x < 74 ? C.glass : X > 219 && z < 21 ? C.light : x > 212 && z > 21 && z < 46 ? (Y > 50 ? C.yellow : C.light) : x < -214 && Y > 50 && z > 28 && z < 52 ? C.red : C.aqua;
  },
  rcbody: ({ length, width, height }) => (x, y, z) => {
    x *= 440 / length; y *= 196 / width; z *= 126 / height; const Y = Math.abs(y);
    return x < -186 && z > 92 ? C.black : z > 84 && z < 116 && x > -150 && x < 76 ? C.glass : x > 210 && Y > 30 && z > 18 && z < 34 ? C.yellow : x > 210 && z < 34 ? C.black : x < -212 && Y > 36 && z > 40 && z < 58 ? C.yellow : Y < 14 ? C.white : C.red;
  },
};
