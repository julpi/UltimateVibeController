// A layout per app: what one app changes over the common layout, and that nothing leaks between them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve, forApp, reachWith, APPS, DEFAULT } = require('../src/layout');
const { listProviders } = require('../src/providers');
const E = require('../src/editor-files');

const DOT = { single: 'assistant.open' };
const layout = l => resolve({ layout: { version: 1, ...l } });

test('the apps are the providers', () => {
  assert.deepEqual([...APPS].sort(), listProviders().map(p => p.id).sort());
});

test('without "apps", every app uses the common layout', () => {
  const r = layout({ controls: { key7: null } });
  assert.deepEqual(r.apps, {});
  for (const a of APPS) assert.equal(forApp(r, a), r);
});

test('the assistant on key2 in Codex only: key1 is a plain session key there', () => {
  const r = layout({ apps: { codex: { controls: { key2: DOT } } } });
  assert.deepEqual(r.problems, [], 'moving it off the default key is no mistake');
  const codex = forApp(r, 'codex');
  assert.equal(codex.assistant, 'key2');
  assert.deepEqual(codex.controls.key1, { face: 'slot', slot: 1, single: 'slot.jump', long: 'slot.hide' });
  assert.equal(codex.controls.key2.slot, 2);
  assert.equal(codex.slotsPerPage, 6);
  assert.deepEqual(reachWith(codex, true), [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const claude = forApp(r, 'claude');
  assert.equal(claude.slotsPerPage, 6);
  assert.deepEqual(claude.controls, resolve({}).controls);
});

test('an app lays its part over the common one, not over the default', () => {
  const r = layout({
    pages: 4,
    controls: { key7: { single: 'ship' }, key8: { single: 'plan' } },
    apps: { codex: { controls: { key8: { single: 'new' } } }, claude: { pages: 1 } },
  });
  const codex = forApp(r, 'codex');
  assert.equal(codex.controls.key7.single, 'ship');
  assert.equal(codex.controls.key8.single, 'new');
  assert.equal(codex.pages, 4);
  assert.equal(r.controls.key8.single, 'plan');
  assert.equal(forApp(r, 'claude').pages, 1);
  assert.equal(forApp(r, 'antigravity').pages, 4);
});

test('the older "gestures" setting reaches the apps too, except the controls they set', () => {
  const r = resolve({ gestures: { plan: { double: 'ship' } }, layout: { apps: { codex: { controls: { key14: { single: 'new' } } }, claude: {} } } });
  assert.equal(forApp(r, 'claude').controls.key14.double, 'ship');
  assert.equal(forApp(r, 'codex').controls.key14.double, undefined);
});

test('a mistake is named once, with where it is, and costs only that part', () => {
  const r = layout({
    controls: { key7: { single: 'launch' } },
    apps: {
      codex: { pages: 99, extra: 1, controls: { key8: { single: 'teleport' }, key16: {}, key9: { face: 'slot', slot: 1, single: 'slot.jump' } } },
      claude: { controls: [] }, antigravity: 'x', cursor: {},
    },
  });
  assert.equal(r.error, null);
  const has = s => r.problems.filter(p => p.startsWith(s)).length;
  assert.equal(has('layout.controls.key7.single: unknown action'), 1);
  assert.equal(r.problems.filter(p => p.includes('launch')).length, 1);
  for (const s of ['layout.apps.codex.pages:', 'layout.apps.codex.extra:', 'layout.apps.codex.controls.key8.single: unknown action', 'layout.apps.codex.controls.key16: no such control',
    'codex: layout.controls.key9: slot 1 is already on key1', 'layout.apps.claude.controls: not an object', 'layout.apps.antigravity: not an object', 'layout.apps.cursor: no such app']) assert.equal(has(s), 1, s);
  assert.equal(r.problems.length, 9);
  assert.equal(forApp(r, 'codex').controls.key8.face, 'blank');
  assert.equal(forApp(r, 'codex').pages, 2);
  assert.equal(forApp(r, 'claude'), r);
  assert.equal(r.controls.key8.single, 'approve', 'the common layout is untouched');
  assert.equal(layout({ apps: [] }).problems.length, 1);
  assert.deepEqual(layout({ apps: { codex: null } }).problems, []);
});

test('names every object has are not apps', () => {
  const r = layout({ apps: { constructor: {} } });
  assert.equal(r.problems.length, 1);
  assert.equal(forApp(r, 'toString'), r);
});

test('a layout that cannot be read brings the default for every app', () => {
  const r = resolve({ layout: { controls: [], apps: { codex: { controls: { key1: DOT } } } } });
  assert.ok(r.error);
  assert.deepEqual(r.apps, {});
  assert.deepEqual(forApp(r, 'codex').slotsPerPage, 6);
});

test('the schema takes the same per-app parts, and editors get the list of apps', () => {
  const { apps } = E.schema().properties;
  assert.deepEqual(Object.keys(apps.properties), APPS);
  assert.equal(apps.additionalProperties, false);
  const part = apps.properties.codex.anyOf[0].properties;
  assert.deepEqual(Object.keys(part), ['pages', 'controls']);
  assert.deepEqual(new Set(Object.keys(part.controls.properties)), new Set(Object.keys(DEFAULT.controls)));
  assert.deepEqual(E.actionsDoc().apps, APPS);
});

test('a saved change to one app\'s part alone repaints', () => {
  const { createLayoutWatch } = require('../src/layout-watch');
  let cfg = {};
  let paints = 0;
  const w = createLayoutWatch({ file: '/x/config.json', loadConfig: () => cfg, configError: () => null, resolve, repaint: () => { paints++; } });
  w.check();
  cfg = { layout: { apps: { codex: { controls: { key2: DOT } } } } };
  assert.equal(w.check(), true);
  assert.equal(paints, 1);
  assert.equal(forApp(w.current(), 'codex').assistant, 'key2');
});
