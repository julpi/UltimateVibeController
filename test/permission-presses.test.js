// Approve and Reject with more on them than a tap, in the whole deck on the simulator.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../src/pad-files');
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
  await sim.until(() => sim.texts('key10').includes('REJECT')); // a press before that does nothing (painter.js)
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
  await sim.until(() => sim.texts('key10').includes('REJECT')); // a press before that does nothing (painter.js)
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

test('a knob changed to Reject in edit mode answers at once, though its double press was set to "none"', async t => {
  const sim = await startSim({
    sessions, open: 'login',
    config: { tapWindowMs: 4000, layout: { version: 1, controls: { knob: { single: 'stop', double: 'none', triple: 'none' } } } },
  });
  t.after(() => sim.stop());
  let told = null;
  sim.onWindow = m => { if (m.op === 'edit' && 'on' in m) told = m; };
  const edit = async (m, ok) => { told = null; await sim.window({ op: 'edit', ...m }); await sim.until(() => told && ok(told)); };
  await sim.window({ op: 'open' });
  await edit({ do: 'start' }, m => m.on);
  await edit({ do: 'set', id: 'knob', field: 'single', value: 'reject' }, m => m.on);
  await edit({ do: 'save' }, m => m.on === false);
  await sim.until(() => sim.log.some(l => /layout reloaded/.test(l)));
  await wait(1500);
  await sim.tap('knob');
  await sim.until(() => sim.session('login').state === 'done', 2000);
});

test('two taps on a Stop from a file do not approve, though the file asks for it', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-presses-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const { config } = F.read(F.write({ layout: controls({ single: 'stop', double: 'approve' }) }, undefined, dir).text, dir);
  const sim = await startSim({ sessions, open: 'login', config });
  t.after(() => sim.stop());
  await wait(1500);
  await sim.tap('key10');
  await sim.tap('key10');
  await sim.until(() => sim.log.some(l => /gesture single on key10 -> stop/.test(l)));
  await wait(600);
  assert.ok(!sim.log.some(l => /-> approve/.test(l)));
  assert.equal(sim.session('login').state, 'input');
});
