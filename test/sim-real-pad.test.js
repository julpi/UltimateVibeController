// The simulator with a real pad behind it. The real one is made up here too, and keeps what reaches it in
// a file, because it lives in the process of the deck.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startSim, deckRuns } = require('../tools/sim');
const { N1, CabledN1, fakeHid } = require('../tools/sim/n1');
const { withSign } = require('../tools/sim/test-sign');

let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-pad-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const report = text => { const b = Buffer.alloc(1025); b.write(`CRT\0\0${text}`, 1, 'latin1'); return b; };

test('everything reaches the real pad, a finger on it changes nothing and is told', () => {
  const desk = new N1({ serial: 'DESK1' });
  const n1 = new CabledN1(fakeHid(desk));
  assert.equal(n1.serial, 'DESK1');
  const dock = report('MOD\0\0');
  dock[11] = 0x33;
  for (const r of [report('CONNECT'), dock]) n1.write(r);
  assert.deepEqual([desk.mode, n1.mode], ['dock', 'dock']);
  let heard = 0;
  n1.on('data', () => heard++);
  desk.down('key3');
  assert.equal(heard, 0);
  assert.match(n1.faults[0], /somebody pressed or turned key3/);
  n1.down('key3');
  assert.equal(heard, 1);
});

test('the real pad is pulled out: the deck sees it go, and the run says so', () => {
  const desk = new N1();
  const n1 = new CabledN1(fakeHid(desk));
  let gone = false;
  n1.on('unplugged', () => { gone = true; });
  desk.unplug();
  assert.ok(gone);
  assert.match(n1.faults[0], /the real pad was lost/);
  assert.throws(() => new CabledN1(fakeHid(desk)), /no real pad is plugged in/);
});

test('the sign: on the strip of the real pad, and not in what the deck drew', async () => {
  const shown = path.join(dir, 'shown.json');
  const hid = path.join(dir, 'hid.js');
  fs.writeFileSync(hid, `const { N1, fakeHid } = require(${JSON.stringify(require.resolve('../tools/sim/n1'))});
const desk = new N1();
desk.on('screens', () => require('node:fs').writeFileSync(${JSON.stringify(shown)}, JSON.stringify([1, 16, 17, 18].map(s => (desk.screen(s) || Buffer.alloc(0)).toString('base64')))));
module.exports = fakeHid(desk);`);
  const at = { sessions: [{ id: 'login', title: 'Fix the login', state: 'input' }], open: 'login' };
  const [sim, plain] = [await startSim({ ...at, pad: 'real', hid }), await startSim(at)];
  try {
    const real = JSON.parse(fs.readFileSync(shown, 'utf8')).map(s => Buffer.from(s, 'base64'));
    assert.ok((await sim.image('key1')).equals(real[0]));
    for (const i of [1, 2, 3]) {
      assert.ok(real[i].length);
      assert.ok(!(await plain.image(`strip${i}`)).equals(real[i]), `strip ${i} has the sign`);
      const drawn = s => s.svg(`strip${i}`).replace(/ (width|height)="\d+" height="\d+"/, '');
      assert.equal(drawn(sim), drawn(plain));
    }
    await sim.tap('key8');
    await sim.until(() => sim.session('login').state === 'working');
    assert.deepEqual(await sim.faults(), []);
  } finally { await sim.stop(); await plain.stop(); }
});

test('the stripes go on from one screen to the next', () => {
  const at = i => Number(/translate\((-?[\d.]+) 0\)/.exec(withSign('<svg viewBox="0 0 144 144" width="80" height="80"><g/></svg>', i))[1]);
  assert.equal(at(0), 0);
  assert.ok(at(1) < -144 && Math.abs(at(2) - 2 * at(1)) < 1);
});

test('whether the deck runs: its process, not the file it may have left behind', () => {
  const folder = path.join(dir, 'Library', 'Application Support', 'ClaudeDeck');
  assert.equal(deckRuns(dir), false);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'deck.pid'), String(process.pid));
  assert.equal(deckRuns(dir), true);
  fs.writeFileSync(path.join(folder, 'deck.pid'), '999999999');
  assert.equal(deckRuns(dir), false);
});
