// The pad drawn from the front, as an SVG: its case, buttons, knob and screens. The virtual pad's
// window lays its buttons over this drawing, and a picture of the pad is this drawing with the faces
// in it, so both always show the same pad. Units: a tenth of a millimetre or so.
const C = require('../controls');

const WIDTH = 624;
const HEIGHT = 1234;
const CAP = 136;     // a key's cap
const FACE = 112;    // the screen in it
const PITCH = 157;
const STRIP = 92;    // one screen of the top strip
const COLUMNS = [155, 312, 469]; // the middle of each column

const box = (cx, cy, size) => ({ x: cx - size / 2, y: cy - size / 2, size });
// Where each control is, by its id in controls.js: { x, y, size }, and for a key its `face`.
const PLACES = Object.fromEntries([
  ...C.KEYS.map(k => {
    const [cx, cy] = [COLUMNS[k.col], 414 + k.row * PITCH];
    return [k.id, { kind: 'key', ...box(cx, cy, CAP), face: box(cx, cy, FACE) }];
  }),
  ...C.ROUNDS.map(r => [r.id, { kind: 'round', ...box(COLUMNS[r.index], 121, 88) }]),
  ['knob', { kind: 'knob', ...box(520, 104, 168) }],
  ...C.STRIPS.map(s => [s.id, { kind: 'strip', ...box(COLUMNS[s.index], 270, STRIP), face: box(COLUMNS[s.index], 270, STRIP) }]),
]);

const mid = p => [p.x + p.size / 2, p.y + p.size / 2];
const rect = (p, r, rest) => `<rect x="${p.x}" y="${p.y}" width="${p.size}" height="${p.size}" rx="${r}" ${rest}/>`;

function round(p) {
  const [x, y] = mid(p);
  return `<circle cx="${x}" cy="${y}" r="46" fill="#0b0b0d"/><circle cx="${x}" cy="${y}" r="41" fill="url(#paint-round)" stroke="#34363b" stroke-width="1.5"/>`;
}
function knob(p) {
  const [x, y] = mid(p);
  const ridges = Array.from({ length: 72 }, (_, i) => `<path d="M${x} ${y - 84}v7" transform="rotate(${i * 5} ${x} ${y})"/>`).join('');
  return `<circle cx="${x}" cy="${y + 5}" r="88" fill="#070708"/><circle cx="${x}" cy="${y}" r="84" fill="#1c1d20"/>` +
    `<g stroke="#4a4c52" stroke-width="2.2">${ridges}</g><circle cx="${x}" cy="${y}" r="75" fill="url(#paint-knob)" stroke="#55585f" stroke-width="1.5"/>` +
    `<g fill="none" stroke="#fff" stroke-opacity=".05">${[66, 56, 46, 36, 26, 16].map(r => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>`;
}
// The marks printed on the case under the round buttons.
const MARKS = `<g stroke="#8d9097" stroke-width="5" stroke-linecap="round"><path d="M${COLUMNS[0] - 9} 186l18 18m0-18l-18 18"/><path d="M${COLUMNS[1] - 12} 195h24"/></g>` +
  `<g fill="#8d9097"><circle cx="${COLUMNS[1]}" cy="185" r="3.4"/><circle cx="${COLUMNS[1]}" cy="205" r="3.4"/></g>`;

// `faces`: { key1: <address of a picture>, ... }, for the screens that show one.
function padSvg({ faces = {}, width = WIDTH } = {}) {
  const strip = PLACES.strip1;
  const parts = Object.entries(PLACES).map(([id, p]) => {
    if (p.kind === 'round') return round(p);
    if (p.kind === 'knob') return knob(p);
    const { x, y, size } = p.face;
    const image = faces[id] ? `<image href="${faces[id]}" x="${x}" y="${y}" width="${size}" height="${size}"/>` : '';
    if (p.kind === 'strip') return image;
    return rect(p, 20, 'fill="#050506" stroke="#3a3c42" stroke-width="2.5"') +
      `<rect x="${p.x + 6}" y="${p.y + 5}" width="${p.size - 12}" height="${p.size - 12}" rx="15" fill="none" stroke="#fff" stroke-opacity=".13" stroke-width="1.5"/>` +
      rect(p.face, 4, 'fill="#0d0e10"') + image;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${Math.round(width * HEIGHT / WIDTH)}" viewBox="0 0 ${WIDTH} ${HEIGHT}">` +
    '<defs><linearGradient id="paint-case" x1="0" y1="0" x2=".5" y2="1"><stop offset="0" stop-color="#2b2c30"/><stop offset="1" stop-color="#1b1c1f"/></linearGradient>' +
    '<linearGradient id="paint-round" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2b2f"/><stop offset="1" stop-color="#17181a"/></linearGradient>' +
    '<linearGradient id="paint-knob" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b5e65"/><stop offset=".35" stop-color="#2a2b2f"/><stop offset=".65" stop-color="#3f4147"/><stop offset="1" stop-color="#17181a"/></linearGradient></defs>' +
    `<rect x="1" y="1" width="${WIDTH - 2}" height="${HEIGHT - 2}" rx="80" fill="url(#paint-case)" stroke="#43454b" stroke-width="2"/>` +
    `<rect x="${strip.x - 14}" y="${strip.y - 3}" width="${COLUMNS[2] - COLUMNS[0] + STRIP + 28}" height="${STRIP + 6}" rx="5" fill="#0d0e10" stroke="#050506" stroke-width="3"/>` +
    `${MARKS}${parts}</svg>`;
}

module.exports = { WIDTH, HEIGHT, PLACES, padSvg };
