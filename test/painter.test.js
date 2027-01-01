// Faces go on the pad one at a time, the newest only, and the pressed key first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPainter, createTints } = require('../src/painter');

function rig() {
  const r = { encoded: [], sent: [], turns: [], log: [] };
  r.p = createPainter({
    encode: (t, svg) => { if (svg === 'bad') throw new Error('no'); r.encoded.push(svg); return `jpg ${svg}`; },
    send: (t, image) => { r.sent.push([t, image]); return r.sending && r.sending(); }, log: m => r.log.push(m), later: f => r.turns.push(f),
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

test('what a key stands for is that of the face it has, not of the one still to come', async () => {
  const r = rig();
  const settle = () => new Promise(f => setImmediate(f));
  assert.equal(r.p.standsFor(0), undefined);
  r.p.show(0, 'a', false, 'session a');
  r.all(); await settle();
  assert.equal(r.p.standsFor(0), 'session a');
  r.p.show(0, 'b', false, 'session b');
  assert.equal(r.p.standsFor(0), 'session a');
  r.turn(); await settle();
  assert.equal(r.p.standsFor(0), 'session b');
  r.p.show(0, 'b', false, 'session c'); // the same picture for something else: nothing to wait for
  assert.equal(r.p.standsFor(0), 'session c');
  r.p.drop();
  assert.equal(r.p.standsFor(0), undefined);
});

test('a face counts once the pad has it, and one that could not be drawn is tried again', async () => {
  const r = rig();
  const settle = () => new Promise(f => setImmediate(f));
  let arrive;
  r.sending = () => new Promise(f => { arrive = f; });
  r.p.show(0, 'a', false, 'a');
  r.all(); await settle();
  assert.equal(r.p.standsFor(0), undefined);
  arrive(); await settle();
  assert.equal(r.p.standsFor(0), 'a');
  r.p.show(0, 'bad', false, 'b'); r.all(); await settle();
  assert.equal(r.p.standsFor(0), 'a');
  const tried = r.log.length;
  r.p.show(0, 'bad', false, 'b'); r.all();
  assert.equal(r.log.length, tried + 1);
});

test('a face the pad did not get does not count, and is sent again', async () => {
  const r = rig();
  const settle = () => new Promise(f => setImmediate(f));
  r.p.show(0, 'a', false, 'a'); r.all(); await settle();
  r.sending = () => Promise.resolve(false);
  r.p.show(0, 'b', false, 'b'); r.all(); await settle();
  assert.equal(r.p.standsFor(0), 'a');
  r.sending = null;
  r.p.show(0, 'b', false, 'b'); r.all(); await settle();
  assert.equal(r.p.standsFor(0), 'b');
  assert.equal(r.sent.length, 3);
});

test('two new requests in a row never look the same, so the second waits for its own picture', async () => {
  const r = rig();
  const tints = createTints();
  r.sending = () => Promise.resolve(r.ok);
  r.ok = true;
  const show = ask => r.p.show(7, `approve ${tints.kind(7, ask)}`, true, { ask });
  const settle = async () => { r.all(); await new Promise(f => setImmediate(f)); };
  show(1); await settle();
  show(2); await settle();
  show(2); await settle(); // drawn again: the same picture
  assert.equal(r.sent.length, 2);
  assert.equal(r.p.standsFor(7).ask, 2);
  r.ok = false; // the pad does not take the next one
  show(3);
  assert.equal(r.p.standsFor(7).ask, 2);
  await settle();
  assert.equal(r.p.standsFor(7).ask, 2);
  r.ok = true;
  show(3); await settle();
  assert.equal(r.p.standsFor(7).ask, 3);
});
