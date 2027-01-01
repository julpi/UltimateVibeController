// Several pads on USB: told apart by their serial number, each opened on its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { N1, fakeHid } = require('../tools/sim/n1');

// A fresh device.js with these pads plugged in.
function usb(...n1s) {
  const put = (id, exports) => { require.cache[id] = { id, filename: id, loaded: true, exports }; };
  put(require.resolve('node-hid'), fakeHid(...n1s));
  delete require.cache[require.resolve('../src/device')];
  return require('../src/device');
}
const open = async (device, ...id) => { const d = new device.Deck(require('../src/protocol')); await d.open(...id); return d; };

test('each pad is listed once, by its serial number, in the same order whatever USB says', () => {
  const [a, b] = [new N1({ serial: 'B00C0FFEE002' }), new N1({ serial: 'A00C0FFEE001' })];
  const ids = ['n1-a00c0ffee001', 'n1-b00c0ffee002'];
  assert.deepEqual(usb(a, b).listPads().map(p => p.id), ids);
  assert.deepEqual(usb(b, a).listPads().map(p => p.id), ids);
  a.unplug();
  assert.deepEqual(usb(a, b).listPads().map(p => p.id), ids.slice(0, 1));
  assert.equal(usb(a).isPresent(), false);
});

test('pads with the same serial number, or none, are still two', () => {
  assert.deepEqual(usb(new N1({ serial: 'X1' }), new N1({ serial: 'X1' })).listPads().map(p => p.id), ['n1-x1', 'n1-x1-2']);
  assert.deepEqual(usb(new N1({ serial: '' }), new N1({ serial: '' })).listPads().map(p => p.id), ['n1', 'n1-2']);
});

test('a pad is opened by its id, and hears only its own keys', async t => {
  const [a, b] = [new N1({ serial: 'A1' }), new N1({ serial: 'B2' })];
  const device = usb(a, b);
  const [first, second] = [await open(device), await open(device, 'n1-b2')];
  t.after(() => { first.close(); second.close(); });
  assert.deepEqual([first.id, second.id], ['n1-a1', 'n1-b2']);
  const pressed = [];
  first.on('down', (kind, i) => pressed.push(`first ${kind} ${i}`));
  second.on('down', (kind, i) => pressed.push(`second ${kind} ${i}`));
  b.down('key3');
  a.down('round1');
  assert.deepEqual(pressed, ['second key 2', 'first round 0']);
  await assert.rejects(open(device, 'n1-c3'), /n1-c3/);
});
