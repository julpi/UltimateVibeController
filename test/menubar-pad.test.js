// The virtual pad's window is Swift, which only a Mac compiles. What it shares with the page and the
// drawing is checked here from its source.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WIDTH, HEIGHT } = require('../src/virtual-pad/drawing');
const { withLooks } = require('../tools/sim/steady');

const read = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const swift = read('menubar/DeckMenu.swift');
const page = read('virtual-pad/page/pad.js') + read('virtual-pad/page/edit.js');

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
  for (const [, id] of looks.matchAll(/click\("(\w+)"\)/g)) assert.match(page, new RegExp(`id = '${id}'`), id);
});
