// The face of a Claude project's key.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/render');

const group = o => ({ group: 'chan_G', title: 'Garden', state: 'seen', count: 2, waiting: 0, failed: 0, working: 0, since: 0, index: 0, ...o });
const texts = svg => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);

test('name, number of sessions and most urgent state', () => {
  const states = { input: 'needs you', error: 'error', working: 'working', done: 'done', seen: 'quiet', idle: 'quiet' };
  for (const [state, label] of Object.entries(states)) assert.deepEqual(texts(R.slotFace(group({ state }), 0)), ['Garden', '2 sessions', label]);
});

test('the badge counts those that need you, up to 99+', () => {
  assert.ok(texts(R.slotFace(group({ state: 'input', waiting: 2, failed: 1 }), 0)).includes('3'));
  assert.ok(texts(R.slotFace(group({ state: 'input', waiting: 99 }), 0)).includes('99'));
  assert.ok(texts(R.slotFace(group({ state: 'input', waiting: 100 }), 0)).includes('99+'));
});

test('a long name shrinks, then is cut; a name is never markup', () => {
  const size = title => Number(/font-size="(\d+)"[^>]*>[^<]*<\/text><text[^>]*>2 sessions/.exec(R.slotFace(group({ title }), 0))[1]);
  assert.ok(size('House move') < size('Garden'));
  const long = texts(R.slotFace(group({ title: 'Donaudampfschifffahrt planning' }), 0))[0];
  assert.ok(long.endsWith('\u2026') && long.length <= 13, long);
  assert.ok(R.slotFace(group({ title: 'A <b> & c' }), 0).includes('A &lt;b&gt; &amp; c'));
});

test('it can be drawn, and working pulses like a session', () => {
  assert.ok(R.toPng(R.slotFace(group({ state: 'working', working: 1 }), 0)).length > 500);
  assert.notEqual(R.slotFace(group({ state: 'working' }), 0), R.slotFace(group({ state: 'working' }), 1));
});

test('a name in wide letters stays inside the key', () => {
  // Helvetica bold: M is 0.83 of the font size, W 0.94; the key has 116 to spare.
  for (const [letter, wide] of [['M', 0.83], ['W', 0.94]]) {
    const svg = R.slotFace({ group: 'x', title: letter.repeat(13), state: 'idle', count: 2, waiting: 0, failed: 0 }, 0);
    const [, size, name] = svg.match(/font-size="(\d+)"[^>]*>([MW]+)\u2026?<\/text>/);
    assert.ok(name.length * wide * size <= 116, `${name.length} of ${letter} at ${size}`);
    assert.match(svg, /[MW]\u2026</);
  }
});
