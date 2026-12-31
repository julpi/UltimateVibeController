// Faces go on the pad one at a time, the newest only, and the pressed key first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPainter } = require('../src/painter');

function rig() {
  const r = { encoded: [], sent: [], turns: [], log: [] };
  r.p = createPainter({
    encode: (t, svg) => { if (svg === 'bad') throw new Error('no'); r.encoded.push(svg); return `jpg ${svg}`; },
    send: (t, image) => r.sent.push([t, image]), log: m => r.log.push(m), later: f => r.turns.push(f),
  });
  r.turn = () => r.turns.shift()();
  r.all = () => { while (r.turns.length) r.turn(); };
  return r;
}

test('one face in each turn, and nothing before the first', () => {
  const r = rig();
  r.p.show(0, 'a'); r.p.show(1, 'b'); r.p.show(2, 'c');
  assert.equal(r.sent.length, 0);
  r.turn(); assert.equal(r.sent.length, 1);
  r.turn(); assert.equal(r.sent.length, 2);
  r.all(); assert.deepEqual(r.sent, [[0, 'jpg a'], [1, 'jpg b'], [2, 'jpg c']]);
});

test('the pressed key goes first, and only the newest face is drawn', () => {
  const r = rig();
  r.p.show(0, 'a'); r.p.show(1, 'old'); r.p.show(2, 'c', true); r.p.show(1, 'new');
  r.all();
  assert.deepEqual(r.sent[0], [2, 'jpg c']);
  assert.ok(!r.encoded.includes('old'));
  assert.ok(r.encoded.includes('new'));
});

test('a face already there is not sent, one drawn before is not encoded again', () => {
  const r = rig();
  r.p.show(0, 'a'); r.all(); r.p.show(0, 'a'); r.all();
  assert.equal(r.sent.length, 1);
  r.p.show(0, 'b'); r.all(); r.p.show(0, 'a'); r.all();
  assert.equal(r.sent.length, 3);
  assert.deepEqual(r.encoded, ['a', 'b']);
  r.p.show('strip:0', 'a'); r.all();
  assert.equal(r.encoded.length, 3);
});

test('after forget() all are sent again; after drop() what was left is not', () => {
  const r = rig();
  r.p.show(0, 'a'); r.all(); r.p.forget(); r.p.show(0, 'a'); r.all();
  assert.equal(r.sent.length, 2);
  r.p.show(1, 'b'); r.p.drop(); r.all();
  assert.equal(r.sent.length, 2);
  r.p.show(1, 'b'); r.all();
  assert.equal(r.sent.length, 3);
});

test('a face that cannot be drawn does not stop the others, and idle() waits for the last', async () => {
  const r = rig();
  await r.p.idle();
  r.p.show(0, 'bad'); r.p.show(1, 'b');
  let done = false;
  const idle = r.p.idle().then(() => { done = true; });
  r.turn(); await null; assert.equal(done, false);
  r.all(); await idle;
  assert.deepEqual(r.sent, [[1, 'jpg b']]);
  assert.match(r.log[0], /render 0: no/);
});
