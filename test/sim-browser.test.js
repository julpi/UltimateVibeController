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
// Let go only once the deck has taken it for a hold: a busy computer may see the finger come down late.
const held = async id => { await sim.until(() => /opacity="0\.32"/.test(sim.svg(id))); await view.waitForTimeout(100); };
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
  await view.waitForTimeout(1200);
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

const focused = (on = true) => view.waitForFunction(x => document.getElementById('pad').classList.contains('focused') === x, on, { timeout: 5000 });
// The keys are not the pad's for half a second after the window got the keyboard again.
const ready = async () => { await focused(); await view.waitForTimeout(600); };
test('with the focus the keys are the pad\'s, also after one that typed something in the app', { skip }, async () => {
  const from = sim.sent.length;
  await ready();
  await view.keyboard.press('KeyC'); // the next page types nothing
  await sim.until(() => actions().at(-1) === 'single key15');
  for (const n of [1, 2]) {
    await ready();
    await view.keyboard.press('KeyA');
    await focused(false); // lent to the app
    await sim.until(() => sim.sent.length === from + n);
    assert.equal(sim.sent.at(-1).text, 'push');
  }
  // You go elsewhere while it is lent: it does not come back by itself.
  await ready();
  await view.keyboard.press('KeyA');
  await focused(false);
  await view.evaluate(() => dispatchEvent(new Event('blur')));
  await sim.until(() => sim.sent.length === from + 3);
  await view.waitForTimeout(600);
  await focused(false);
  await view.evaluate(() => dispatchEvent(new Event('focus')));
  await focused();
});

test('letters you go on writing when the window takes the keyboard again press nothing', { skip }, async () => {
  const from = sim.sent.length;
  await ready();
  await view.keyboard.press('KeyA');
  await focused(false);
  await sim.until(() => sim.sent.length === from + 1);
  await focused();
  const n = actions().length;
  for (const c of 'wwawwcww') {
    await view.keyboard.press(`Key${c.toUpperCase()}`);
    if (c === 'w') assert.equal(await view.locator('#key8.refused').count(), 1);
    await view.waitForTimeout(150);
  }
  assert.deepEqual(actions().slice(n), []);
  await view.waitForTimeout(600);
  await view.keyboard.press('KeyC');
  await sim.until(() => actions().length === n + 1);
});

test('a key held down on the keyboard is a hold, Esc gives the keyboard back, and a click takes it again', { skip }, async () => {
  await ready();
  await view.keyboard.down('KeyD');
  await held('key12');
  await view.keyboard.up('KeyD');
  await sim.until(() => actions().at(-1) === 'long key12');
  await focused();
  await view.keyboard.press('Escape');
  await focused(false);
  const n = actions().length;
  await view.keyboard.press('KeyC');
  await view.waitForTimeout(300);
  assert.equal(actions().length, n);
  await view.mouse.click(170, 20);
  await focused();
});

test('a modifier makes a press a long, a double or a triple one, with the keyboard and the mouse', { skip }, async () => {
  const count = () => actions().length;
  const then = async (act, what) => { const n = count(); await act(); await sim.until(() => count() > n); assert.equal(actions().at(-1), what); };
  await then(() => view.keyboard.press('Shift+KeyD'), 'long key12');
  await then(() => view.keyboard.press('Shift+Alt+KeyY'), 'triple knob');
  const click = (id, modifiers) => view.click(`#${id}`, { modifiers });
  await then(() => click('key12', ['Shift']), 'long key12');
  await then(() => click('round1', ['Alt']), 'double round1');
  await then(() => click('knob', ['Alt', 'Shift']), 'triple knob');
  // Nothing there for it: nothing happens, and it is no single press either.
  const ships = () => sim.sent.filter(c => c.text === 'push').length;
  const sent = ships();
  await then(() => click('key10', ['Alt']), 'double key10');
  await view.waitForTimeout(500);
  assert.equal(ships(), sent);
  // Shortcuts of the system stay its own.
  const n = count();
  await focused();
  await view.keyboard.press('Control+KeyD');
  await view.waitForTimeout(500);
  assert.equal(count(), n);
});

test('"?" shows what every button does, from its button and from the keyboard', { skip }, async () => {
  const wide = { width: 760, height: 808 };
  await view.setViewportSize(wide);
  await view.click('#ask');
  const plan = view.locator('#help [data-controls~="key14"]');
  await plan.waitFor();
  assert.match(await plan.innerText(), /X[\s\S]*Plan[\s\S]*code-review/);
  assert.ok(await view.locator('#key14 kbd').isVisible());
  // The pad goes on working beside it, and the help follows the layout.
  await sim.config({ layout: { version: 1, controls: { key14: { face: 'plan', single: 'plan', long: 'project.all' } } } });
  await view.waitForFunction(() => /Back to every project/.test(document.querySelector('#help [data-controls~="key14"]').innerText));
  // Every press is drawn as the keys that make it, for all the buttons it is the same on.
  const chips = id => view.evaluate(x => [...document.querySelectorAll(`#help [data-controls~="${x}"] .line`)].map(l => [...l.querySelectorAll('b')].map(b => b.getAttribute('aria-label') || b.textContent).join(' ')), id);
  assert.deepEqual(await chips('key14'), ['X', 'Shift X']);
  assert.deepEqual((await chips('key3'))[1], 'Shift 2 3 4 5 6');
  assert.deepEqual(await chips('knob'), ['Alt Shift Y', '←', '→']);
  // Over a button, its row says more.
  await view.hover('#key14');
  await view.waitForFunction(() => document.querySelector('#help .now')?.dataset.controls === 'key14');
  for (const language of ['it', 'en']) {
    await sim.config({ language });
    await view.waitForFunction(w => document.querySelector('#help h1').textContent === w, { en: 'What each button does', it: 'Cosa fa ogni pulsante' }[language]);
    assert.ok(await view.evaluate(() => { const e = document.getElementById('help'); return e.scrollWidth <= e.clientWidth + 1; }), language);
    const bar = await view.locator('#bar').evaluate(e => ({ need: [...e.children].reduce((w, c) => w + c.offsetWidth + 6, 0), have: document.getElementById('case').offsetWidth }));
    assert.ok(bar.need < bar.have * 0.95, `${language}: ${JSON.stringify(bar)}`);
  }
  await view.keyboard.press('Escape');
  await view.locator('#help').waitFor({ state: 'hidden' });
  await view.keyboard.press('?');
  await view.locator('#help').waitFor();
  await view.keyboard.press('?');
  await view.locator('#help').waitFor({ state: 'hidden' });
  // Folded, a strip stays beside the pad, and the letters on its buttons; the "?" remembers it.
  const sides = () => view.evaluate(() => ['pad', 'help', 'fold'].map(id => Math.round(document.getElementById(id).getBoundingClientRect().width / document.getElementById('case').getBoundingClientRect().width * 624)));
  await view.click('#ask');
  assert.equal((await sides())[0], 1184);
  await view.click('#fold');
  assert.deepEqual(await sides(), [680, 0, 56]);
  assert.ok(await view.locator('#key14 kbd').isVisible());
  assert.equal(await view.getAttribute('#fold', 'aria-label'), 'Show the legend');
  await view.click('#ask');
  assert.equal((await sides())[0], 624);
  await view.click('#ask');
  assert.deepEqual(await sides(), [680, 0, 56]);
  await view.click('#fold');
  assert.equal((await sides())[0], 1184);
  await view.click('#ask');
  // Editing takes its place.
  await view.click('#ask');
  await view.locator('#help').waitFor();
  await view.click('#edit');
  await view.locator('#side').waitFor();
  assert.ok(await view.locator('#help').isHidden());
  await view.keyboard.press('?');
  assert.ok(await view.locator('#help').isHidden());
  await view.click('#cancel');
  await view.setViewportSize({ width: 340, height: 680 });
});

test('every control has a name for a screen reader, in the deck\'s language', { skip }, async () => {
  assert.equal(await view.getAttribute('#key1', 'aria-label'), 'Key 1');
  await sim.config({ language: 'it' });
  await view.waitForFunction(() => document.getElementById('key1').getAttribute('aria-label') === 'Tasto 1', null, { timeout: 5000 });
  assert.equal(await view.locator('button:not([aria-label]):not(#edit)').count(), 0);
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
  assert.deepEqual(await told(), [{ op: 'keyboard', on: true }, { op: 'drag' }]);
  // A button of the pad leaves the keyboard to the app, unless the window has it anyway.
  await app.click('#key3');
  assert.deepEqual((await told()).map(m => m.op), ['down', 'up']);
  await say({ op: 'takeBack', app: 'x' });
  assert.deepEqual(await told(), [{ op: 'keyboard', on: true, back: true, app: 'x' }]);
  await app.close();
  assert.equal(await view.locator('#close').count(), 0, 'a browser tab has its own');
});

test('in the app: while the deck types, a click takes no keyboard and a key that comes presses nothing', { skip }, async () => {
  const { app, told, say } = await inApp();
  await say({ op: 'keyboard', on: true });
  await say({ op: 'giveBack' });
  await say({ op: 'keyboard', on: false });
  await app.waitForTimeout(1600);
  await told();
  const ops = async () => (await told()).map(m => m.op).filter(x => x !== 'drag');
  await app.mouse.click(170, 20);
  assert.deepEqual(await ops(), [], 'it has not begun yet');
  await say({ op: 'typing', on: true });
  await app.mouse.click(170, 20);
  assert.deepEqual(await ops(), []);
  await say({ op: 'keyboard', on: true }); // by the menu
  await app.keyboard.press('KeyW');
  await say({ op: 'typing', on: false });
  await app.keyboard.press('KeyW');
  assert.deepEqual(await ops(), []);
  await app.waitForTimeout(600);
  await app.keyboard.press('KeyW');
  assert.deepEqual(await ops(), ['down', 'up']);
  await say({ op: 'keyboard', on: false });
  await app.mouse.click(170, 20);
  assert.deepEqual(await ops(), ['keyboard']);
  await app.close();
});

test('in the app: the keyboard goes back while a key is down, and the helper says when it is let go', { skip }, async () => {
  const { app, told, say } = await inApp();
  await say({ op: 'keyboard', on: true });
  await app.waitForTimeout(600);
  await told();
  await app.keyboard.down('KeyR');
  assert.deepEqual(await told(), [{ op: 'down', control: 'round1' }]);
  await say({ op: 'giveBack' });
  assert.deepEqual(await told(), [{ op: 'watch', control: 'round1', key: 15 }, { op: 'keyboard', on: false, lent: true }]);
  await say({ op: 'keyboard', on: false });
  assert.deepEqual(await told(), [], 'still held');
  await say({ op: 'released', control: 'round1' });
  assert.deepEqual(await told(), [{ op: 'up', control: 'round1' }]);
  await app.close();
});
