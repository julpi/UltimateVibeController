// A press with Shift or Option runs when the key is let go. Until then a lot can change, and then it must
// not run: it was for what you saw when you pressed.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startSim } = require('../tools/sim');

const wait = ms => new Promise(r => setTimeout(r, ms));
const section = key10 => ({ version: 1, controls: { key10 } });
let sim;
let from;
let n = 0;
before(async () => {
  sim = await startSim({
    sessions: [
      { id: 'login', title: 'Fix the login page', project: 'web', state: 'input' },
      { id: 'docs', title: 'Tidy the docs', project: 'web', state: 'input' },
    ],
    open: 'login',
    config: { profile: 'A', profiles: { A: section({ single: 'plan', long: 'stop', double: 'approve' }), B: section({ single: 'plan', long: 'composer.clear', double: 'approve' }) } },
  });
  await sim.window({ op: 'open' });
});
after(() => sim.stop());
beforeEach(async () => {
  await sim.config({ profile: 'A' });
  await sim.open('login');
  await sim.set('login', { state: 'input' });
  await wait(1700);
  from = sim.log.length;
});
const ran = what => sim.log.slice(from).some(l => l.includes(`on key10 -> ${what}`));
const dropped = () => sim.log.slice(from).some(l => /press on key10 dropped/.test(l));
const shift = (as = 'long') => sim.window({ op: 'press', control: 'key10', as, wait: ++n });
const letGo = (on = true) => sim.window({ op: 'pressed', wait: n, on });

test('it runs when the modifier is let go, not before', async () => {
  await shift();
  await wait(300);
  assert.ok(!ran('stop'));
  await letGo();
  await sim.until(() => ran('stop'));
});

test('given up, it does nothing', async () => {
  await shift();
  await letGo(false);
  await sim.until(dropped);
  assert.ok(!ran('stop'));
});

test('another profile meanwhile: neither what it was nor what it is now', async () => {
  await shift();
  await sim.config({ profile: 'B' });
  await sim.until(() => sim.log.slice(from).some(l => /layout reloaded/.test(l)));
  await letGo();
  await sim.until(dropped);
  assert.ok(!ran('stop') && !ran('composer.clear'));
});

test('another chat meanwhile, for an answer and for anything else', async () => {
  for (const as of ['long', 'double']) {
    await sim.open('login');
    await wait(1700);
    from = sim.log.length;
    await shift(as);
    await sim.open('docs');
    await wait(50);
    await letGo();
    await sim.until(dropped);
    assert.ok(!ran('stop') && !ran('approve'), as);
  }
});

test('another request in the same chat: an answer was not for that one', async () => {
  await shift('double');
  await sim.set('login', { state: 'working' });
  await wait(1700);
  await sim.set('login', { state: 'input' });
  await wait(1700);
  await letGo();
  await sim.until(dropped);
  assert.ok(!ran('approve'));
});

test('edit mode meanwhile: the press is over', async () => {
  await shift();
  await sim.window({ op: 'edit', do: 'start' });
  await sim.window({ op: 'edit', do: 'cancel' });
  await letGo();
  await sim.until(dropped);
  assert.ok(!ran('stop'));
});
