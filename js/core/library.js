// Ready-made models. Each entry works like a basic shape: editable sizes plus a build function.
import { RC_PARAMS, buildRCBody } from './rcbody.js';
import { FALCON_PARAMS, buildFalcon } from './falcon.js';
import { FIGURES, buildFigure } from './figurines.js';
import { PAINT } from './paint.js';
import { fitTest } from './bricks.js';
import { MOTORS } from './screws.js';
import { buildMount, mountNote } from './motors.js';

const COLORS = { gnome: '#d9583b', astronaut: '#f2ede1', dinosaur: '#8bbf4d', robot: '#a9b4bd', rocket: '#e2572f', cat: '#e8a14b', bear: '#b98552', owl: '#c79a63', elephant: '#9fb0c4', octopus: '#c77dba', duck: '#f5cf3f', snowman: '#f4f6f7', dragon: '#d2402f', unicorn: '#f3e9f2', castle: '#b9c0c6', ship: '#a8693f', train: '#3f8f56', ufo: '#9bb8d9' };

export const MODELS = {
  falcon: { label: '1961 Ford Falcon', group: 'RC car bodies', note: '1/10 scale, 460 mm long', color: '#8cc4c0', params: FALCON_PARAMS, build: buildFalcon },
  rcbody: { label: 'RC car body', group: 'RC car bodies', note: '1/10 scale, 440 mm long', color: '#e2572f', params: RC_PARAMS, build: buildRCBody },
};
for (const [kind, label, height, group = 'Figurines'] of FIGURES)
  MODELS[kind] = { label, group, note: `${height} mm tall`, color: COLORS[kind], params: { height: ['Height', height, 30] }, build: (wasm, p) => {
    if (!(p.height >= 30 && p.height <= 2000)) throw new Error('Height must be between 30 and 2000 mm.');
    return buildFigure(wasm, kind, p);
  } };
for (const kind of Object.keys(MODELS)) MODELS[kind].paint = PAINT[kind];
for (const [id, m] of Object.entries(MOTORS))
  MODELS[`mount-${id}`] = { label: `${m.label} mount`, group: 'FRC motor mounts', note: m.pilotHigh ? 'Bolts to a tube or plate' : 'With SPARK Flex or Solo Adapter', color: '#8fa3b0', params: { thick: ['Thickness', m.thick, 3], height: ['Shaft above tube', m.height, 10], room: ['Extra hole width', 0.2, 0], foot: ['Foot that bolts to a tube', true] }, build: (wasm, p) => buildMount(wasm, id, p), about: (p) => mountNote(id, p) };
// Not a model to cut up but a test print, so it is made of separate parts at a fixed size.
MODELS.fittest = { label: 'Brick fit test', group: 'Test prints', note: 'Find your best brick fit', color: '#f3c12c', params: { from: ['Loosest (dots)', 1, 1], to: ['Tightest (dots)', 8, 1] }, parts: true, build: fitTest, about: 'Print it at full size. Dots on the side show the tightness, 1 loosest to 8 tightest. Try bricks with the same dots together, then pick that number under Brick fit on the Brick set tab.' };
