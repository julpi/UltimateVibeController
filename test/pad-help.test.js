// The "?" of the virtual pad: what each button does, read from the layout in force.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/locale');
const C = require('../src/controls');
const { resolve } = require('../src/layout');
const { ACTIONS } = require('../src/actions');
const { helpOf } = require('../src/virtual-pad/help');
const { KEYBOARD } = require('../src/virtual-pad');

L.apply({ language: 'en' });
const help = (layout = {}) => { const { controls } = resolve({ layout: { version: 1, ...layout } }); return helpOf(id => controls[id]); };
const row = (rows, id) => rows.find(r => r.controls.includes(id));

test('every button is there once, with everything its presses do', () => {
  const { controls } = resolve({});
  const { rows } = help();
  assert.deepEqual(rows.flatMap(r => r.controls).sort(), C.PRESSABLE.map(c => c.id).sort());
  for (const { id } of C.PRESSABLE) {
    const does = row(rows, id).does.map(d => d.gesture);
    assert.deepEqual(does, C.fieldsFor(id).filter(g => controls[id][g] && controls[id][g] !== 'none'), id);
  }
  assert.deepEqual(row(rows, 'key14').does.map(d => [d.how, d.what]), [['Tap', 'Plan'], ['Hold', 'Review']]);
  assert.equal(row(rows, 'key14').name, 'Plan');
  assert.deepEqual(row(rows, 'key9').does.map(d => d.about), ['Deny the open card.', 'Clear the message box.']);
  const call = row(rows, 'round1').does.find(d => d.gesture === 'double');
  assert.match(call.about, /again to end it\.$/);
  assert.equal(call.more, 'macOS only.');
});

test('buttons that do the same share a row, and each has a key of the keyboard', () => {
  const { rows } = help();
  assert.deepEqual(row(rows, 'key3').controls, ['key2', 'key3', 'key4', 'key5', 'key6']);
  const onKeyboard = Object.values(KEYBOARD).map(([id]) => id);
  for (const r of rows) for (const id of r.controls) assert.ok(onKeyboard.includes(id), id);
});

test('it follows the layout, for every action there is, and the language', () => {
  for (const name of Object.keys(ACTIONS).filter(n => n !== 'none')) {
    const { rows } = help({ controls: { key7: { face: 'new', single: 'new', double: name } } });
    const double = row(rows, 'key7')?.does.find(d => d.gesture === 'double');
    if (double) assert.ok(double.what && !double.what.startsWith('action.'), name);
  }
  L.apply({ language: 'it' });
  const { rows } = help();
  L.apply({ language: 'en' });
  assert.equal(row(rows, 'key14').does[1].how, 'Tieni premuto');
});

test('inside a project or the assistant it says what the keys do there', () => {
  const src = ['project-page', 'assistant-page'].map(f => require('node:fs').readFileSync(require.resolve(`../src/${f}`), 'utf8')).join('');
  const own = new Set([...src.matchAll(/case '((?:focus|assistant)\.\w+)'/g)].map(m => m[1]));
  assert.ok(own.size > 8);
  for (const name of own) {
    const { rows } = helpOf(id => (id === 'key1' ? { face: name, single: name } : {}));
    const [{ about }] = row(rows, 'key1').does;
    assert.ok(about && !/^(about|inside)/.test(about), name);
  }
  const { rows } = helpOf(id => (id === 'key1' ? { face: 'assistant.back', single: 'focus.back' } : { face: 'assistant.empty' }));
  assert.deepEqual(rows.slice(0, 2).map(r => r.name), ['Back', 'Empty']);
});
