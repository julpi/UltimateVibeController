// Approve and Reject with more on them than a tap, in the whole deck on the simulator.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startSim } = require('../tools/sim');

const wait = ms => new Promise(r => setTimeout(r, ms));
const controls = b => ({ version: 1, controls: { key10: b } });
const sessions = [{ id: 'login', title: 'Fix the login', state: 'input', ago: 2 }];

test('a tap counted before the layout changed is no part of a press on what came after', async t => {
  const sim = await startSim({
    sessions, open: 'login',
    config: { tapWindowMs: 4000, profile: 'A', profiles: { A: controls({ single: 'stop', double: 'approve' }), B: controls({ single: 'reject' }) } },
  });
  t.after(() => sim.stop());
  await wait(1500); // the request has been there for a while
  await sim.tap('key10');
  await sim.config({ profile: 'B' });
  await sim.until(() => sim.log.some(l => /layout reloaded/.test(l)));
  await sim.tap('key10');
  await sim.until(() => sim.session('login').state === 'done'); // turned down
  assert.ok(!sim.log.some(l => /-> approve/.test(l)));
});

test('a tap that already acted does not swallow the first press on what came after', async t => {
  const sim = await startSim({
    sessions, open: 'login',
    config: { tapWindowMs: 4000, profile: 'A', profiles: { A: controls({ single: 'page.toggle' }), B: controls({ single: 'reject' }) } },
  });
  t.after(() => sim.stop());
  await wait(1500);
  await sim.tap('key10');
  await sim.config({ profile: 'B' });
  await sim.until(() => sim.log.some(l => /layout reloaded/.test(l)));
  await sim.tap('key10');
  await sim.until(() => sim.session('login').state === 'done', 2000);
});

test('an answer neither waits for a second tap nor is given by one meant for something else', async t => {
  const sim = await startSim({ sessions, open: 'login', config: { tapWindowMs: 4000, layout: controls({ single: 'approve', double: 'stop' }) } });
  t.after(() => sim.stop());
  assert.ok(sim.log.some(l => /key10\.double: .*ignored/.test(l)));
  await wait(1500);
  await sim.tap('key10');
  await sim.until(() => sim.session('login').state === 'working', 2000);
});
