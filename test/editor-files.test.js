// actions.json and layout.schema.json, the files an editor reads: built from the registry, so
// they must accept every layout the deck reads cleanly and refuse what the deck reports.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../src/controls');
const { ACTIONS } = require('../src/actions');
const { resolve, DEFAULT, KEY_FACES, STRIP_FACES } = require('../src/layout');
const E = require('../src/editor-files');

// The part of JSON Schema the layout schema uses, enough to check documents against it here
// without a dependency. Returns the paths that fail.
function check(s, v, at = '$') {
  if ('anyOf' in s) return s.anyOf.some(x => !check(x, v, at).length) ? [] : [at];
  if ('const' in s) return JSON.stringify(v) === JSON.stringify(s.const) ? [] : [at];
  if ('enum' in s) return s.enum.includes(v) ? [] : [at];
  if (s.type === 'null') return v === null ? [] : [at];
  if (s.type === 'string') return typeof v === 'string' && (!s.pattern || new RegExp(s.pattern).test(v)) ? [] : [at];
  if (s.type === 'integer') return Number.isInteger(v) && v >= (s.minimum ?? -Infinity) && v <= (s.maximum ?? Infinity) ? [] : [at];
  if (Array.isArray(s.type)) return s.type.includes(v === null ? 'null' : typeof v) ? [] : [at];
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return [at];
    const bad = [];
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && k in s.properties) bad.push(...check(s.properties[k], x, `${at}.${k}`));
      else if (s.additionalProperties === false) bad.push(`${at}.${k}`);
      else if (s.additionalProperties) bad.push(...check(s.additionalProperties, x, `${at}.${k}`));
    }
    return bad;
  }
  throw new Error(`unhandled schema at ${at}: ${JSON.stringify(s)}`);
}
const schema = E.schema();
const valid = layout => check(schema, layout);

test('the schema accepts the default layout and config.example.json', () => {
  assert.deepEqual(valid(DEFAULT), []);
  const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.example.json'), 'utf8'));
  assert.deepEqual(valid(example.layout), []);
});

test('the schema accepts the README example', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const block = /### Layout[\s\S]*?```json\n([\s\S]*?)```/.exec(readme);
  assert.ok(block, 'layout example found');
  const { layout } = JSON.parse(block[1]);
  assert.deepEqual(valid(layout), []);
  assert.deepEqual(resolve({ layout }).problems, []);
});

test('every action, face and control the deck reads is in the schema', () => {
  const controls = schema.properties.controls.properties;
  assert.deepEqual(Object.keys(controls), C.ALL.map(c => c.id));
  for (const c of C.ALL) {
    const props = controls[c.id].anyOf[0].properties;
    for (const g of C.fieldsFor(c.id)) assert.deepEqual(props[g].anyOf[0].enum, Object.keys(ACTIONS), `${c.id}.${g}`);
    const faces = c.kind === 'strip' ? STRIP_FACES : c.kind === 'knob' ? undefined : KEY_FACES.filter(f => c.kind === 'key' || !['slot', 'assistant'].includes(f));
    assert.deepEqual(props.face?.enum, faces, `${c.id}.face`);
  }
});

test('the schema refuses what the deck reports as a mistake', () => {
  const bad = {
    'unknown control': { key16: { single: 'new' } },
    'unknown action': { key7: { single: 'launch' } },
    'unknown face': { key7: { face: 'rocket' } },
    'slot on a strip': { strip1: { slot: 1 } },
    'gesture on a strip': { strip1: { single: 'new' } },
    'turn on a key': { key7: { left: 'effort.down' } },
    'slot face on a round button': { round1: { face: 'slot', slot: 1 } },
    'slot zero': { key1: { slot: 0, single: 'slot.jump' } },
    'slot not a number': { key1: { slot: '1', single: 'slot.jump' } },
    'a control as a string': { key7: 'new' },
    'a widget too wide': { strip2: { face: 'effort', span: 3 } },
    'a span on a key': { key7: { single: 'new', span: 2 } },
    'a picture on a round button': { round1: { single: 'new', image: 'a.png' } },
    'a picture that is no path': { key7: { single: 'new', image: 3 } },
  };
  for (const [what, controls] of Object.entries(bad)) {
    const layout = { version: 1, controls };
    assert.notDeepEqual(valid(layout), [], `schema accepts ${what}`);
    assert.notDeepEqual(resolve({ layout }).problems, [], `deck accepts ${what}`);
  }
  assert.notDeepEqual(valid({ version: 2, controls: {} }), []);
  for (const pages of [[], 0, 11]) assert.notDeepEqual(valid({ version: 1, pages }), []);
  for (const effortColors of ['#ffffff', { low: 'red' }, { ultra: '#12' }]) {
    assert.notDeepEqual(valid({ effortColors }), []);
    assert.notDeepEqual(resolve({ layout: { effortColors } }).problems, []);
  }
  assert.deepEqual(valid({ effortColors: { low: '#ABC', ultra: '#123abc' } }), []);
  assert.deepEqual(valid({ version: 1, name: 'Everyday' }), []);
  assert.deepEqual(valid({ version: 1, pages: 10, controls: { strip1: { face: 'sessions', span: 3 }, key7: { single: 'new', icon: 'a.svg', label: '' } } }), []);
});

test('the schema accepts null for a control and for a gesture, as the deck does', () => {
  const layout = { version: 1, controls: { key7: null, key9: { face: 'reject', single: 'reject', long: null, double: '' } } };
  assert.deepEqual(valid(layout), []);
  assert.deepEqual(resolve({ layout }).problems, []);
});

test('actions.json lists every action with a label and description, and every control', () => {
  const doc = E.actionsDoc();
  assert.deepEqual(doc.actions.map(a => a.name), Object.keys(ACTIONS));
  for (const a of doc.actions) {
    assert.ok(a.label && a.description, a.name);
    assert.ok(KEY_FACES.includes(a.face), `${a.name} face ${a.face}`);
    assert.ok(Array.isArray(a.needs), a.name);
  }
  assert.deepEqual(doc.controls.map(c => c.id), C.ALL.map(c => c.id));
  assert.deepEqual(doc.controls.find(c => c.id === 'knob').fields, [...C.GESTURES, ...C.TURNS]);
  assert.deepEqual(doc.controls.find(c => c.id === 'strip3'), { id: 'strip3', kind: 'strip', fields: [], faces: STRIP_FACES, below: 'knob', spans: [1], slot: false, pictures: false });
  assert.deepEqual(doc.controls.find(c => c.id === 'key4'), { id: 'key4', kind: 'key', fields: C.GESTURES, faces: KEY_FACES, row: 2, col: 1, slot: true, pictures: true });
  assert.deepEqual(doc.defaultLayout, DEFAULT);
  assert.equal(JSON.stringify(doc).includes('"run"'), false, 'no code in the catalogue');
});

test('the README lists every action', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  for (const name of Object.keys(ACTIONS)) assert.ok(readme.includes(`| \`${name}\` |`), name);
});

test('the files are written once, rewritten only when they change, and a failure is only logged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-editor-'));
  const logs = [];
  E.writeEditorFiles(dir, m => logs.push(m));
  assert.deepEqual(logs, ['wrote actions.json', 'wrote layout.schema.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'layout.schema.json'), 'utf8')), schema);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'actions.json'), 'utf8')), E.actionsDoc());

  logs.length = 0;
  E.writeEditorFiles(dir, m => logs.push(m));
  assert.deepEqual(logs, []);

  fs.writeFileSync(path.join(dir, 'actions.json'), '{}');
  E.writeEditorFiles(dir, m => logs.push(m));
  assert.deepEqual(logs, ['wrote actions.json']);

  logs.length = 0;
  const missing = path.join(dir, 'no', 'such', 'dir');
  assert.doesNotThrow(() => E.writeEditorFiles(missing, m => logs.push(m)));
  assert.equal(logs.length, 2);
  assert.match(logs[0], /^actions\.json not written: /);
  fs.rmSync(dir, { recursive: true });
});
