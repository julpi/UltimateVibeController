// The sign that a pad is being tested: a striped band along the top of the strip. Each of the three screens
// gets its own piece, set so that the stripes line up across the gaps. What the deck drew is a little smaller
// below it. Only the picture that goes to the pad has it, never the deck's own drawing or its settings.
const { PLACES } = require('../../src/virtual-pad/drawing');

const BAND = 0.19;   // of the screen's height
const STRIPE = 0.16; // one dark and one yellow
const spot = i => PLACES[`strip${i + 1}`].face;
const offset = i => (spot(i).x - spot(0).x) / spot(0).size; // in screens, gaps included

function withSign(svg, i) {
  const [, box] = /viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg) || [];
  if (!box) return svg;
  const size = Number(box);
  const band = size * BAND;
  const step = size * STRIPE;
  const rest = size - band;
  // The app's colour along the top edge gives way to the band.
  const inner = svg.replace(/<rect x="0" y="0" width="\d+" height="6" [^>]*\/>/, '').replace(/<svg([^>]*)>/, (_, attrs) => `<svg${attrs.replace(/ (width|height|x|y)="[^"]*"/g, '')} x="${band / 2}" y="${band}" width="${rest}" height="${rest}">`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><defs><pattern id="test-sign" width="${step}" height="${step}" patternUnits="userSpaceOnUse" patternTransform="translate(${-offset(i) * size} 0) rotate(45)">`
    + `<rect width="${step}" height="${step}" fill="#111"/><rect width="${step / 2}" height="${step}" fill="#facc15"/></pattern></defs>`
    + `<rect width="${size}" height="${size}" fill="#0d0e10"/>${inner}<rect width="${size}" height="${band}" fill="url(#test-sign)"/></svg>`;
}

module.exports = { withSign };
