// The files written for layout editors: the schema accepts exactly what the deck reads without a
// problem, and the catalogue lists every action and control.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { actionsJson, schema } = require('../src/editor-files');
const { resolve, DEFAULT } = require('../src/layout');
const { ACTIONS } = require('../src/actions');
const C = require('../src/controls');

// The part of JSON Schema the layout schema uses, enough to check documents against it.
function valid(s, v) {
  if (s.anyOf) return s.anyOf.some(x => valid(x, v));
  if ('const' in s) return v === s.const;
  if (s.enum) return s.enum.includes(v);
  if (s.type === 'null') return v === null;
  if (s.type === 'integer') return Number.isInteger(v) && (s.minimum === undefined || v >= s.minimum);
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && s.properties[k]) { if (!valid(s.properties[k], x)) return false; }
      else if (s.additionalProperties === false) return false;
    }
    return true;
  }
  return true;
}
const S = schema();
const layout = controls => ({ version: 1, controls });

test('the default layout and the sample config\'s layout are valid', () => {
  assert.ok(valid(S, DEFAULT));
  assert.ok(valid(S, require('../config.example.json').layout));
});

test('what the schema accepts, the deck reads without a problem', () => {
  const docs = [
    layout({ key7: { single: 'approve' }, key8: null, knob: { left: 'page.toggle', right: null } }),
    layout({ key14: { face: 'plan', single: 'plan', double: 'ship', triple: 'fireworks', long: 'code-review' } }),
    layout({ strip3: { face: 'blank' }, round2: { single: 'next', long: 'none' } }),
  ];
  for (const d of docs) {
    assert.ok(valid(S, d), JSON.stringify(d));
    assert.deepEqual(resolve({ layout: d }).problems, [], JSON.stringify(d));
  }
});

test('the schema refuses what the deck would report', () => {
  const bad = [
    layout({ key16: { single: 'ship' } }),
    layout({ key7: { single: 'teleport' } }),
    layout({ key7: { single: 'new', left: 'next' } }),
    layout({ key1: { face: 'slot', slot: 0 } }),
    layout({ key7: { face: 'rocket' } }),
    layout({ strip1: { face: 'stop', single: 'stop' } }),
    { version: 2, controls: {} },
    { controls: {}, pages: [] },
  ];
  for (const d of bad) {
    assert.equal(valid(S, d), false, JSON.stringify(d));
    assert.ok(resolve({ layout: d }).problems.length > 0, JSON.stringify(d));
  }
});

test('the catalogue lists every action, every control, the default layout', () => {
  const j = actionsJson();
  assert.deepEqual(j.actions.map(a => a.name).sort(), Object.keys(ACTIONS).sort());
  assert.deepEqual(j.controls.map(c => c.id), C.ALL.map(c => c.id));
  assert.deepEqual(j.defaultLayout, DEFAULT);
  for (const a of j.actions) assert.ok(a.label && a.description && a.face, a.name);
});

test('the README lists every action', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  for (const name of Object.keys(ACTIONS)) assert.ok(readme.includes(`| \`${name}\` |`), name);
});
