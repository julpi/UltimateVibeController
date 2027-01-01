// The menu bar helper gets its texts from the deck. Those written in it stand in only while an older
// deck, which sends none, runs with a newer helper: they are the English ones.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../src/locale');

const swift = fs.readFileSync(path.join(__dirname, '../src/menubar/DeckMenu.swift'), 'utf8');

test('the helper and the deck agree on the texts, and the stand-ins are the English ones', () => {
  L.setSystem({ language: 'en-US', locale: 'en_US' });
  L.apply({});
  const block = /var texts: \[String: String\] = \[([\s\S]*?)\n  \]/.exec(swift);
  assert.ok(block, 'the stand-in texts');
  const own = Object.fromEntries([...block[1].matchAll(/"(\w+)": "([^"]*)"/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(own, L.menuTexts());
  const used = [...swift.matchAll(/text\("(\w+)"\)/g)].map(m => m[1]);
  assert.deepEqual([...new Set(used)].sort(), Object.keys(own).sort());
});

test('no other words are written into the menu', () => {
  const titles = [...swift.matchAll(/(?:title: |title = |toolTip = )"([^"]*)"/g)].map(m => m[1]).filter(s => /\w/.test(s) && s !== 'Vibe Controller');
  assert.deepEqual(titles, []);
});
