// The layout reload, end to end on a real folder: config.json saved the way editors save it
// (a new file renamed over the old one), a broken save, a fix with a mistake in it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// A deck folder of our own: store.js finds it from the home folder, read once at require time.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-layout-'));
process.env.HOME = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { loadConfig, configError, configStamp, CONFIG_FILE } = require('../src/store');
const { resolve } = require('../src/layout');
const { createLayoutWatch } = require('../src/layout-watch');

fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
after(() => fs.rmSync(home, { recursive: true, force: true }));

const sleep = ms => new Promise(r => setTimeout(r, ms));
let stamp = Date.now() / 1000;
// Saves like an editor: write a temporary file, rename it over config.json. Each save gets its own
// modification time, so the config cache cannot mistake it for the last one.
function save(text) {
  const tmp = `${CONFIG_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  stamp += 2;
  fs.utimesSync(tmp, stamp, stamp);
  fs.renameSync(tmp, CONFIG_FILE);
}
// `w`: poked while waiting, as the deck's refresh does, since macOS can drop a watch event under load.
async function until(fn, ms = 3000, w = null) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    if (w) w.poke();
    await sleep(20);
  }
  return false;
}

test('a saved change is picked up, a broken save brings the default and an error, problems are logged', async () => {
  save('{}');
  const lines = [];
  const errors = [];
  let repaints = 0;
  const w = createLayoutWatch({
    file: CONFIG_FILE, loadConfig, configError, resolve, stamp: configStamp,
    log: m => lines.push(m), repaint: () => { repaints++; }, onError: e => errors.push(e), debounceMs: 30,
  });
  try {
    w.start();
    assert.match(lines[0], /^layout loaded, default$/);
    assert.equal(w.current().controls.key7.single, 'new');

    // Swap New and Approve.
    save(JSON.stringify({ layout: { controls: { key7: { single: 'approve' }, key8: { single: 'new' } } } }));
    assert.ok(await until(() => repaints === 1, 3000, w), `no reload: ${lines.join(' | ')}`);
    assert.equal(w.current().controls.key7.face, 'approve');
    assert.match(lines.at(-1), /^layout reloaded \(config\.json changed\)$/);

    // A broken file: the default layout, and the reason for the menu bar.
    save('{ "layout": { "controls": { "key7": ');
    assert.ok(await until(() => repaints === 2, 3000, w), lines.join(' | '));
    assert.ok(lines.some(l => l.startsWith('config.json cannot be read')));
    assert.equal(w.current().controls.key7.face, 'new');
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^config\.json cannot be read/);
    assert.equal(w.error(), errors[0]);

    // Fixed, with one typo: the rest applies, the typo is named.
    save(JSON.stringify({ layout: { controls: { key14: { single: 'plan', double: 'shipp' } } } }));
    assert.ok(await until(() => repaints === 3, 3000, w), lines.join(' | '));
    assert.deepEqual(errors.slice(1), [null], 'the error is taken back');
    assert.deepEqual(w.current().controls.key14, { face: 'blank' });
    assert.ok(lines.some(l => /^layout reloaded .*1 problem/.test(l)), lines.join(' | '));
    assert.ok(lines.some(l => /^layout: layout\.controls\.key14\.double: unknown action "shipp"/.test(l)), lines.join(' | '));

    // Saving the same layout again is not a change.
    save(JSON.stringify({ layout: { controls: { key14: { single: 'plan', double: 'shipp' } } }, brightness: 50 }));
    await until(() => false, 300, w);
    assert.equal(repaints, 3);

    // A mistake that changes no control is still reported, once.
    const n = lines.length;
    save(JSON.stringify({ layout: { controls: { key14: { single: 'plan', double: 'shipp' }, key16: { single: 'ship' } } } }));
    assert.ok(await until(() => lines.some(l => /^layout unchanged .*2 problem/.test(l)), 3000, w), lines.join(' | '));
    assert.ok(lines.slice(n).some(l => /key16: no such control/.test(l)));
    assert.equal(repaints, 3);

    // A file renamed over config.json with the very same modification time is still a new file.
    const tmp = `${CONFIG_FILE}.other`;
    fs.writeFileSync(tmp, JSON.stringify({ layout: { controls: { key10: { single: 'next' } } } }));
    const before = fs.statSync(CONFIG_FILE);
    fs.utimesSync(tmp, before.atime, before.mtime);
    fs.renameSync(tmp, CONFIG_FILE);
    assert.ok(await until(() => repaints === 4, 3000, w), lines.join(' | '));
    assert.equal(w.current().controls.key10.face, 'next');

    // Other files in the folder do not count.
    fs.writeFileSync(path.join(path.dirname(CONFIG_FILE), 'deck.log'), 'x');
    await sleep(200);
    assert.equal(repaints, 4);
  } finally {
    w.stop();
  }
});

test('a save no event reported is picked up by the next poke', async () => {
  save('{}');
  let repaints = 0;
  const w = createLayoutWatch({ file: CONFIG_FILE, loadConfig, configError, resolve, stamp: configStamp, repaint: () => { repaints++; }, debounceMs: 10 });
  w.check(); // not started: no watch, so no event can come
  w.poke();
  save(JSON.stringify({ layout: { controls: { key7: { single: 'ship' } } } }));
  await sleep(50);
  assert.equal(repaints, 0);
  w.poke();
  assert.ok(await until(() => repaints === 1));
  assert.equal(w.current().controls.key7.face, 'ship');
  w.stop();
});

test('a layout of the wrong type is an error too', () => {
  save('{ "layout": [] }');
  const errors = [];
  const w = createLayoutWatch({ file: CONFIG_FILE, loadConfig, configError, resolve, onError: e => errors.push(e) });
  w.check();
  assert.equal(w.current().controls.key7.single, 'new');
  assert.deepEqual(errors, ['layout: not an object']);
});

test('a config that never could be read gives the default layout', () => {
  save('not json');
  const w = createLayoutWatch({ file: CONFIG_FILE, loadConfig, configError, resolve });
  assert.equal(w.current().controls.key7.single, 'new');
  assert.ok(configError());
});

test('a save takes effect when it is checked, not before', () => {
  save(JSON.stringify({ layout: { controls: { key7: { single: 'approve' } } } }));
  const w = createLayoutWatch({ file: CONFIG_FILE, loadConfig, configError, resolve });
  w.check();
  assert.equal(w.current().controls.key7.single, 'approve');
  save(JSON.stringify({ layout: { controls: { key7: { single: 'ship' } } } }));
  // The pad still shows Approve until the watcher checks the save and repaints.
  assert.equal(w.current().controls.key7.single, 'approve');
  w.check('test');
  assert.equal(w.current().controls.key7.single, 'ship');
});

test('a start on a broken config repaints when the first good save brings a different layout', () => {
  save('{ broken');
  let repaints = 0;
  const w = createLayoutWatch({ file: CONFIG_FILE, loadConfig, configError, resolve, repaint: () => repaints++ });
  w.check();
  assert.equal(w.current().controls.key7.single, 'new'); // the default, drawn meanwhile
  save(JSON.stringify({ layout: { controls: { key7: { single: 'approve' } } } }));
  w.check('test');
  assert.equal(w.current().controls.key7.single, 'approve');
  assert.equal(repaints, 1);
});

test('a change of only the number of pages is a changed layout: it is logged and drawn', () => {
  let cfg = { layout: { version: 1, pages: 3 } };
  const lines = [];
  let repaints = 0;
  const w = createLayoutWatch({
    file: CONFIG_FILE, loadConfig: () => cfg, configError: () => null, resolve,
    log: m => lines.push(m), repaint: () => { repaints++; },
  });
  w.check();
  assert.equal(w.current().pages, 3);
  cfg = { layout: { version: 1, pages: 2 } };
  assert.equal(w.check('config.json changed'), true);
  assert.equal(w.current().pages, 2);
  assert.equal(repaints, 1);
  assert.match(lines.at(-1), /^layout reloaded/);
  // The same for one app's own pages, and nothing for a save that changes nothing.
  cfg = { layout: { version: 1, pages: 2, apps: { codex: { pages: 4 } } } };
  assert.equal(w.check(), true);
  assert.equal(w.check(), false);
  assert.equal(repaints, 2);
});

test('the log says when a broken config can be used again, even if the layout stays the default', () => {
  let error = null;
  const lines = [];
  const w = createLayoutWatch({
    file: CONFIG_FILE, loadConfig: () => ({}), configError: () => error, resolve, log: m => lines.push(m),
  });
  w.check();
  assert.ok(!lines.some(l => /can be used again/.test(l)), 'nothing was broken yet');
  error = 'stray comma';
  w.check('config.json changed');
  error = null;
  w.check('config.json changed');
  w.check('config.json changed');
  assert.equal(lines.filter(l => l === 'config.json can be used again').length, 1, lines.join(' | '));
});

test('a watch that cannot start is tried again, then the config is read', async () => {
  const dir = path.join(home, 'later');
  const lines = [];
  const w = createLayoutWatch({ file: path.join(dir, 'config.json'), loadConfig, configError, resolve, log: l => lines.push(l), retryMs: 100 });
  try {
    w.start();
    assert.ok(lines.some(l => /^config watch: .*trying again/.test(l)), lines.join(' | '));
    fs.mkdirSync(dir);
    assert.ok(await until(() => lines.includes('config watch back')), lines.join(' | '));
  } finally {
    w.stop();
  }
});
