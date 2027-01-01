// Faces go on the pad one at a time, the newest only, and the pressed key first.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPainter, tintFor } = require('../src/painter');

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

// Approve, drawn as main.js does: the picture is the same for every request, but for the tint.
function approve() {
  const r = rig();
  r.takes = true; // whether the pad takes what it is sent
  r.sending = () => Promise.resolve(r.takes);
  r.draw = (ask, flash) => {
    const tint = tintFor(r.p.standsFor(7), ask, flash, r.p.shows(7, 'approve null')) || flash || null;
    r.p.show(7, `approve ${tint}`, true, { ask, tint });
  };
  r.settle = async () => { r.all(); await new Promise(f => setImmediate(f)); };
  r.on = () => r.p.standsFor(7).ask;
  return r;
}

test('a request that looks like the last one counts only once the pad has taken a picture that differs', async () => {
  const r = approve();
  r.draw(1); await r.settle();
  r.draw(2); r.draw(2); await r.settle();
  assert.deepEqual([r.on(), r.sent.length], [2, 2]);
  r.takes = false; // while 2 is still shown as new
  r.draw(3); await r.settle(); r.draw(3); await r.settle();
  assert.equal(r.on(), 2);
  r.takes = true;
  r.draw(3); await r.settle();
  assert.equal(r.on(), 3);
});

test('a request that was never sent does not make the next one look like the one before it', async () => {
  const r = approve();
  r.draw(1); await r.settle();
  r.draw(2); await r.settle();
  const had = r.sent.at(-1)[1];
  r.draw(3); r.draw(4); // 3 is gone before its picture was sent
  assert.equal(r.on(), 2);
  await r.settle();
  assert.equal(r.on(), 4);
  assert.notEqual(r.sent.at(-1)[1], had);
});

test('the green of an answer shows with the next request, but does not hide the one after that', async () => {
  const r = approve();
  r.draw(1); await r.settle();
  r.draw(2, 'ok'); await r.settle(); // 1 was answered, 2 was waiting behind it
  assert.deepEqual([r.on(), r.sent.at(-1)[1]], [2, 'jpg approve ok']);
  r.takes = false;
  r.draw(3, 'ok'); await r.settle();
  assert.equal(r.on(), 2);
  r.takes = true;
  r.draw(3, 'ok'); await r.settle();
  assert.equal(r.on(), 3);
  assert.notEqual(r.sent.at(-1)[1], 'jpg approve ok');
});

test('the same picture for another request never counts by itself', async () => {
  const r = rig();
  r.p.show(7, 'a', false, { ask: 1 }); await new Promise(f => { r.all(); setImmediate(f); });
  r.p.show(7, 'a', false, { ask: 2 });
  assert.equal(r.p.standsFor(7).ask, 1);
});

test('with no request in between, one that looks the same still waits for a picture of its own', async () => {
  const r = approve();
  r.draw(1); await r.settle();
  r.draw(0); await r.settle(); // looks the same: a strip that shows nothing of the request
  r.takes = false;
  r.draw(2); await r.settle(); r.draw(2); await r.settle();
  assert.notEqual(r.on(), 2);
  r.takes = true;
  r.draw(2); await r.settle();
  assert.equal(r.on(), 2);
  assert.equal(r.sent.at(-1)[1], 'jpg approve new');
});

test('a request whose picture differs by itself gets no tint', () => {
  assert.equal(tintFor({ ask: 0, tint: null }, 1, undefined, false), null);
  assert.equal(tintFor(undefined, 1, undefined, false), null);
});
