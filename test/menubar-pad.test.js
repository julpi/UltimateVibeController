// The virtual pad's window is Swift, which only a Mac compiles. What it shares with the page and the
// drawing is checked here from its source.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WIDTH, HEIGHT } = require('../src/virtual-pad/drawing');

const read = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const swift = read('menubar/DeckMenu.swift');
const page = read('virtual-pad/page/pad.js');

test('the window has the shape of the drawing', () => {
  const [, w, h] = /shape = NSSize\(width: (\d+), height: (\d+)\)/.exec(swift);
  assert.deepEqual([Number(w), Number(h)], [WIDTH, HEIGHT]);
});

test('the window answers what the page asks of it, and the page knows what it says back', () => {
  for (const op of ['drag', 'keyboard', 'watch', 'close']) {
    assert.match(swift, new RegExp(`case "${op}":`), op);
    assert.match(page, new RegExp(`op: '${op}'`), op);
  }
  for (const op of ['keyboard', 'released']) assert.ok(page.includes(`'${op}'`) || new RegExp(`\\b${op}\\b`).test(page), op);
});

test('clicking the pad leaves the app you work in in front', () => {
  assert.match(swift, /\.nonactivatingPanel/);
  assert.match(swift, /canBecomeKey: Bool \{ takesKeyboard \}/);
  assert.doesNotMatch(swift, /activate\(ignoringOtherApps/);
});
