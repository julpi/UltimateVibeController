// The menu writes one setting into config.json, a file people edit by hand: everything else in it,
// layout and spacing included, stays as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setInText, setAllInText, saveSetting } = require('../src/config-edit');

test('replaces a setting in place, and only at the top level', () => {
  const text = '{\n  "layout": { "language": "x", "controls": { "key7":   { "label": "a \\"language\\": {" } } },\n  "language" : "en",\n  "brightness": 60\n}\n';
  assert.equal(setInText(text, 'language', 'it'), text.replace('"language" : "en"', '"language" : "it"'));
  assert.equal(setInText('{"language":{"a":[1,"}"]},"b":1}', 'language', 'it'), '{"language":"it","b":1}');
  assert.equal(setInText('{"language":null}', 'language', 'it'), '{"language":"it"}');
  assert.equal(setInText('{"language":"a","language":"b"}', 'language', 'it'), '{"language":"a","language":"it"}');
  assert.equal(setInText('{"langu\\u0061ge":"a"}', 'language', 'it'), '{"langu\\u0061ge":"it"}');
});

test('adds a missing setting in the way the file is written', () => {
  assert.equal(setInText('{\n    "b": 1\n}\n', 'language', 'it'), '{\n    "language": "it",\n    "b": 1\n}\n');
  assert.equal(setInText('{ "b": 1 }', 'language', 'it'), '{ "language": "it", "b": 1 }');
  for (const empty of ['{}', '{ }', '{\n}\n', '']) assert.deepEqual(JSON.parse(setInText(empty, 'language', 'it')), { language: 'it' });
});

test('a file that cannot be read is left alone', () => {
  for (const bad of ['{ "a": ', '[]', '3', '{"a":1,}']) assert.throws(() => setInText(bad, 'language', 'it'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-config-'));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ "a": ');
  assert.throws(() => saveSetting(file, 'language', 'it'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "a": ');
  fs.rmSync(file);
  saveSetting(file, 'language', 'it');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { language: 'it' });
  // A link (dotfiles kept elsewhere) stays a link.
  const real = path.join(dir, 'real.json');
  fs.renameSync(file, real);
  fs.symlinkSync(real, file);
  saveSetting(file, 'language', 'en');
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.deepEqual(JSON.parse(fs.readFileSync(real, 'utf8')), { language: 'en' });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'real.json']);
  fs.rmSync(dir, { recursive: true });
});

test('several settings at once, a layout one control to a line', () => {
  const text = '{\n  "brightness": 60,\n  "layout": { "version": 1 }\n}\n';
  const layout = { version: 1, controls: { key7: { face: 'ship', single: 'ship' }, key8: null } };
  const out = setAllInText(text, { layout, profile: 'Work' });
  assert.deepEqual(JSON.parse(out), { brightness: 60, layout, profile: 'Work' });
  assert.ok(out.includes('  "layout": {\n    "version": 1,\n    "controls": {\n      "key7": { "face": "ship", "single": "ship" },\n      "key8": null\n    }\n  }'), out);
});

test('a setting is taken out with its comma, and the rest stays as written', () => {
  const { setAllInText } = require('../src/config-edit');
  const text = '{\n  "a": 1,\n  "b": { "c": [1, 2] },\n\n  "d": "x, y"\n}\n';
  assert.equal(setAllInText(text, { a: undefined }), '{\n  "b": { "c": [1, 2] },\n\n  "d": "x, y"\n}\n');
  assert.equal(setAllInText(text, { b: undefined }), '{\n  "a": 1,\n  "d": "x, y"\n}\n');
  assert.equal(setAllInText(text, { d: undefined }), '{\n  "a": 1,\n  "b": { "c": [1, 2] }\n}\n');
  assert.equal(setAllInText(text, { none: undefined }), text);
  assert.deepEqual(JSON.parse(setAllInText('{"a":1}', { a: undefined })), {});
  assert.deepEqual(JSON.parse(setAllInText('{"a":1,"b":2,"a":3}', { a: undefined })), { b: 2 });
});
