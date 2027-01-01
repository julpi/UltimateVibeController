// Edit mode in the virtual pad's window, in a browser on the simulator: what you drag and pick is
// what the pad does after Save, and nothing before.
// Needs Playwright, which this repo does not install: skipped where there is none.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startSim } = require('../tools/sim');
const { serve } = require('../tools/sim/browser');
const { page } = require('../src/virtual-pad');

let chromium;
try { ({ chromium } = require('playwright')); } catch { chromium = null; }
const skip = !chromium && 'no Playwright here';

let sim;
let server;
let browser;
let view;
const config = () => JSON.parse(fs.readFileSync(path.join(sim.home, 'Library/Application Support/ClaudeDeck/config.json'), 'utf8'));
before(async () => {
  if (skip) return;
  sim = await startSim({ sessions: [{ id: 'login', title: 'Fix the login page', project: 'web', state: 'input' }], open: 'login' });
  server = await serve(sim);
  browser = await chromium.launch();
  view = await browser.newPage({ viewport: { width: 760, height: 808 } });
  view.setDefaultTimeout(5000);
  // What the deck last told edit mode.
  await view.addInitScript(() => {
    const { parse } = JSON;
    JSON.parse = (...a) => { const m = parse(...a); if (m?.op === 'edit' && m.on) window.lastEdit = m; if (m?.op === 'texts') window.lastTexts = m; return m; };
  });
  await view.goto(`${server.url}pad/`);
});
after(async () => { if (browser) await browser.close(); if (server) await server.close(); if (sim) await sim.stop(); });

const spot = id => `[data-control="${id}"]`;
const middle = async sel => { const b = await view.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
async function drag(from, to, look = () => {}) {
  await view.mouse.move(...await middle(from));
  await view.mouse.down();
  await view.mouse.move(...(Array.isArray(to) ? to : await middle(to)), { steps: 4 });
  await look();
  await view.mouse.up();
}
const name = id => view.getAttribute(spot(id), 'aria-label');
const until = (id, what) => view.waitForFunction(([s, w]) => document.querySelector(s).getAttribute('aria-label').endsWith(`: ${w}`), [spot(id), what]);
const edit = async () => { await view.click('#edit'); await view.locator('#side').waitFor(); };

test('swapping two buttons: on the pad after Save, not before', { skip }, async () => {
  await edit();
  await drag(spot('key10'), spot('key8'), async () => assert.equal(await view.textContent('#tip'), 'Swap Ship and Approve'));
  await until('key8', 'Ship');
  await until('key10', 'Approve');
  assert.deepEqual(sim.texts('key8'), ['APPROVE']);
  assert.equal(config().layout, undefined);
  const sent = sim.sent.length;
  await view.click('#save');
  await sim.until(() => sim.texts('key8').includes('SHIP') && sim.texts('key10').includes('APPROVE'));
  assert.equal(sim.sent.length, sent, 'editing presses nothing');
  await view.locator('#side').waitFor({ state: 'hidden' });
  await view.click('#key8');
  await sim.until(() => sim.sent.length > sent);
  assert.equal(sim.sent.at(-1).text, 'push');
});

test('a swap that cannot be is refused, in words, and nothing moves', { skip }, async () => {
  await edit();
  await drag(spot('key2'), spot('round1'), async () => {
    assert.equal(await view.textContent('#tip'), 'Only a key can show this');
    assert.ok(await view.locator('#tip.bad').isVisible());
  });
  await view.waitForFunction(() => document.querySelector('.said').textContent === 'Only a key can show this');
  assert.match(await name('round1'), /: Voice$/);
  assert.ok(await view.isDisabled('#save'));
  await view.click('#cancel');
});

test('off the pad, and back from the palette; sessions stay in it', { skip }, async () => {
  await edit();
  const side = async () => { const b = await view.locator('#side').boundingBox(); return [b.x + b.width / 2, b.y + b.height * 0.8]; };
  assert.ok(await view.locator('[data-item="button plan"].used').isVisible());
  await drag(spot('key14'), await side(), async () => assert.equal(await view.textContent('#tip'), 'Remove Plan'));
  await until('key14', 'Empty');
  assert.equal(await view.locator('[data-item="button plan"].used').count(), 0);
  await drag('[data-item="button slot"]', spot('key14'));
  await until('key14', 'Session');
  await drag('[data-item="button slot"]', spot('key7'));
  await until('key7', 'Session');
  await drag('[data-item="button plan"]', spot('round2'));
  await until('round2', 'Plan');
  await view.click('#cancel');
  await view.locator('#side').waitFor({ state: 'hidden' });
  await sim.until(() => sim.texts('key14').includes('PLAN'));
  await edit();
  assert.match(await name('key14'), /: Plan$/);
  await view.click('#cancel');
});

test('the menu of a button', { skip }, async () => {
  await edit();
  await view.click(spot('key7'));
  const hold = view.locator('[data-field="long"] select');
  assert.equal(await hold.locator('option:checked').textContent(), 'Nothing');
  await hold.selectOption({ label: 'Review' });
  await view.waitForFunction(() => document.querySelector('[data-field="long"] select').selectedOptions[0].textContent === 'Review');
  await view.fill('[data-field="label"] input', 'Fresh');
  await view.press('[data-field="label"] input', 'Enter');
  await view.waitForFunction(() => decodeURIComponent(document.querySelector('[data-control="key7"] img').src).includes('FRESH'));
  await view.click('#save');
  await sim.until(() => sim.texts('key7').includes('FRESH'));
  assert.deepEqual(config().layout.controls.key7, { face: 'new', single: 'new', long: 'code-review', label: 'Fresh' });
});

test('an answer that comes while you type takes nothing away', { skip }, async () => {
  await edit();
  await view.click(spot('key8'));
  await view.locator('[data-field="label"] input').pressSequentially('Yes');
  await view.evaluate(() => window.pad.receive(window.lastEdit));
  await view.keyboard.type(' sir');
  assert.equal(await view.inputValue('[data-field="label"] input'), 'Yes sir');
  await view.keyboard.press('Enter');
  await view.waitForFunction(() => decodeURIComponent(document.querySelector('[data-control="key8"] img').src).includes('YES SIR'));
  await view.click('#cancel');
  await view.locator('#side').waitFor({ state: 'hidden' });
});

test('a new profile, named, is in use after Save', { skip }, async () => {
  await edit();
  await view.click('.profile button >> nth=0');
  await view.waitForSelector('.profile input');
  await view.fill('.profile input', 'Reviews');
  await view.press('.profile input', 'Enter');
  await view.waitForFunction(() => document.querySelector('.profile select')?.selectedOptions[0].textContent === 'Profile: Reviews');
  await drag(spot('key7'), spot('key9'));
  await until('key9', 'New');
  await view.click('#save');
  await sim.until(() => sim.texts('key9').includes('FRESH'));
  assert.equal(config().profile, 'Reviews');
  assert.equal(config().layout.controls.key9, undefined);
});

// The deck has one pad as yet: the second is only told to the window.
test('copying from another pad, and undoing it', { skip }, async () => {
  await edit();
  const asked = [];
  const listen = r => { if (r.method() === 'POST') asked.push(r.postData()); };
  view.on('request', listen);
  const pad = undo => view.evaluate(u => window.pad.receive({ ...window.lastEdit, pad: { name: 'Virtual Pad', others: [{ id: 'n1-a', name: 'Desk' }], undo: u } }), undo);
  await pad(false);
  const choices = () => view.locator('.config option').allTextContents();
  assert.ok(!(await choices()).includes('Undo the last copy or load'));
  await view.selectOption('.config', { label: 'Copy from Desk' });
  await sim.until(() => asked.some(a => a?.includes('"copyFrom"') && a.includes('"n1-a"')));
  await view.waitForFunction(() => !document.querySelector('.config').textContent.includes('Desk'));
  await pad(true);
  await view.selectOption('.config', { label: 'Undo the last copy or load' });
  await sim.until(() => asked.some(a => a?.includes('"undoCopy"')));
  view.off('request', listen);
  await view.click('#cancel');
  await view.locator('#side').waitFor({ state: 'hidden' });
});

test('to a file and back', { skip }, async () => {
  await edit();
  const was = (await name('key12')).split(': ')[1];
  const other = (await name('key13')).split(': ')[1];
  await drag(spot('key12'), spot('key13'));
  await until('key12', other);
  await view.selectOption('.config', { label: 'Save to a file…' });
  await view.waitForFunction(() => document.querySelector('.said.fine')?.textContent === 'Saved to pad.json.');
  await view.click('#cancel');
  await edit();
  assert.ok((await name('key12')).endsWith(was));
  // While it is loaded only Cancel can be used.
  await view.evaluate(() => {
    window.looks = [];
    const look = () => window.looks.push({
      said: document.querySelector('.said')?.textContent, save: !document.getElementById('save')?.disabled, cancel: !document.getElementById('cancel')?.disabled,
      open: [document.getElementById('sheet'), ...document.querySelectorAll('#side > :not(.foot, .said)')].filter(e => !e.inert).length,
    });
    window.looking = new MutationObserver(look);
    window.looking.observe(document.getElementById('side'), { childList: true });
  });
  await view.selectOption('.config', { label: 'Load from a file…' });
  await until('key12', other);
  const looks = await view.evaluate(() => { window.looking.disconnect(); return window.looks; });
  assert.deepEqual(looks.filter(l => /^Loading/.test(l.said)), [{ said: 'Loading pad.json…', save: false, cancel: true, open: 0 }]);
  assert.ok(looks.at(-1).open > 3);
  assert.ok(await view.isEnabled('#save'));
  await view.click('#cancel');
  await view.locator('#side').waitFor({ state: 'hidden' });
});

test('it all fits, in both languages', { skip }, async () => {
  for (const language of ['en', 'it']) {
    await sim.config({ language });
    await view.waitForFunction(w => document.getElementById('edit').textContent === w, { en: 'Edit', it: 'Modifica' }[language]);
    const bar = await view.locator('#bar').evaluate(e => ({ need: [...e.children].reduce((n, c) => n + c.offsetWidth, 0), have: document.getElementById('pad').offsetWidth }));
    assert.ok(bar.need < bar.have * 0.9, `${language}: ${JSON.stringify(bar)}`);
    await edit();
    for (const id of [null, 'key10', 'knob']) {
      if (id) { await view.click(spot(id)); await view.waitForSelector(`[data-face="${id}"]`); }
      const cut = await view.evaluate(() => [...document.querySelectorAll('#side, #side .body, #side .foot, #side .item')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className || e.id));
      assert.deepEqual(cut, [], `${language} ${id}`);
    }
    await view.click('#cancel');
    await view.locator('#side').waitFor({ state: 'hidden' });
  }
});

// The window gets its new size a moment after the page asked for it, so the pad is the same in both.
test('in the app: the pad stays where it is while the window grows and shrinks beside it', { skip }, async () => {
  await edit();
  const [texts, on] = await view.evaluate(() => [window.lastTexts, window.lastEdit]);
  await view.click('#cancel');
  const app = await browser.newPage({ viewport: { width: 312, height: 617 } });
  await app.addInitScript(() => { window.told = []; window.webkit = { messageHandlers: { pad: { postMessage: m => window.told.push(m) } } }; });
  await app.route('http://pad.test/', r => r.fulfill({ contentType: 'text/html', body: page() }));
  await app.goto('http://pad.test/');
  const say = m => app.evaluate(x => window.pad.receive(x), m);
  await say(texts);
  const at = () => app.evaluate(() => { const r = document.getElementById('case').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); });
  const was = await at();
  for (const [name, open, shut] of [
    ['edit', () => say(on), () => say({ op: 'edit', on: false })],
    ['help', () => app.click('#ask'), () => app.click('#ask')],
  ]) {
    await open();
    assert.deepEqual(await at(), was, `${name}, before the window is wide`);
    await app.setViewportSize({ width: 592, height: 617 });
    assert.deepEqual(await at(), was, `${name}, in the wide window`);
    await shut();
    assert.deepEqual(await at(), was, `${name} over, before the window is narrow`);
    await app.setViewportSize({ width: 312, height: 617 });
    assert.deepEqual(await at(), was, `${name} over`);
  }
  await app.close();
});
