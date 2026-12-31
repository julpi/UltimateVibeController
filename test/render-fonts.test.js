// Reading the fonts takes longer than drawing a face, and the Easter egg draws 18 screens a frame.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const seen = [];
const id = require.resolve('@resvg/resvg-js');
const real = require(id);
require.cache[id].exports = { Resvg: function (svg, options) { seen.push(options.font); return new real.Resvg(svg, options); } };
const R = require('../src/render');
const { FONT_FILES } = require('../src/platform');

test('the fonts are read for a face with text, and only then', () => {
  R.toRgba(R.frame('<circle cx="72" cy="72" r="40" fill="#fff"/>'));
  R.toRgba(R.frame('<text x="10" y="80" fill="#fff">Ship</text>'));
  assert.equal(seen.length, 2);
  assert.equal(seen[0].loadSystemFonts, false);
  assert.ok(!seen[0].fontFiles?.length);
  assert.equal(seen[1].loadSystemFonts, FONT_FILES.length === 0);
  assert.deepEqual(seen[1].fontFiles, FONT_FILES);
});
