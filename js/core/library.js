// Ready-made models. Each entry works like a basic shape: editable sizes plus a build function.
import { RC_PARAMS, buildRCBody } from './rcbody.js';
import { FALCON_PARAMS, buildFalcon } from './falcon.js';
import { FIGURES, buildFigure } from './figurines.js';

const COLORS = { gnome: '#d9583b', astronaut: '#f2ede1', dinosaur: '#8bbf4d', robot: '#a9b4bd', rocket: '#e2572f', cat: '#e8a14b', bear: '#b98552', owl: '#c79a63', elephant: '#9fb0c4', octopus: '#c77dba', duck: '#f5cf3f', snowman: '#f4f6f7' };

export const MODELS = {
  falcon: { label: '1961 Ford Falcon', group: 'RC car bodies', note: '1/10 scale, 460 mm long', color: '#8cc4c0', params: FALCON_PARAMS, build: buildFalcon },
  rcbody: { label: 'RC car body', group: 'RC car bodies', note: '1/10 scale, 440 mm long', color: '#e2572f', params: RC_PARAMS, build: buildRCBody },
};
for (const [kind, label, height] of FIGURES)
  MODELS[kind] = { label, group: 'Figurines', note: `${height} mm tall`, color: COLORS[kind], params: { height: ['Height', height, 30] }, build: (wasm, p) => {
    if (!(p.height >= 30 && p.height <= 2000)) throw new Error('Height must be between 30 and 2000 mm.');
    return buildFigure(wasm, kind, p);
  } };
