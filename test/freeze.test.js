// A press that waited while the whole deck stood still must do nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFreeze } = require('../src/freeze');

function rig() {
  const c = { t: 1000 };
  return { c, f: createFreeze({ now: () => c.t }) };
}

test('presses go through while the deck keeps up', () => {
  const { c, f } = rig();
  for (let i = 0; i < 20; i++) { c.t += 200; f.beat(); assert.equal(f.waited(), false); }
  c.t += 900;
  assert.equal(f.waited(), false);
});

test('one that arrives right after a freeze waited, whether or not the beat came first', () => {
  const { c, f } = rig();
  c.t += 12000;
  assert.equal(f.waited(), true);
  f.beat(); c.t += 40;
  assert.equal(f.waited(), true);
  c.t += 120; f.beat(); // well within the 200 ms a press may take
  assert.equal(f.waited(), false);
});

test('one that began before the freeze has no known length', () => {
  const { c, f } = rig();
  const down = c.t;
  c.t += 5000; f.beat();
  for (let i = 0; i < 3; i++) { c.t += 200; f.beat(); }
  assert.equal(f.waited(down), true);
  assert.equal(f.waited(c.t - 100), false);
});
