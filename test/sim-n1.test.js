// The simulated pad behaves as the real one was seen to (reference/protocol-notes.md), so the
// driver above it, src/device.js and src/protocol.js, is the one the deck really uses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { N1, fakeHid } = require('../tools/sim/n1');
const protocol = require('../src/protocol');

const { C, PACKET } = protocol;
const report = payload => { const b = Buffer.alloc(PACKET + 1); Buffer.from(payload).copy(b, 1); return b; };
// A pad with a clock of its own, already in dock mode unless told otherwise.
function pad({ dock = true } = {}) {
  const clock = { t: 10000 };
  const n1 = new N1({ now: () => clock.t });
  const say = (...cmds) => cmds.forEach(c => n1.write(report(c)));
  if (dock) { say(C.keepAlive()); clock.t += 300; say(C.mode(0x33)); }
  return { n1, say, clock };
}
const image = (say, slot, bytes) => {
  say(C.beginImage(bytes.length, slot));
  for (let i = 0; i < bytes.length; i += PACKET) say(bytes.subarray(i, i + PACKET));
};
const photo = n => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7) % 251));

test('it stays a calculator until the host says CONNECT before MOD', () => {
  const { n1, say, clock } = pad({ dock: false });
  say(C.mode(0x33));
  assert.equal(n1.mode, 'calculator');
  say(C.brightness(80)); // the backlight obeys all the same
  assert.equal(n1.brightness, 80);
  say(C.keepAlive());
  clock.t += 300;
  say(C.mode(0x33));
  assert.equal(n1.mode, 'dock');
});

test('a picture shows at the commit, whole', () => {
  const { n1, say } = pad();
  const p = photo(2500);
  image(say, 8, p);
  assert.equal(n1.screen(8), null);
  say(C.commit());
  assert.deepEqual(n1.screen(8), p);
  assert.deepEqual(n1.faults, []);
});

test('a keep-alive between the chunks of a picture spoils it', () => {
  const { n1, say } = pad();
  const p = photo(2500);
  say(C.beginImage(p.length, 8), p.subarray(0, 1024), C.keepAlive(), p.subarray(1024, 2048), p.subarray(2048));
  say(C.commit());
  assert.notDeepEqual(n1.screen(8), p);
});

test('clearing one screen or all of them shows at the commit too', () => {
  const { n1, say } = pad();
  for (const s of [1, 18]) image(say, s, photo(10));
  say(C.commit(), C.clear(1));
  assert.ok(n1.screen(1));
  say(C.commit());
  assert.equal(n1.screen(1), null);
  assert.ok(n1.screen(18));
  say(C.clear(0xff), C.commit());
  assert.equal(n1.screen(18), null);
});

test('without a keep-alive for three seconds it is a calculator again', () => {
  const { n1, say, clock } = pad();
  image(say, 1, photo(10));
  say(C.commit());
  clock.t += 2000;
  say(C.keepAlive());
  clock.t += 2000;
  assert.equal(n1.mode, 'dock');
  clock.t += 1100;
  assert.equal(n1.mode, 'calculator');
  assert.equal(n1.screen(1), null);
});

test('a report of the wrong length is ignored, and noted', () => {
  const { n1 } = pad();
  n1.write(Buffer.concat([Buffer.from([0]), C.brightness(10)]));
  assert.notEqual(n1.brightness, 10);
  assert.equal(n1.faults.length, 1);
});

test('presses and turns arrive as the reports the driver decodes', () => {
  const { n1 } = pad();
  const got = [];
  n1.on('data', b => { assert.equal(b.length, 512); got.push(...protocol.decode(b)); });
  n1.down('key15'); n1.up('key15');
  n1.down('round2'); n1.up('round2');
  n1.down('knob'); n1.up('knob');
  n1.turn(-1); n1.turn(2);
  assert.deepEqual(got, [
    { type: 'key', index: 14, down: true }, { type: 'key', index: 14, down: false },
    { type: 'round', index: 1, down: true }, { type: 'round', index: 1, down: false },
    { type: 'knob', delta: 0, down: true }, { type: 'knob', delta: 0, down: false },
    { type: 'knob', delta: -1 }, { type: 'knob', delta: 1 }, { type: 'knob', delta: 1 },
  ]);
  assert.throws(() => n1.down('key16'), /key16/);
});

test('it reports one round button at a time, and nothing in calculator mode', () => {
  const { n1, clock } = pad();
  const got = [];
  n1.on('data', b => got.push(b[9]));
  n1.down('round1'); n1.down('round2'); n1.up('round2'); n1.up('round1');
  assert.deepEqual(got, [0x1e, 0x1e]);
  clock.t += 5000;
  n1.down('key1');
  assert.equal(got.length, 2);
});

test('the driver finds it on USB until it is pulled out', () => {
  const { n1 } = pad();
  const HID = fakeHid(n1);
  assert.equal(HID.devices().filter(d => d.vendorId === 0x5548 && d.productId === 0x1002).length, 2);
  const dev = new HID.HID(HID.devices().find(d => d.usagePage === 0xffa0).path);
  let gone = null;
  dev.on('error', e => { gone = e; });
  n1.unplug();
  assert.ok(gone);
  assert.deepEqual(HID.devices(), []);
  assert.throws(() => dev.write(Buffer.alloc(PACKET + 1)));
  n1.plug();
  assert.equal(HID.devices().length, 2);
  assert.equal(n1.mode, 'calculator'); // it lost power
});
