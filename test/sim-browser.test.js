// The virtual pad's page in a browser, on the simulator: what the mouse and the keyboard do.
// Needs Playwright, which this repo does not install: skipped where there is none.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startSim } = require('../tools/sim');
const { serve, options } = require('../tools/sim/browser');
const { page } = require('../src/virtual-pad');

let chromium;
try { ({ chromium } = require('playwright')); } catch { chromium = null; }
const skip = !chromium && 'no Playwright here';

let sim;
let server;
let browser;
let view;
before(async () => {
  sim = await startSim({ sessions: [{ id: 'login', title: 'Fix the login page', project: 'web', state: 'input', effort: 'medium' }], open: 'login' });
  server = await serve(sim);
  if (skip) return;
  browser = await chromium.launch();
  view = await browser.newPage({ viewport: { width: 340, height: 680 } });
  await view.goto(`${server.url}pad/`);
  await view.waitForFunction(() => [...document.querySelectorAll('.screen')].every(i => i.src && i.naturalWidth));
});
after(async () => { if (browser) await browser.close(); if (server) await server.close(); if (sim) await sim.stop(); });
const middle = async id => { const b = await view.locator(`#${id}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const actions = () => sim.log.map(l => (/gesture (\w+) on (\w+)/.exec(l) || []).slice(1).join(' ')).filter(Boolean);

test('only someone with the address gets in', async () => {
  const get = (path, method = 'GET') => new Promise(r => { http.request(new URL(path, server.url), { method }, res => { res.resume(); r(res.statusCode); }).end(); });
  assert.equal(await get('/'), 404);
  assert.equal(await get('/pad/'), 404);
  assert.equal(await get('/pad/to', 'POST'), 404);
  assert.equal(await get(server.url), 200);
  assert.equal(await get(`${server.url}pad/../../../package.json`), 404);
});

test('the options of the command', () => {
  assert.deepEqual(options(['--scenario', 'quiet', '--language', 'it', '--tapWindowMs', '200', '--press', 'key1']),
    { scenario: 'quiet', config: { language: 'it', tapWindowMs: 200 }, press: ['key1'], shot: null, window: false });
  assert.throws(() => options(['--scenario', 'x']), /no scenario/);
  assert.throws(() => options(['--shot']), /name and a value/);
});

test('a click presses, a long one holds, a double one is a double press', { skip }, async () => {
  await view.mouse.click(...await middle('key8'));
  await sim.until(() => sim.session('login').state === 'working');
  await view.mouse.move(...await middle('key12'));
  await view.mouse.down();
  await view.waitForTimeout(850);
  await view.mouse.up();
  await sim.until(() => actions().at(-1) === 'long key12');
  await view.mouse.dblclick(...await middle('round1'));
  await sim.until(() => actions().at(-1) === 'double round1');
});

test('the knob turns with the wheel, by dragging around it and with its arrows, and a click presses it', { skip }, async () => {
  const [x, y] = await middle('knob');
  await view.mouse.move(x, y);
  await view.mouse.wheel(0, -40);
  await sim.until(() => sim.session('login').effort === 'high');
  await view.mouse.move(x + 30, y);
  await view.mouse.down();
  for (let a = 0; a <= 25; a += 5) await view.mouse.move(x + 30 * Math.cos(a * Math.PI / 180), y + 30 * Math.sin(a * Math.PI / 180));
  await view.mouse.up();
  await sim.until(() => sim.session('login').effort === 'xhigh');
  assert.ok(!actions().includes('single knob'));
  await view.click('#left');
  await sim.until(() => sim.session('login').effort === 'high');
  await view.mouse.click(x, y);
  await sim.until(() => actions().includes('single knob'));
});

test('the keyboard is the app\'s until you hand it over, and again once a key has typed something', { skip }, async () => {
  const from = sim.sent.length;
  await view.keyboard.press('KeyA'); // Ship, were it the pad's
  await view.waitForTimeout(500);
  assert.equal(sim.sent.length, from);
  await view.click('#keyboard');
  assert.ok(await view.locator('#key10 kbd').isVisible());
  await view.keyboard.press('KeyC'); // the next page types nothing: the pad keeps the keyboard
  await sim.until(() => actions().at(-1) === 'single key15');
  assert.ok(await view.locator('#key10 kbd').isVisible());
  await view.keyboard.press('KeyA');
  await sim.until(() => sim.sent.length === from + 1);
  assert.equal(sim.sent.at(-1).text, 'push');
  await view.locator('#key10 kbd').waitFor({ state: 'hidden' });
  await view.keyboard.press('KeyA');
  await view.waitForTimeout(500);
  assert.equal(sim.sent.length, from + 1);
});

test('a key held down on the keyboard is a hold, and Esc gives the keyboard back', { skip }, async () => {
  await view.click('#keyboard');
  await view.keyboard.down('KeyD');
  await view.waitForTimeout(850);
  await view.keyboard.up('KeyD');
  await sim.until(() => actions().at(-1) === 'long key12');
  await view.keyboard.press('Escape');
  await view.locator('#key10 kbd').waitFor({ state: 'hidden' });
});

test('every control has a name for a screen reader, in the deck\'s language', { skip }, async () => {
  assert.equal(await view.getAttribute('#key1', 'aria-label'), 'Key 1');
  await sim.config({ language: 'it' });
  await view.waitForFunction(() => document.getElementById('key1').getAttribute('aria-label') === 'Tasto 1', null, { timeout: 5000 });
  assert.equal(await view.locator('button:not([aria-label]):not(#keyboard):not(#edit)').count(), 0);
});

// The page as the menu bar helper shows it, with a stand-in for the helper.
const inApp = async () => {
  const app = await browser.newPage({ viewport: { width: 340, height: 680 } });
  await app.addInitScript(() => { window.told = []; window.webkit = { messageHandlers: { pad: { postMessage: m => told.push(m) } } }; });
  await app.route('http://pad.test/', r => r.fulfill({ contentType: 'text/html', body: page() }));
  await app.goto('http://pad.test/');
  return { app, told: () => app.evaluate(() => told.splice(0)), say: m => app.evaluate(x => pad.receive(x), m) };
};

test('in the app: the close button closes, the case moves the window', { skip }, async () => {
  const { app, told, say } = await inApp();
  assert.deepEqual(await told(), [{ op: 'open' }]);
  await say({ op: 'texts', texts: { close: 'Close', controls: {} } });
  await app.getByRole('button', { name: 'Close' }).click();
  assert.deepEqual(await told(), [{ op: 'close' }]);
  await app.mouse.click(170, 20);
  assert.deepEqual(await told(), [{ op: 'drag' }]);
  await app.close();
  assert.equal(await view.locator('#close').count(), 0, 'a browser tab has its own');
});

test('in the app: the keyboard goes back while a key is down, and the helper says when it is let go', { skip }, async () => {
  const { app, told, say } = await inApp();
  await say({ op: 'keyboard', on: true });
  await told();
  await app.keyboard.down('KeyR');
  assert.deepEqual(await told(), [{ op: 'down', control: 'round1' }]);
  await say({ op: 'giveBack' });
  assert.deepEqual(await told(), [{ op: 'watch', control: 'round1', key: 15 }, { op: 'keyboard', on: false }]);
  await say({ op: 'keyboard', on: false });
  assert.deepEqual(await told(), [], 'still held');
  await say({ op: 'released', control: 'round1' });
  assert.deepEqual(await told(), [{ op: 'up', control: 'round1' }]);
  await app.close();
});
