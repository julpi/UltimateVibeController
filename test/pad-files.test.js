// A pad's configuration in a file: what is written, and that nothing wrong gets in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../src/pad-files');
const Pads = require('../src/pad-configs');
const P = require('../src/profiles');
const L = require('../src/locale');
const { resolve } = require('../src/layout');

L.apply({ language: 'en' });
const svg = color => `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="${color}"/></svg>`;
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
}
const key = (id, b) => ({ version: 1, controls: { [id]: b } });

test('a configuration goes to another Mac whole, pictures too, and says nothing of this one', t => {
  const [here, there] = [folder(t), folder(t)];
  const mine = path.join(here, 'secret-name.svg');
  fs.writeFileSync(mine, svg('red'));
  const cfg = {
    language: 'it', tapWindowMs: 200,
    pads: { 'n1-serial': { name: 'Desk', brightness: 5, layout: { ...key('key7', { single: 'ship', image: mine }), apps: { codex: { controls: { key8: { icon: 'secret-name.svg' } } } } }, profiles: { Reviews: key('key7', { single: 'stop' }) }, profile: 'Reviews', previous: {} } },
  };
  const { text, missing } = F.write(cfg, 'n1-serial', here);
  assert.deepEqual(missing, []);
  for (const no of [here, 'secret', 'serial', 'Desk', 'brightness', 'language', 'previous']) assert.ok(!text.includes(no), no);
  const { config, added } = F.read(text, there);
  assert.equal(added.length, 1, 'the same picture twice is one file');
  const now = Pads.give({ layout: key('key7', { single: 'plan' }) }, 'virtual', config);
  assert.equal(now.pads.virtual.tapWindowMs, 200);
  const seen = Pads.seenBy(now, 'virtual');
  assert.deepEqual(P.list(seen).map(p => [p.id, p.on]), [['', false], ['Reviews', true]]);
  const first = resolve({ ...seen, profile: '' });
  assert.deepEqual(first.problems, []);
  assert.equal(fs.readFileSync(path.join(there, first.controls.key7.image), 'utf8'), svg('red'));
  assert.equal(first.apps.codex.controls.key8.icon, first.controls.key7.image);
  // Loading it again adds nothing.
  assert.deepEqual(F.read(text, there).added, []);
});

test('the standard configuration can be saved and loaded', t => {
  const dir = folder(t);
  const { config } = F.read(F.write({}, undefined, dir).text, dir);
  assert.deepEqual(resolve(config).controls, resolve({}).controls);
});

test('a picture that is not there is left out, and named', t => {
  const dir = folder(t);
  const { text, missing } = F.write({ layout: key('key7', { single: 'ship', image: '/gone/far/logo.png' }) }, undefined, dir);
  assert.deepEqual(missing, ['logo.png']);
  assert.ok(!text.includes('gone'));
  assert.equal(F.read(text, dir).config.layout.controls.key7.single, 'ship');
});

test('a file with anything wrong is refused, in words, and writes nothing', t => {
  const dir = folder(t);
  const good = JSON.parse(F.write({ layout: key('key7', { single: 'ship' }) }, undefined, dir).text);
  const ref = 'pictures/0123456789abcdef.svg';
  const data = Buffer.from(svg('red')).toString('base64');
  const bad = {
    'not JSON': ['{ "format"', /not a configuration/],
    'something else': [{ name: 'x', version: '1.0.0' }, /not a configuration/],
    'a list': [[], /not a configuration/],
    newer: [{ ...good, version: 2 }, /newer/],
    'an unknown action': [{ ...good, layout: key('key7', { single: 'launch' }) }, /layout\.controls\.key7\.single: unknown action/],
    'a mistake in a profile not in use': [{ ...good, profiles: { A: key('key7', { face: 'nope' }) } }, /profiles\.A\.controls\.key7/],
    'an unknown setting': [{ ...good, remotes: {} }, /remotes/],
    'a setting that is no time': [{ ...good, tapWindowMs: 'soon' }, /tapWindowMs/],
    'a second tap awaited for a minute': [{ ...good, tapWindowMs: 60000 }, /tapWindowMs/],
    'a dimming over 1': [{ ...good, dimUnavailable: 4 }, /dimUnavailable/],
    'more than a pad can use': [{ ...good, profiles: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`P${i}`, key('key7', { single: 'ship', label: 'x'.repeat(1000) })])) }, /too big/],
    'a Reject that approves when held': [{ ...good, layout: key('key7', { single: 'reject', long: 'approve' }) }, /key7\.long.*Reject/],
    'the same in a profile, for one app': [{ ...good, profiles: { A: { version: 1, apps: { codex: { controls: { key7: { face: 'reject', double: 'approve' } } } } } } }, /key7\.double.*Reject/],
    'a bad name': [{ ...good, profiles: { ['x'.repeat(50)]: { version: 1 } } }, /profiles/],
    'a profile in use that is not there': [{ ...good, profile: 'B' }, /profile/],
    'a layout that is none': [{ ...good, layout: 3 }, /layout/],
    'a picture on this Mac': [{ ...good, layout: key('key7', { single: 'ship', image: '/etc/hosts' }) }, /picture/],
    'a picture out of its folder': [{ ...good, layout: key('key7', { single: 'ship', image: '../x.svg' }), pictures: { '../x.svg': data } }, /picture/],
    'a picture that is another': [{ ...good, layout: key('key7', { single: 'ship', image: ref }), pictures: { [ref]: data } }, /picture/],
  };
  for (const [what, [file, why]] of Object.entries(bad)) assert.throws(() => F.read(typeof file === 'string' ? file : JSON.stringify(file), dir), e => e.code === 'FILE' && why.test(e.message), what);
  assert.throws(() => F.read('{"format":"vibe-controller-pad","version":1,"layout":{"version":1},"profiles":{"__proto__":{"version":1}}}', dir), { code: 'FILE' });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a layout with a mistake is not saved to a file nobody could load', t => {
  assert.throws(() => F.write({ layout: key('key7', { single: 'launch' }) }, undefined, folder(t)), e => e.code === 'FILE' && /key7/.test(e.message));
});

test('a key that approves comes out of a file looking like what its tap does', t => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'no.svg'), svg('red'));
  const controls = { key7: { face: 'ship', single: 'approve', label: 'Deny', image: 'no.svg' }, key8: { single: 'ship', long: 'approve', label: 'Deny' }, key10: { single: 'ship', label: 'Push', image: 'no.svg' } };
  const { text } = F.write({ layout: { version: 1, controls }, profiles: { A: { version: 1, apps: { codex: { controls } } } } }, undefined, dir);
  const { config, plain, added } = F.read(text, dir);
  assert.equal(plain, true);
  assert.equal(added.length, 1);
  const r = resolve(config);
  for (const c of [r.controls, resolve({ ...config, profile: 'A' , layout: config.profiles.A }).apps.codex.controls]) {
    assert.deepEqual(c.key7, { face: 'approve', single: 'approve' });
    assert.deepEqual(c.key8, { face: 'ship', single: 'ship', label: 'Deny' }, 'nor does a hold approve');
    assert.equal(c.key10.label, 'Push');
  }
  assert.equal(F.read(F.write({}, undefined, dir).text, dir).plain, false);
});

test('out of a file only a tap approves: no double, triple, hold or turn does, on any control', t => {
  const dir = folder(t);
  const controls = {
    key7: { single: 'stop', double: 'approve', long: 'plan' }, key8: { triple: 'approve' }, key9: { single: 'approve', long: 'approve' },
    round1: { single: 'stop', long: 'approve' }, knob: { single: 'stop', double: 'approve', left: 'approve', right: 'approve' },
  };
  for (const file of [{ layout: { version: 1, controls } }, { layout: { version: 1, apps: { claude: { controls } } } }, { profile: 'A', profiles: { A: { version: 1, controls } } }]) {
    const { config, plain } = F.read(F.write(file, undefined, dir).text, dir);
    assert.equal(plain, true);
    const { controls: all, apps, problems } = resolve(config);
    assert.deepEqual(problems, []);
    const c = file.layout?.apps ? apps.claude.controls : all;
    assert.deepEqual(c.key7, { face: 'stop', single: 'stop', long: 'plan' });
    assert.deepEqual(c.key9, { face: 'approve', single: 'approve' });
    for (const [id, b] of Object.entries(c)) for (const g of ['double', 'triple', 'long', 'left', 'right']) assert.notEqual(b[g], 'approve', `${id}.${g}`);
  }
});
