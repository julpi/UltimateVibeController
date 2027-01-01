// The shipped default layout is the pad as it was before layouts existed. The old keymap.js is
// frozen here, as literals, so the default cannot drift from it unnoticed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve, DEFAULT } = require('../src/layout');
const { ACTIONS, LEGACY } = require('../src/actions');
const C = require('../src/controls');
const { TEXTS } = require('../src/locale');

// src/keymap.js as of a9974d6 (2026-12-21).
const GRID = [
  ['slot', 'slot', 'slot'],
  ['slot', 'slot', 'slot'],
  ['new', 'approve', 'reject'],
  ['ship', 'next', 'project'],
  ['model', 'plan', 'page'],
];
const ROUND = ['voice', 'stop'];
const STRIP = ['voice', 'stop', 'effort'];
const HOLD_ACTIONS = new Set(['slot', 'reject', 'plan', 'model', 'project', 'page', 'voice']);
const HOLD_MS = 700;
// main.js DEFAULT_GESTURES as of a9974d6.
const DEFAULT_GESTURES = { knob: { triple: 'fireworks' } };

// What one old action on a control became: its tap, and its hold if it had one.
function binding(old) {
  const b = { face: old, single: LEGACY[old][0] };
  if (HOLD_ACTIONS.has(old)) b.long = LEGACY[old][1];
  return b;
}

function expected() {
  const controls = {};
  let slot = 0;
  GRID.flat().forEach((old, i) => {
    const b = binding(old);
    if (old === 'slot') {
      slot++;
      controls[`key${i + 1}`] = { face: 'slot', slot, single: b.single, long: b.long };
    } else controls[`key${i + 1}`] = b;
  });
  ROUND.forEach((old, i) => { controls[`round${i + 1}`] = binding(old); });
  // Added since (2026-12-29): Voice pressed twice starts a call.
  controls.round1.double = 'voice.call';
  // Added since (2026-12-31): the assistant takes the first session key where an app has one.
  controls.key1.assistant = true;
  controls.knob = { ...DEFAULT_GESTURES.knob, left: 'effort.down', right: 'effort.up' };
  STRIP.forEach((face, i) => { controls[`strip${i + 1}`] = { face }; });
  return controls;
}

test('the default layout is the old keymap, plus the Voice double press and the assistant key', () => {
  assert.deepEqual(resolve({}).controls, expected());
});

test('six slots per page, as before', () => {
  assert.equal(resolve({}).slotsPerPage, GRID.flat().filter(a => a === 'slot').length);
});

test('the pad is 3 x 5 with the same hold time', () => {
  assert.equal(C.COLS, GRID[0].length);
  assert.equal(C.ROWS, GRID.length);
  assert.equal(C.HOLD_MS, HOLD_MS);
});

test('every action in the default layout exists', () => {
  for (const [id, b] of Object.entries(DEFAULT.controls)) {
    for (const g of [...C.GESTURES, ...C.TURNS]) if (b[g]) assert.ok(ACTIONS[b[g]], `${id}.${g}: ${b[g]}`);
  }
});

test('every control in the default layout exists on the pad', () => {
  for (const id of Object.keys(DEFAULT.controls)) assert.ok(C.BY_ID[id], id);
  for (const c of C.ALL) assert.ok(DEFAULT.controls[c.id], `${c.id} missing from the default`);
});

test('every action has a label, a description and a face', () => {
  for (const [name, a] of Object.entries(ACTIONS)) {
    assert.ok(TEXTS.en[`action.${name}`], `${name} label`);
    assert.ok(TEXTS.en[`about.${name}`], `${name} description`);
    assert.ok(a.face, `${name} face`);
    assert.equal(typeof a.run, 'function', `${name} run`);
  }
});

test('every old action name still resolves', () => {
  for (const [old, pair] of Object.entries(LEGACY)) for (const n of pair) assert.ok(ACTIONS[n], `${old} -> ${n}`);
});

test('old "gestures" settings fold into the layout per face', () => {
  const r = resolve({ gestures: { plan: { double: 'ship' }, knob: { triple: 'model' }, slot: { double: 'none' }, approve: { long: 'stop' } } });
  assert.equal(r.controls.key14.double, 'ship');
  assert.equal(r.controls.knob.triple, 'model.next');
  for (let i = 1; i <= 6; i++) assert.equal(r.controls[`key${i}`].double, 'none');
  assert.equal(r.controls.key8.long, 'stop');
  assert.deepEqual(r.problems, []);
});

test('an unknown action in "gestures" does nothing and is reported', () => {
  const r = resolve({ gestures: { plan: { double: 'teleport' } } });
  assert.equal(r.controls.key14.double, 'none');
  assert.equal(r.problems.length, 1);
});

test('the default layout file is not changed by resolving', () => {
  resolve({ gestures: { plan: { double: 'ship' } } });
  assert.equal(DEFAULT.controls.key14.double, undefined);
});

test('an empty old "gestures" value keeps the tap or hold, and unbinds a double or triple', () => {
  const r = resolve({ gestures: { plan: { long: null, single: '' }, knob: { triple: null } } });
  assert.equal(r.controls.key14.long, 'code-review');
  assert.equal(r.controls.key14.single, 'plan');
  assert.equal(r.controls.knob.triple, undefined);
});

test('an inherited name in "gestures" is unknown', () => {
  const r = resolve({ gestures: { plan: { double: 'constructor' } } });
  assert.equal(r.controls.key14.double, 'none');
  assert.equal(r.problems.length, 1);
});
