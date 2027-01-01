// The "layout" section of config.json: merged per control over the default, checked, and never
// fatal. One test per row of the limit-cases table in docs/plans/configurable-layout.md, where
// the row is decided.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve, DEFAULT } = require('../src/layout');

// The default as resolved: the assistant's key is a session key, marked.
const D = { ...DEFAULT.controls, key1: { face: 'slot', slot: 1, single: 'slot.jump', long: 'slot.hide', assistant: true } };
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

test('unknown action: the control is turned off, reported (D5)', () => {
  const r = withLayout({ key14: { face: 'plan', single: 'plan', double: 'teleport', triple: 'constructor' }, knob: { left: 'teleport' } });
  assert.deepEqual(r.controls.key14, { face: 'blank' });
  assert.deepEqual(r.controls.knob, {});
  assert.equal(r.problems.length, 3);
  assert.match(r.problems[0], /key14\.double.*teleport.*key14 turned off/);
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

test('slot keys: slot number required, positive integer; else off', () => {
  const r = withLayout({
    key1: { face: 'slot', single: 'slot.jump' },
    key2: { face: 'slot', slot: 0, single: 'slot.jump' },
    key3: { face: 'slot', slot: 2.5, single: 'slot.jump' },
    key7: { single: 'new', long: 'slot.hide' },
  });
  for (const id of ['key1', 'key2', 'key3', 'key7']) assert.deepEqual(r.controls[id], { face: 'blank' }, id);
  assert.equal(r.problems.length, 4, r.problems.join(' | '));
});

test('sessions on a page are numbered without gaps, in slot order (D3)', () => {
  const r = withLayout({ key3: null, key4: { face: 'slot', slot: 40, single: 'slot.jump' } });
  assert.deepEqual(['key1', 'key2', 'key5', 'key6', 'key4'].map(id => r.controls[id].slot), [1, 2, 3, 4, 5]);
  assert.equal(r.slotsPerPage, 5);
  assert.deepEqual(r.reach, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(r.problems, []);
});

test('the same slot on two keys: the first in key order keeps it, the later is off (D1)', () => {
  const r = withLayout({ key7: { face: 'slot', slot: 3, single: 'slot.jump' } });
  assert.equal(r.controls.key3.slot, 3);
  assert.deepEqual(r.controls.key7, { face: 'blank' });
  assert.match(r.problems[0], /key7: slot 3 is already on key3; key7 turned off/);
  // Even when the first one is the one the file sets and the later one a default.
  const early = withLayout({ key1: { face: 'slot', slot: 3, single: 'slot.jump' } });
  assert.deepEqual(early.controls.key3, { face: 'blank' });
  assert.equal(early.slotsPerPage, 5);
});

test('pages: 1 to 10, two by default (D3)', () => {
  const pages = (p, controls = {}) => resolve({ layout: { pages: p, controls } });
  assert.equal(pages(10).pages, 10);
  assert.equal(pages(10, { key6: null }).reach.length, 50, '5 session keys, 10 pages');
  assert.equal(pages(1).pages, 1);
  for (const bad of [0, 11, 2.5, '3', null]) {
    assert.equal(pages(bad).pages, 2, String(bad));
    assert.equal(pages(bad).problems.length, 1, String(bad));
  }
  assert.equal(pages(4, { key15: { single: 'app.cycle' }, knob: { left: 'page.prev', right: 'page.toggle' } }).pages, 4);
});

test('a slot action on a non-slot face takes the control\'s slot', () => {
  const r = withLayout({ key14: { face: 'plan', slot: 3, single: 'plan', long: 'slot.jump' } });
  assert.deepEqual(r.controls.key14, { face: 'plan', slot: 3, single: 'plan', long: 'slot.jump' });
  assert.deepEqual(r.problems, []);
});

test('a page is as large as the number of session keys', () => {
  assert.equal(withLayout({ key3: { single: 'new' } }).slotsPerPage, 5);
  assert.equal(withLayout({ key7: { face: 'slot', slot: 7, single: 'slot.jump' } }).slotsPerPage, 7);
  const none = {};
  for (let i = 1; i <= 6; i++) none[`key${i}`] = null;
  const r = withLayout(none);
  assert.deepEqual([r.slotsPerPage, r.pages, r.reach.length], [0, 1, 0]);
});

test('unknown face: the control is turned off, reported (D5)', () => {
  const r = withLayout({ key7: { face: 'rocket', single: 'new' }, strip2: { face: 'rocket' } });
  assert.deepEqual(r.controls.key7, { face: 'blank' });
  assert.deepEqual(r.controls.strip2, { face: 'blank' });
  assert.equal(r.problems.length, 2);
});

test('a strip entry without a face keeps the default face', () => {
  assert.equal(withLayout({ strip2: {} }).controls.strip2.face, 'stop');
});

test('a control entry that is not an object is turned off, reported (D5)', () => {
  const r = withLayout({ key7: 'approve', key8: [1] });
  assert.deepEqual(r.controls.key7, { face: 'blank' });
  assert.deepEqual(r.controls.key8, { face: 'blank' });
  assert.equal(r.problems.length, 2);
});

test('a layout that is not an object, or controls that are not: default, as an error (D5)', () => {
  for (const layout of ['x', 3, [], { controls: 'x' }, { controls: [] }]) {
    const r = resolve({ layout });
    assert.deepEqual(r.controls, D, JSON.stringify(layout));
    assert.match(r.error, /not an object/, JSON.stringify(layout));
  }
  assert.equal(resolve({ layout: null }).error, null);
  assert.equal(resolve({}).error, null);
});

test('another version is read as version 1, reported; unknown top-level keys too', () => {
  const r = resolve({ layout: { version: 2, sheets: [], controls: { key7: { single: 'ship' } } } });
  assert.equal(r.controls.key7.single, 'ship');
  assert.equal(r.problems.length, 2);
});

test('old "gestures" fold into the controls the layout does not set', () => {
  const r = resolve({
    gestures: { plan: { double: 'ship' }, ship: { double: 'stop' } },
    layout: { controls: { key14: { face: 'plan', single: 'plan' } } },
  });
  assert.equal(r.controls.key14.double, undefined, 'the layout entry is taken as written');
  assert.equal(r.controls.key10.double, 'stop');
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

test('a page counts sessions reached by any control, not only slot faces', () => {
  assert.equal(resolve({ layout: { controls: { round1: { single: 'slot.jump', slot: 7 } } } }).slotsPerPage, 7);
  // The same session from a second place is no second session.
  const r = resolve({ layout: { controls: { round1: { single: 'slot.jump', slot: 2 } } } });
  assert.equal(r.slotsPerPage, 6);
  assert.equal(r.controls.round1.slot, 2);
  assert.deepEqual(r.problems, []);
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

test('strip widgets: three single ones, one full, or a wide one and a single (D2)', () => {
  const strips = controls => { const r = withLayout(controls); return { s: [1, 2, 3].map(i => r.controls[`strip${i}`]), problems: r.problems }; };
  const under = id => ({ face: 'blank', covered: id });
  assert.deepEqual(strips({ strip1: { face: 'sessions', span: 3 } }), { s: [{ face: 'sessions', span: 3 }, under('strip1'), under('strip1')], problems: [] });
  assert.deepEqual(strips({ strip1: { face: 'effort', span: 2 } }), { s: [{ face: 'effort', span: 2 }, under('strip1'), D.strip3], problems: [] });
  assert.deepEqual(strips({ strip2: { face: 'model', span: 2 } }), { s: [D.strip1, { face: 'model', span: 2 }, under('strip2')], problems: [] });
  assert.deepEqual(strips({ strip1: { face: 'page', span: 1 } }).s[0], { face: 'page' });
});

test('strip widgets that overlap or do not fit are turned off, reported', () => {
  const both = withLayout({ strip1: { face: 'effort', span: 2 }, strip2: { face: 'model', span: 2 } });
  assert.deepEqual(both.controls.strip2, { face: 'blank', covered: 'strip1' });
  assert.deepEqual(both.controls.strip3, D.strip3);
  assert.match(both.problems[0], /strip2: under strip1/);
  // Making room explicitly is no mistake.
  assert.deepEqual(withLayout({ strip1: { face: 'effort', span: 2 }, strip2: null }).problems, []);
  for (const [id, span] of [['strip3', 2], ['strip2', 3], ['strip1', 4], ['strip1', 0], ['strip1', '2']]) {
    const r = withLayout({ [id]: { face: 'effort', span } });
    assert.deepEqual(r.controls[id], { face: 'blank' }, `${id} ${span}`);
    assert.equal(r.problems.length, 1);
  }
});

test('pictures: an image on any key, a symbol and a name only where nothing is live (D6)', () => {
  const r = withLayout({
    key1: { face: 'slot', slot: 1, single: 'slot.jump', image: 'a.png' },
    key7: { single: 'new', icon: 'b.svg', label: 'Start' },
    key10: { single: 'ship', image: 'c.jpg', label: '' },
    key11: { image: 'd.png' },
  });
  assert.equal(r.controls.key1.image, 'a.png');
  assert.deepEqual(r.controls.key7, { face: 'new', single: 'new', icon: 'b.svg', label: 'Start' });
  assert.equal(r.controls.key10.label, '');
  assert.deepEqual(r.controls.key11, { face: 'blank', image: 'd.png' });
  assert.deepEqual(r.problems, []);
});

test('a picture mistake costs the picture, not the key', () => {
  const r = withLayout({
    key1: { face: 'slot', slot: 1, single: 'slot.jump', icon: 'a.png', label: 'x' },
    key7: { single: 'new', image: 7 },
    key10: { single: 'ship', image: 'c.jpg', icon: 'd.svg' },
    round1: { single: 'ship', image: 'c.jpg' },
  });
  assert.deepEqual(r.controls.key1, { face: 'slot', slot: 1, single: 'slot.jump' });
  assert.deepEqual(r.controls.key7, { face: 'new', single: 'new' });
  assert.deepEqual(r.controls.key10, { face: 'ship', single: 'ship', image: 'c.jpg' });
  assert.deepEqual(r.controls.round1, { face: 'ship', single: 'ship' });
  assert.equal(r.problems.length, 5, r.problems.join(' | '));
});

test('a control that says Reject never approves, whichever press, app or older setting asks for it', () => {
  const r = resolve({
    gestures: { reject: { triple: 'approve' } },
    layout: {
      version: 1,
      controls: { key7: { single: 'reject', long: 'approve', double: 'ship' }, key8: { face: 'reject', single: 'approve' }, round1: { single: 'reject', double: 'approve' }, knob: { single: 'reject', left: 'approve', long: 'stop' } },
      apps: { codex: { controls: { key10: { single: 'reject', triple: 'approve' } } } },
    },
  });
  assert.deepEqual(r.controls.key7, { face: 'reject', single: 'reject' });
  assert.deepEqual(r.controls.key8, { face: 'reject' });
  assert.deepEqual(r.controls.round1, { face: 'reject', single: 'reject' });
  assert.deepEqual(r.controls.knob, { single: 'reject', long: 'stop' });
  assert.equal(r.controls.key9.triple, undefined);
  assert.equal(r.apps.codex.controls.key10.triple, undefined);
  for (const where of ['key7.long', 'key8.single', 'round1.double', 'knob.left', 'key9.triple', 'key10.triple']) assert.ok(r.problems.some(p => p.includes(where) && /Reject/.test(p)), where);
  // The other way round is no danger.
  assert.equal(resolve({ layout: { version: 1, controls: { key7: { single: 'approve', long: 'reject' } } } }).controls.key7.long, 'reject');
});

test('a tap that answers a request has no double or triple press: it could not tell them apart in time', () => {
  const r = resolve({ gestures: { approve: { double: 'stop' } }, layout: { version: 1, controls: { key7: { single: 'approve', double: 'ship', long: 'stop' }, round1: { single: 'reject', triple: 'ship' }, knob: { single: 'approve', double: 'stop', left: 'ship' } } } });
  assert.deepEqual(r.controls.key7, { face: 'approve', single: 'approve', long: 'stop' });
  assert.deepEqual(r.controls.round1, { face: 'reject', single: 'reject' });
  assert.deepEqual(r.controls.knob, { single: 'approve', left: 'ship' });
  assert.equal(r.controls.key8.double, undefined);
  for (const where of ['key7.double', 'round1.triple', 'knob.double', 'key8.double']) assert.ok(r.problems.some(p => p.includes(where)), where);
});

test('"none" as the double or triple press of an answer is left out too, without a word: it would hold the tap up', () => {
  const r = resolve({ layout: { version: 1, controls: { key7: { single: 'approve', double: 'none' }, knob: { single: 'reject', double: 'none', triple: 'none', left: 'ship' } } } });
  assert.deepEqual(r.controls.key7, { face: 'approve', single: 'approve' });
  assert.deepEqual(r.controls.knob, { single: 'reject', left: 'ship' });
  assert.deepEqual(r.problems, []);
});

test('a name that shows nothing is no name: the key keeps its own, and only "" takes it away', () => {
  const r = resolve({ layout: { version: 1, controls: { key7: { single: 'reject', label: '   ' }, key8: { single: 'ship', label: '\u200b\u00a0' }, key9: { single: 'plan', label: '' }, key10: { single: 'new', label: ' Go ' } } } });
  assert.ok(!('label' in r.controls.key7) && !('label' in r.controls.key8));
  assert.equal(r.controls.key9.label, '');
  assert.equal(r.controls.key10.label, ' Go ');
  assert.deepEqual(r.problems.map(p => p.split(':')[0]), ['layout.controls.key7.label', 'layout.controls.key8.label']);
});
