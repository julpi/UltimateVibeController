// Writes to the pad go one after another; one that fails says so and does not stop the next.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Deck } = require('../src/device');

test('a picture tells whether the pad got it, and a failed one does not stop the next', async () => {
  const log = [];
  const d = new Deck({ writeKeyImage: async (_, i) => { if (i === 1) throw new Error('gone'); } }, m => log.push(m));
  assert.deepEqual(await Promise.all([0, 1, 2].map(i => d.setKeyImage(i, 'x'))), [true, false, true]);
  assert.match(log.join(), /gone/);
});
