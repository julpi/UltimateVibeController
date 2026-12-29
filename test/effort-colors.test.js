const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/render');

const CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
const FOUR = ['low', 'medium', 'high', 'xhigh'];   // Codex default, Antigravity
const SIX = [...CLAUDE, 'ultra'];
const TOP = R.effortColor('max', CLAUDE);

test('the top level a model offers is purple, whatever it is called', () => {
  for (const list of [FOUR, SIX, ['low', 'medium', 'high']]) assert.equal(R.effortColor(list.at(-1), list), TOP);
});

test('below the top, a level has the same colour in every app', () => {
  for (const l of ['low', 'medium', 'high']) {
    assert.equal(R.effortColor(l, CLAUDE), R.effortColor(l, FOUR));
    assert.equal(R.effortColor(l, CLAUDE), R.effortColor(l, SIX));
  }
});

test('every level in a list has its own colour', () => {
  for (const list of [CLAUDE, FOUR, SIX, ['minimal', ...FOUR]]) {
    assert.equal(new Set(list.map(l => R.effortColor(l, list))).size, list.length, list.join());
  }
});

test('unknown levels still get a colour', () => {
  for (const l of ['new', '', undefined, 'constructor']) assert.match(R.effortColor(l, ['a', 'new', 'b']), /^#/);
});

test('a pending pick is hollow but keeps its level colour; the app accent does not tint the bars', () => {
  const face = pending => R.stripFace('effort', { level: 'xhigh', pending, efforts: CLAUDE, providerAccent: '#123456' });
  const red = R.effortColor('xhigh', CLAUDE);
  assert.ok(face(false).includes(`fill="${red}"`));
  assert.ok(face(true).includes(`stroke="${red}"`));
  assert.ok(!face(false).includes('stroke='));
  assert.equal(face(false).split('#123456').length - 1, 1, 'only the bar at the top edge');
});

test('a pending pick does not ask for a knob press: it applies itself once the knob rests', () => {
  assert.doesNotMatch(R.effortFace('high', true, 1, CLAUDE), /PRESS/);
});

test('knob steps with no known level: neutral text, no bar lit', () => {
  for (const readout of ['+2', '-1', '+/-']) {
    assert.equal(R.effortColor(readout, CLAUDE), '#ffffff');
    const face = R.stripFace('effort', { level: readout, pending: true, efforts: CLAUDE });
    assert.ok(!face.includes('fill-opacity="0.25"'), readout);
  }
});
