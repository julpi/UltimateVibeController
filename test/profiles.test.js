// Profiles: several layouts in config.json, one of them in force.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../src/profiles');
const E = require('../src/layout-edit');
const L = require('../src/locale');
const { resolve } = require('../src/layout');

L.apply({ language: 'en' });
const SHIP = { version: 1, controls: { key7: { single: 'ship' } } };
const config = () => ({ brightness: 42, layout: { version: 1, name: 'Everyday', controls: { key7: { single: 'stop' } } }, profiles: { Reviews: SHIP } });
const apply = (cfg, changes) => ({ ...cfg, ...changes });
const names = cfg => P.list(cfg).map(p => (p.on ? `[${p.name}]` : p.name));

test('without profiles there is one, the layout section', () => {
  assert.deepEqual(P.list({}), [{ id: '', name: 'Standard', on: true }]);
  assert.deepEqual(resolve({}).problems, []);
});

test('the chosen profile is the layout in force', () => {
  const cfg = config();
  assert.deepEqual(names(cfg), ['[Everyday]', 'Reviews']);
  assert.equal(resolve(cfg).controls.key7.single, 'stop');
  assert.deepEqual(resolve(cfg).problems, []);
  const on = apply(cfg, P.choose(cfg, 'Reviews'));
  assert.deepEqual(names(on), ['Everyday', '[Reviews]']);
  assert.equal(resolve(on).controls.key7.single, 'ship');
  assert.deepEqual(resolve(on).problems, []);
  const back = apply(on, P.choose(on, ''));
  assert.equal(resolve(back).controls.key7.single, 'stop');
  assert.throws(() => P.choose(cfg, 'Nope'));
});

test('a mistake in a profile names it, and one that is not there leaves the layout section', () => {
  const bad = { profile: 'Reviews', profiles: { Reviews: { controls: { key7: { single: 'launch' } } } } };
  assert.match(resolve(bad).problems[0], /^profiles\.Reviews\.controls\.key7\.single: unknown action/);
  const r = resolve({ ...config(), profile: 'Nope' });
  assert.equal(r.controls.key7.single, 'stop');
  assert.deepEqual(r.problems, ['profile: there is no "Nope"; the layout section is used']);
  assert.deepEqual(names({ ...config(), profile: 'Nope' }), ['[Everyday]', 'Reviews']);
  assert.equal(resolve({ ...config(), profiles: 3 }).controls.key7.single, 'stop');
  assert.equal(resolve({ ...config(), profile: 'toString' }).controls.key7.single, 'stop');
  assert.match(resolve({ profile: 'A', profiles: { A: 3 } }).error, /^profiles\.A: not an object/);
});

test('a new one is a copy, under a name no other has', () => {
  let cfg = config();
  cfg = apply(cfg, P.create(cfg, '', 'Meetings'));
  assert.deepEqual(names(cfg), ['Everyday', 'Reviews', '[Meetings]']);
  assert.equal(resolve(cfg).controls.key7.single, 'stop');
  assert.equal(cfg.profiles.Meetings.name, undefined);
  for (const bad of ['Reviews', ' everyday ', '', '  ', 'x'.repeat(41), 'a\nb', '__proto__']) assert.throws(() => P.create(cfg, '', bad), bad);
});

test('renaming and deleting', () => {
  let cfg = apply(config(), { profile: 'Reviews' });
  cfg = apply(cfg, P.rename(cfg, 'Reviews', 'Code'));
  assert.deepEqual(names(cfg), ['Everyday', '[Code]']);
  cfg = apply(cfg, P.rename(cfg, '', 'Main'));
  assert.deepEqual(names(cfg), ['Main', '[Code]']);
  assert.equal(resolve(apply(cfg, P.choose(cfg, ''))).controls.key7.single, 'stop');
  cfg = apply(cfg, P.remove(cfg, 'Code'));
  assert.deepEqual(names(cfg), ['[Main]']);
  assert.throws(() => P.remove(cfg, ''));
});

function onDisk(cfg, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-profiles-'));
  const file = path.join(dir, 'config.json');
  if (cfg !== null) fs.writeFileSync(file, typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2));
  try { run(file, () => fs.readFileSync(file, 'utf8')); } finally { fs.rmSync(dir, { recursive: true }); }
}
const swap = cfg => {
  const own = P.inForce(cfg);
  return E.layoutOf(E.move(E.draftOf(own), 'key7', 'key8').draft, own).layout;
};

test('saving writes the profile that was edited and nothing else', () => {
  const cfg = apply(config(), { profile: 'Reviews' });
  onDisk(cfg, (file, text) => {
    P.saveLayout(file, 'Reviews', cfg.profiles.Reviews, swap(cfg));
    const now = JSON.parse(text());
    assert.deepEqual({ ...now, profiles: 0 }, { ...cfg, profiles: 0 });
    assert.equal(resolve(now).controls.key8.single, 'ship');
  });
  onDisk(null, (file, text) => {
    P.saveLayout(file, '', undefined, swap({}));
    assert.equal(resolve(JSON.parse(text())).controls.key8.single, 'new');
  });
});

test('a layout changed elsewhere meanwhile, or a file that cannot be read, is not written over', () => {
  const cfg = config();
  onDisk({ ...cfg, layout: SHIP }, (file, text) => {
    const was = text();
    assert.throws(() => P.saveLayout(file, '', cfg.layout, swap(cfg)), { code: 'CHANGED' });
    assert.equal(text(), was);
  });
  onDisk('{ "layout": ', (file, text) => {
    assert.throws(() => P.saveLayout(file, '', undefined, SHIP));
    assert.equal(text(), '{ "layout": ');
  });
  // Another setting changed meanwhile: no matter, and it stays.
  onDisk({ ...cfg, brightness: 10 }, (file, text) => {
    P.saveLayout(file, '', cfg.layout, SHIP);
    assert.equal(JSON.parse(text()).brightness, 10);
  });
});

test('the menu lists the profiles once there are two', () => {
  assert.equal(P.menu({}), null);
  const m = P.menu(config());
  assert.equal(m.key, 'profile');
  assert.deepEqual(m.items.map(i => [i.value, i.title, i.on]), [['first', 'Everyday', true], ['own-Reviews', 'Reviews', false]]);
  const odd = { profiles: { 'Più veloce': SHIP } };
  const { value } = P.menu(odd).items[1];
  assert.match(value, /^[\w%.!~*'()-]+$/);
  assert.equal(P.fromMenu(odd, value), 'Più veloce');
  assert.equal(P.fromMenu(odd, 'own-Nope'), undefined);
});
