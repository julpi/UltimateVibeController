// The virtual pad on the running deck: beside the real pad, and without one.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startSim } = require('../tools/sim');

let sim;
const screens = {};   // what the window shows
const told = [];
before(async () => {
  sim = await startSim({ sessions: [{ id: 'login', title: 'Fix the login page', project: 'web', state: 'input' }], open: 'login' });
  sim.onWindow = m => { told.push(m); if (m.op === 'screens') Object.assign(screens, m.screens); };
  await sim.window({ op: 'open' });
  await sim.until(() => Object.keys(screens).length === 18);
});
after(() => sim.stop());
const press = async control => { await sim.window({ op: 'down', control }); await sim.window({ op: 'up', control }); };

test('it shows what the pad shows', async () => {
  // The size it is drawn at apart: that is the pad's business.
  const drawing = svg => svg.replace(/width="\d+" height="\d+"/, '');
  await sim.until(() => Object.keys(screens).every(id => drawing(screens[id]) === drawing(sim.svg(id))));
});

test('a press on it does what the same press on the pad does, within 200 ms', async () => {
  const at = Date.now();
  await press('key8');
  await sim.until(() => sim.sent.some(c => c.op === 'keys' && c.keys.includes('{ENTER}')));
  assert.ok(Date.now() - at < 200, `${Date.now() - at} ms`);
  await sim.until(() => sim.session('login').state === 'working');
});

test('the knob: turned, and held', async () => {
  await sim.window({ op: 'turn', by: 1 });
  await sim.until(() => sim.session('login').effort === 'xhigh');
  await sim.config({ layout: { controls: { knob: { long: 'page.toggle' } } } });
  await sim.until(() => sim.log.some(l => /layout reloaded/.test(l)));
  const page = sim.texts('key15').join();
  await sim.window({ op: 'down', control: 'knob' });
  await new Promise(r => setTimeout(r, 900));
  await sim.window({ op: 'up', control: 'knob' });
  await sim.until(() => sim.texts('key15').join() !== page);
});

test('dictation started on it stops, unsent, when its window closes', async () => {
  const from = sim.sent.length;
  await sim.window({ op: 'down', control: 'round1' });
  await sim.until(() => sim.sent.length === from + 1); // on
  await sim.window({ op: 'close' });
  await sim.until(() => sim.sent.length === from + 2); // off
  await new Promise(r => setTimeout(r, 1300));
  assert.ok(!sim.sent.slice(from).some(c => /ENTER/.test(c.keys)), JSON.stringify(sim.sent.slice(from)));
  await sim.window({ op: 'open' });
});

test('with the keyboard in its window, keys for the app wait until it is given back', async () => {
  await sim.window({ op: 'keyboard', on: true });
  const from = sim.sent.length;
  await press('key10');
  await sim.until(() => told.some(m => m.op === 'giveBack'));
  assert.equal(sim.sent.length, from);
  await sim.window({ op: 'keyboard', on: false });
  await sim.until(() => sim.sent.at(-1).text === 'push');
  // And it gets it again. You have gone to another window meanwhile, so it stays there.
  await sim.until(() => told.some(m => m.op === 'takeBack' && m.app === 'com.anthropic.claudefordesktop'));
  await sim.window({ op: 'keyboard', on: false });
});

test('a press on the pad itself leaves the keyboard with the app, so the next one is typed at once', async () => {
  await sim.window({ op: 'keyboard', on: true });
  const from = sim.sent.length;
  const before = told.length;
  await sim.tap('key10');
  await sim.until(() => told.slice(before).some(m => m.op === 'giveBack'));
  await sim.window({ op: 'keyboard', on: false });
  await sim.until(() => sim.sent.length === from + 1);
  await new Promise(r => setTimeout(r, 400));
  const at = Date.now();
  await sim.tap('key10');
  await sim.until(() => sim.sent.length === from + 2);
  assert.ok(Date.now() - at < 400, `${Date.now() - at} ms`);
  assert.ok(!told.slice(before).some(m => m.op === 'takeBack'));
});

test('a card of the app keeps the keyboard with the app until it is done, and its note for good', async () => {
  await sim.set('login', { state: 'input' });
  await sim.until(() => sim.texts('key8').includes('APPROVE'));
  await new Promise(r => setTimeout(r, 1500)); // the deck has read it
  const lend = async (control, as) => {
    const before = told.length;
    await sim.window({ op: 'keyboard', on: true });
    await sim.window(as ? { op: 'press', control, as } : { op: 'down', control });
    if (!as) await sim.window({ op: 'up', control });
    await sim.until(() => told.slice(before).some(m => m.op === 'giveBack'));
    await sim.window({ op: 'keyboard', on: false });
    return () => told.slice(before).some(m => m.op === 'takeBack');
  };
  let back = await lend('key8', 'long');
  await sim.until(() => sim.keyOf('Allow once') && back());
  await sim.window({ op: 'keyboard', on: false });
  await new Promise(r => setTimeout(r, 600));
  back = await lend(sim.keyOf('Allow once'));
  await sim.until(back);
  assert.equal(sim.session('login').allowed, 'once', 'the window came between the app and its card');
  await sim.window({ op: 'keyboard', on: false });
  await sim.set('login', { state: 'input' });
  await sim.until(() => sim.texts('key8').includes('APPROVE'));
  await new Promise(r => setTimeout(r, 1500));
  back = await lend('key9', 'long');
  await sim.until(() => sim.sent.some(c => c.op === 'card' && c.do === 'note') && sim.session('login').note);
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(back(), false, 'the note would be typed into the window');
});

test('whether the window stays over the others is a setting, in the menu too', async () => {
  const file = path.join(sim.home, 'Library/Application Support/ClaudeDeck/config.json');
  assert.equal(sim.menu.onTop, true);
  await sim.choose('virtualPadOnTop', 'perhaps');
  await sim.choose('virtualPadOnTop', 'false');
  await sim.until(() => sim.menu.onTop === false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).virtualPadOnTop, false);
  await sim.config({ virtualPadOnTop: true });
  await sim.until(() => sim.menu.onTop === true);
});

test('without a pad on USB it goes on alone', async () => {
  await sim.unplug();
  await sim.until(() => sim.log.some(l => /pad disconnected/.test(l)));
  for (const id of Object.keys(screens)) delete screens[id];
  await sim.window({ op: 'open' });
  await sim.until(() => Object.keys(screens).length === 18);
  await sim.set('docs', { title: 'Tidy the docs', state: 'error' });
  await sim.until(() => screens.key11.includes('NEEDS YOU'));
  assert.ok(!sim.log.some(l => /uncaught|unhandled|render/.test(l)), sim.log.join('\n'));
});
