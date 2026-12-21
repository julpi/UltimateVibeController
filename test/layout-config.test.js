// The "layout" section of config.json: merged per control over the default, checked, and never
// fatal. One test per row of the limit-cases table in docs/plans/configurable-layout.md, where
// the row is decided.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve, DEFAULT } = require('../src/layout');

const D = DEFAULT.controls;
const withLayout = (controls, extra = {}) => resolve({ layout: { version: 1, controls }, ...extra });

test('no layout section: the default layout', () => {
  const r = resolve({});
  assert.deepEqual(r.controls, D);
  assert.deepEqual(r.problems, []);
});

test('a control listed replaces its default as a whole; the rest stay default', () => {
  const r = withLayout({ key14: { face: 'plan', single: 'plan', double: 'ship' } });
  assert.deepEqual(r.controls.key14, { face: 'plan', single: 'plan', double: 'ship' });
  for (const id of Object.keys(D)) if (id !== 'key14') assert.deepEqual(r.controls[id], D[id], id);
  assert.deepEqual(r.problems, []);
});

test('swapping two keys swaps what they do and show', () => {
  const r = withLayout({ key7: D.key8, key8: D.key7 });
  assert.equal(r.controls.key7.face, 'approve');
  assert.equal(r.controls.key8.single, 'new');
  assert.deepEqual(r.problems, []);
});

test('the face follows the single action when not given', () => {
  const r = withLayout({ key7: { single: 'approve' }, key8: { single: 'model.next' }, key10: { long: 'ship' } });
  assert.equal(r.controls.key7.face, 'approve');
  assert.equal(r.controls.key8.face, 'model');
  assert.equal(r.controls.key10.face, 'blank');
});

test('a key with nothing bound is dark', () => {
  const r = withLayout({ key7: null, key8: {} });
  assert.deepEqual(r.controls.key7, { face: 'blank' });
  assert.deepEqual(r.controls.key8, { face: 'blank' });
  assert.deepEqual(r.problems, []);
});

test('unknown action: that gesture does nothing, reported', () => {
  const r = withLayout({ key14: { face: 'plan', single: 'plan', double: 'teleport', triple: 'constructor' } });
  assert.deepEqual(r.controls.key14, { face: 'plan', single: 'plan' });
  assert.equal(r.problems.length, 2);
  assert.match(r.problems[0], /key14\.double.*teleport/);
});

test('null or "" on a gesture: nothing there, no problem', () => {
  const r = withLayout({ key14: { face: 'plan', single: 'plan', long: null, double: '' } });
  assert.deepEqual(r.controls.key14, { face: 'plan', single: 'plan' });
  assert.deepEqual(r.problems, []);
});

test('old action names are accepted as their tap', () => {
  const r = withLayout({ key14: { single: 'plan', long: 'model' } });
  assert.equal(r.controls.key14.long, 'model.next');
  assert.deepEqual(r.problems, []);
});

test('unknown control (key16): ignored, reported', () => {
  const r = withLayout({ key16: { single: 'ship' } });
  assert.deepEqual(r.controls, D);
  assert.match(r.problems[0], /key16.*no such control/);
});

test('a gesture a control does not have: ignored, reported', () => {
  const r = withLayout({ key7: { single: 'new', left: 'effort.up' }, strip1: { face: 'stop', single: 'stop' } });
  assert.deepEqual(r.controls.key7, { face: 'new', single: 'new' });
  assert.deepEqual(r.controls.strip1, { face: 'stop' });
  assert.equal(r.problems.length, 2);
});

test('a long press bound to an action with no hold meaning runs it on hold', () => {
  const r = withLayout({ key8: { single: 'approve', long: 'ship' } });
  assert.equal(r.controls.key8.long, 'ship');
});

test('knob turns can be rebound', () => {
  const r = withLayout({ knob: { triple: 'fireworks', left: 'page.toggle', right: 'next' } });
  assert.deepEqual(r.controls.knob, { triple: 'fireworks', left: 'page.toggle', right: 'next' });
  assert.equal(r.controls.strip3.face, 'effort', 'strip 3 keeps its own face');
});

test('slot keys: slot number required, positive integer', () => {
  const r = withLayout({
    key1: { face: 'slot', single: 'slot.jump' },
    key2: { face: 'slot', slot: 0, single: 'slot.jump' },
    key3: { face: 'slot', slot: 2.5, single: 'slot.jump' },
    key4: { face: 'slot', slot: 40, single: 'slot.jump', long: 'slot.hide' },
  });
  assert.equal(r.controls.key1.face, 'blank');
  assert.equal(r.controls.key1.single, undefined, 'a slot action without a slot is dropped');
  assert.equal(r.controls.key2.face, 'blank');
  assert.equal(r.controls.key3.face, 'blank');
  assert.deepEqual(r.controls.key4, { face: 'slot', slot: 40, single: 'slot.jump', long: 'slot.hide' });
  // key1: no slot, and its slot action; key2 and key3: a bad number, no slot, and the action.
  assert.equal(r.problems.length, 8);
});

test('a slot action on a non-slot face takes the control\'s slot', () => {
  const r = withLayout({ key14: { face: 'plan', slot: 3, single: 'plan', long: 'slot.jump' } });
  assert.deepEqual(r.controls.key14, { face: 'plan', slot: 3, single: 'plan', long: 'slot.jump' });
  assert.deepEqual(r.problems, []);
});

test('page 2 adds the highest slot number on page 1', () => {
  assert.equal(withLayout({ key3: { single: 'new' } }).slotsPerPage, 6, 'removing a slot key shifts nothing');
  assert.equal(withLayout({ key7: { face: 'slot', slot: 7, single: 'slot.jump' } }).slotsPerPage, 7);
  const none = {};
  for (let i = 1; i <= 6; i++) none[`key${i}`] = null;
  assert.equal(withLayout(none).slotsPerPage, 6);
});

test("unknown face: the single action's face (a strip: blank), reported", () => {
  const r = withLayout({ key7: { face: 'rocket', single: 'new' }, strip2: { face: 'model' } });
  assert.equal(r.controls.key7.face, 'new');
  assert.equal(r.controls.key7.single, 'new');
  assert.equal(r.controls.strip2.face, 'blank');
  assert.equal(r.problems.length, 2);
});

test('a strip entry without a face keeps the default face', () => {
  assert.equal(withLayout({ strip2: {} }).controls.strip2.face, 'stop');
});

test('a control entry that is not an object keeps its default, reported', () => {
  const r = withLayout({ key7: 'approve', key8: [1] });
  assert.deepEqual(r.controls.key7, D.key7);
  assert.deepEqual(r.controls.key8, D.key8);
  assert.equal(r.problems.length, 2);
});

test('a layout that is not an object, or controls that are not: default, reported', () => {
  for (const layout of ['x', 3, [], { controls: 'x' }, { controls: [] }]) {
    const r = resolve({ layout });
    assert.deepEqual(r.controls, D, JSON.stringify(layout));
    assert.equal(r.problems.length, 1, JSON.stringify(layout));
  }
  assert.deepEqual(resolve({ layout: null }).problems, []);
});

test('another version is read as version 1, reported; unknown top-level keys too', () => {
  const r = resolve({ layout: { version: 2, pages: [], controls: { key7: { single: 'ship' } } } });
  assert.equal(r.controls.key7.single, 'ship');
  assert.equal(r.problems.length, 2);
});

test('old "gestures" fold into the controls the layout does not set', () => {
  const r = resolve({
    gestures: { plan: { double: 'ship' }, approve: { double: 'stop' } },
    layout: { controls: { key14: { face: 'plan', single: 'plan' } } },
  });
  assert.equal(r.controls.key14.double, undefined, 'the layout entry is taken as written');
  assert.equal(r.controls.key8.double, 'stop');
});

test('old "gestures" follow a face the layout moved', () => {
  const r = resolve({ gestures: { plan: { double: 'ship' } }, layout: { controls: { key14: { single: 'new' }, key7: { single: 'next' } } } });
  // key14 is set by the layout, so the old Plan double does not apply anywhere: no other key shows Plan.
  assert.equal(r.controls.key14.double, undefined);
  for (const b of Object.values(r.controls)) assert.notEqual(b.double, 'ship');
});

test('resolving never changes the default', () => {
  const before = JSON.stringify(DEFAULT);
  withLayout({ key7: null, key14: { single: 'ship', double: 'plan' } }, { gestures: { slot: { double: 'none' } } });
  assert.equal(JSON.stringify(DEFAULT), before);
});

test('the sample config\'s layout section resolves to the default, with no problems', () => {
  const sample = require('../config.example.json');
  const r = resolve({ layout: sample.layout });
  assert.deepEqual(r.controls, D);
  assert.deepEqual(r.problems, []);
});

test('inherited names are not controls', () => {
  const r = resolve({ layout: { controls: { constructor: { single: 'ship' }, toString: null } } });
  assert.equal(r.problems.length, 2, r.problems.join(' | '));
  assert.ok(!Object.hasOwn(r.controls, 'constructor'));
});

test('the page offset counts slots on any control, not only slot faces', () => {
  assert.equal(resolve({ layout: { controls: { round1: { single: 'slot.jump', slot: 7 } } } }).slotsPerPage, 7);
  assert.equal(resolve({ layout: { controls: { key7: { face: 'slot', slot: 9 } } } }).slotsPerPage, 9);
});

test('a slot only counts where something uses it', () => {
  const strip = resolve({ layout: { controls: { strip1: { face: 'voice', slot: 12 } } } });
  assert.equal(strip.slotsPerPage, 6);
  assert.ok(strip.problems.some(p => /strip1\.slot: a strip screen only takes a face/.test(p)), strip.problems.join(' | '));
  const unused = resolve({ layout: { controls: { key7: { single: 'new', slot: 12 } } } });
  assert.equal(unused.slotsPerPage, 6);
  assert.equal(unused.controls.key7.slot, undefined);
  assert.ok(unused.problems.some(p => /key7\.slot: nothing on this control uses a slot/.test(p)));
});

test('page 2 exists only while a control switches to it', () => {
  assert.equal(resolve({}).pages, 2);
  const r = resolve({ layout: { controls: { key15: { single: 'app.cycle' } } } });
  assert.equal(r.pages, 1);
  assert.deepEqual(r.reach, [0, 1, 2, 3, 4, 5]);
  assert.equal(resolve({ layout: { controls: { key15: { single: 'app.cycle' }, knob: { double: 'page.toggle' } } } }).pages, 2);
});

test('only keys show a slot face', () => {
  const r = resolve({ layout: { controls: { round1: { face: 'slot', slot: 7 } } } });
  assert.ok(r.problems.some(p => /round1\.face: only keys show a slot/.test(p)), r.problems.join(' | '));
  assert.equal(r.slotsPerPage, 6);
  assert.equal(r.controls.round1.slot, undefined);
  // A round button may still act on a slot.
  assert.equal(resolve({ layout: { controls: { round1: { single: 'slot.jump', slot: 7 } } } }).slotsPerPage, 7);
});
