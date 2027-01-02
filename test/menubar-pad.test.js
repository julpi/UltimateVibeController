// The virtual pad's window is Swift, which only a Mac compiles. What it shares with the page and the
// drawing is checked here from its source.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WIDTH, HEIGHT, PLACES } = require('../src/virtual-pad/drawing');
const { withLooks, steady } = require('../tools/sim/steady');
const os = require('node:os');

const read = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const swift = read('menubar/DeckMenu.swift');
const page = read('virtual-pad/page/pad.js') + read('virtual-pad/page/edit.js') + read('virtual-pad/page/help.js');

test('the window has the shape of the drawing', () => {
  const [, w, h] = /shape = NSSize\(width: (\d+), height: (\d+)\)/.exec(swift);
  assert.deepEqual([Number(w), Number(h)], [WIDTH, HEIGHT]);
});

test('the window answers what the page asks of it', () => {
  for (const op of ['drag', 'keyboard', 'watch', 'close', 'shape', 'choose']) {
    assert.match(swift, new RegExp(`case "${op}":`), op);
    assert.match(page, new RegExp(`op: '${op}'`), op);
  }
});

test('a press waits for its modifier in the deck, which knows what it was for', () => {
  const [, press] = /(func press\([\s\S]*?\n  \}\n)/.exec(swift);
  assert.match(press, /\["wait"\] = /);
  assert.match(press, /\\"op\\":\\"pressed\\",\\"wait\\":\\\(n\),\\"on\\":\\\(!late\)/);
});

test('the wide window is as wide as edit mode is drawn', () => {
  const [, wide] = /WIDE = (\d+)/.exec(page);
  assert.deepEqual([...read('virtual-pad/page/edit.css').matchAll(/\b(\d{4}) \* var|100vw \/ (\d+)/g)].map(m => m[1] || m[2]), [wide, wide]);
  assert.match(page, new RegExp(`width: ${WIDTH}, height: TALL`));
});

test('clicking the pad leaves the app you work in in front', () => {
  assert.match(swift, /\.nonactivatingPanel/);
  assert.match(swift, /canBecomeKey: Bool \{ takesKeyboard \}/);
  // It comes to the front for a file dialog alone, and gives the place back.
  const [before, dialog, ...more] = swift.split(/(func ask\(with dialog[\s\S]*?\n  \}\n)/);
  assert.doesNotMatch(before + more.join(''), /NSApp\.activate/);
  assert.match(dialog, /front\?\.activate\(\)/);
});

// It gives the keyboard back by leaving the screen for an instant: animated, that is a window fading away.
test('the window does not fade when it gives the keyboard back', () => {
  assert.match(swift, /panel\.orderOut\(nil\)\n\s*panel\.orderFrontRegardless\(\)/);
  assert.match(swift, /panel\.animationBehavior = \.none/);
});

test('what looks at the window for flashes still fits into the helper, and clicks what is there', () => {
  const looks = fs.readFileSync(path.join(__dirname, '../tools/sim/steady.swift'), 'utf8');
  const whole = withLooks(swift, looks);
  assert.ok(whole.endsWith(`${looks}\napp.run()\n`));
  assert.match(looks, /^delegate\.item\.isVisible = false$/m, 'it runs beside the deck, so it has no icon');
  for (const [, id] of looks.matchAll(/click\("(\w+)"\)/g)) assert.match(page, new RegExp(`id = '${id}'`), id);
  for (const [, id] of looks.matchAll(/mouse: "(\w+)"/g)) assert.ok(id === 'ask' || PLACES[id], id);
  assert.match(swift, /typed > 0 && typed == lent\?\.typed/, 'not while you write in the app');
  for (const [line] of looks.matchAll(/^func .*postMessage.*$/gm)) assert.match(line, /; null" }$/, 'what postMessage returns is an error to Swift');
});

test('a look for flashes that ends early, or saw one, is no pass', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steady-'));
  const helper = path.join(dir, 'helper');
  const run = (...lines) => {
    fs.writeFileSync(helper, `#!/bin/sh\n${lines.join('\n')}\n`, { mode: 0o755 });
    return steady({ window: async () => {} }, helper, () => {});
  };
  const step = (gone, more = {}) => `echo 'steady ${JSON.stringify({ step: 'x', of: 1, arrived: true, missing: 0, alpha: 1, looks: 9, gone, width: 624, keys: false, ...more })}'`;
  try {
    assert.equal(await run(step(0), 'echo steady done'), true);
    assert.equal(await run(step(0)), false, 'it ended before it was done');
    assert.equal(await run(), false);
    assert.equal(await run(step(0), 'echo steady done', 'kill -9 $$'), false, 'it crashed');
    assert.equal(await run('echo steady done'), false, 'it looked at nothing');
    assert.equal(await run(step(1, { of: 2 }), step(0, { of: 2 }), 'echo steady done'), false);
    assert.equal(await run(step(0, { of: 2 }), 'echo steady done'), false, 'a step is missing');
    assert.equal(await run(step(0, { arrived: false }), 'echo steady done'), false, 'the click did nothing');
    assert.equal(await run(step(0, { looks: 0 }), 'echo steady done'), false, 'no look at that step');
    assert.equal(await run(step(0), 'echo steady error: no window'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
