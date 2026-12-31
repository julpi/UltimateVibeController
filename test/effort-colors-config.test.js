// layout.effortColors in config.json: the colour of each effort level, and of the top one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Layout = require('../src/layout');
const R = require('../src/render');
const { schema } = require('../src/editor-files');
const { createLayoutWatch } = require('../src/layout-watch');

const CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
const FOUR = ['low', 'medium', 'high', 'xhigh'];
const SIX = [...CLAUDE, 'ultra'];
const D = Layout.DEFAULT.effortColors;
const read = effortColors => Layout.resolve({ layout: { effortColors } });
// The colour a level gets under this config, in an app offering these levels.
const color = (own, level, list) => R.effortColor(level, list, read(own).effortColors);

test('no effortColors: the default scale, as listed in the default layout', () => {
  const r = Layout.resolve({});
  for (const list of [FOUR, CLAUDE, SIX]) {
    for (const l of list) {
      assert.equal(R.effortColor(l, list, r.effortColors), R.effortColor(l, list));
      assert.equal(R.effortColor(l, list), l === list.at(-1) ? D.top : D[l]);
    }
  }
});

test('one level set: it changes in every app, the others keep their defaults', () => {
  for (const list of [FOUR, CLAUDE, SIX]) {
    assert.equal(color({ medium: '#3b82f6' }, 'medium', list), '#3b82f6');
    assert.equal(color({ medium: '#3b82f6' }, 'high', list), D.high);
    assert.equal(color({ medium: '#3b82f6' }, list.at(-1), list), D.top);
  }
});

test('"top" colours the highest level offered, whatever its name', () => {
  for (const list of [FOUR, CLAUDE, SIX]) assert.equal(color({ top: '#ffffff' }, list.at(-1), list), '#ffffff');
  assert.equal(color({ top: '#ffffff' }, 'max', SIX), D.max, 'max is not the top one here');
});

test('a level set by name shows where it is the highest, unless "top" is set too', () => {
  assert.equal(color({ max: '#00ffaa' }, 'max', CLAUDE), '#00ffaa');
  assert.equal(color({ max: '#00ffaa', top: '#ffffff' }, 'max', CLAUDE), '#ffffff');
  assert.equal(color({ max: '#00ffaa', top: '#ffffff' }, 'max', SIX), '#00ffaa');
});

test('a level the deck does not know: its own colour if set, else one by its position from the scale in force', () => {
  assert.equal(color({ turbo: '#123abc' }, 'turbo', ['low', 'turbo', 'max']), '#123abc');
  assert.equal(color({ low: '#010203' }, 'a', ['a', 'b', 'c']), '#010203');
});

test('two levels may share a colour; short and upper-case hex are fine', () => {
  const r = read({ low: '#ABC', medium: '#ABC' });
  assert.deepEqual(r.problems, []);
  assert.equal(R.effortColor('low', CLAUDE, r.effortColors), '#ABC');
  assert.equal(R.effortColor('medium', CLAUDE, r.effortColors), '#ABC');
});

test('a value that is no hex colour is ignored and reported, and never reaches the picture', () => {
  for (const bad of ['red', '#12', '#12345', '#12345g', '#1234567', '', null, 7, {}, '#fff\n', '#fff"/><g opacity="0.1"/>']) {
    const r = read({ medium: bad, low: '#111111' });
    assert.equal(r.problems.length, 1, JSON.stringify(bad));
    assert.match(r.problems[0], /^layout\.effortColors\.medium: .*not a colour.*ignored/);
    assert.equal(R.effortColor('medium', CLAUDE, r.effortColors), D.medium);
    assert.equal(R.effortColor('low', CLAUDE, r.effortColors), '#111111', 'the good one still counts');
    assert.equal(r.error, null);
  }
});

test('effortColors that is not an object: the default scale, reported, the rest of the layout applies', () => {
  for (const bad of ['#ffffff', ['#ffffff'], 3]) {
    const r = Layout.resolve({ layout: { effortColors: bad, controls: { key7: { single: 'approve' } } } });
    assert.ok(r.problems.some(p => /^layout\.effortColors: not an object/.test(p)), r.problems.join());
    assert.equal(R.effortColor('low', CLAUDE, r.effortColors), D.low);
    assert.equal(r.controls.key7.single, 'approve');
  }
  assert.deepEqual(Layout.resolve({ layout: { effortColors: null } }).problems, []);
});

test('names every object has are not levels', () => {
  assert.equal(R.effortColor('constructor', ['low', 'constructor', 'max'], read({}).effortColors)[0], '#');
});

test('an app with a layout of its own has the same colours; it cannot have others', () => {
  const r = Layout.resolve({ layout: { effortColors: { low: '#010203' }, apps: { codex: { pages: 3, effortColors: { low: '#ffffff' } } } } });
  assert.ok(r.problems.some(p => /^layout\.apps\.codex\.effortColors: unknown; ignored/.test(p)), r.problems.join());
  assert.equal(R.effortColor('low', CLAUDE, Layout.forApp(r, 'codex').effortColors), '#010203');
});

test('resolving does not change the default', () => {
  const before = JSON.stringify(Layout.DEFAULT);
  read({ low: '#010203', top: '#040506' });
  assert.equal(JSON.stringify(Layout.DEFAULT), before);
});

test('every drawing of the effort level uses the configured colours: the key, and widgets of each width', () => {
  const effortColors = read({ medium: '#0a0b0c' }).effortColors;
  const data = { level: 'high', efforts: CLAUDE, effortColors };
  const drawn = [R.effortFace('high', false, 0, CLAUDE, effortColors), ...[1, 2, 3].map(n => R.stripWidget('effort', data, n).join(''))];
  for (const svg of drawn) {
    assert.ok(svg.includes('#0a0b0c'));
    assert.ok(!svg.includes(D.medium));
  }
  const level = R.stripWidget('effort', { ...data, level: 'medium' }, 3)[0];
  assert.ok(level.includes('#0a0b0c'), 'the symbol and the level name too');
});

test('a save that changes only the colours redraws the pad, once', () => {
  let cfg = {};
  let repaints = 0;
  const w = createLayoutWatch({ file: '/x/config.json', loadConfig: () => cfg, configError: () => null, resolve: Layout.resolve, repaint: () => { repaints++; } });
  w.check();
  cfg = { layout: { effortColors: { low: '#010203' } } };
  assert.equal(w.check(), true);
  cfg = { layout: { effortColors: { low: '#010203' } } };
  assert.equal(w.check(), false);
  assert.equal(repaints, 1);
});

test('the schema takes the same colours, and refuses the same mistakes', () => {
  const s = schema().properties.effortColors.anyOf[0];
  assert.ok(s, 'effortColors in the schema');
  for (const name of Object.keys(D)) assert.ok(s.properties[name], name);
  const re = new RegExp(s.additionalProperties.pattern);
  for (const ok of ['#abc', '#A1b2C3', ...Object.values(D)]) assert.ok(re.test(ok), ok);
  for (const bad of ['red', '#12', '#12345', '#1234567']) assert.ok(!re.test(bad), bad);
  assert.equal(schema().properties.apps.properties.codex.anyOf[0].properties.effortColors, undefined);
});

test('a model with a single level has no top one: the level shows its own colour', () => {
  assert.equal(color({ top: '#ffffff' }, 'medium', ['medium']), D.medium);
  assert.equal(color({ medium: '#3b82f6', top: '#ffffff' }, 'medium', ['medium']), '#3b82f6');
});

test('the schema takes null, as the deck does', () => {
  assert.ok(schema().properties.effortColors.anyOf?.some(s => s.type === 'null'));
});

// main.js opens the pad when loaded, so what it hands to the drawings is checked in its source.
test('the deck and the preview hand the configured colours to the key and to the strip', () => {
  const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const [file, layout] of [['src/main.js', 'layout()'], ['tools/faces.js', 'LAYOUT']]) {
    const key = src(file).match(/R\.effortFace\(.*\)/g);
    assert.ok(key.length && key.every(call => call.includes(`${layout}.effortColors)`)), `${file}: key`);
    assert.ok(src(file).includes(`effortColors: ${layout}.effortColors,`), `${file}: strip`);
  }
});
