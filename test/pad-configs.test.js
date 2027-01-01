// One configuration per pad in config.json, and copying one onto another.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Pads = require('../src/pad-configs');
const P = require('../src/profiles');
const { resolve } = require('../src/layout');

const press = single => ({ version: 1, controls: { key7: { single } } });
const config = () => ({
  brightness: 42, tapWindowMs: 350, language: 'it', layout: press('stop'),
  pads: {
    'n1-a': { name: 'Desk', brightness: 60, keyPx: 96, tapWindowMs: 200, layout: press('ship'), profiles: { Reviews: press('approve') }, profile: 'Reviews' },
    virtual: { mirrors: 'n1-a', layout: press('reject') },
  },
});
const key7 = (cfg, id) => resolve(Pads.seenBy(cfg, id)).controls.key7.single;

test('a pad uses its own buttons and profiles, and one without any the ones at the top', () => {
  const cfg = config();
  assert.equal(key7(cfg), 'stop');
  assert.equal(key7(cfg, 'n1-new'), 'stop');
  assert.equal(key7(cfg, 'n1-a'), 'approve');
  assert.equal(key7(cfg, 'virtual'), 'reject');
  assert.equal(Pads.seenBy(cfg, undefined), cfg);
  assert.equal(P.inForce(cfg, 'n1-a').layout.controls.key7.single, 'approve');
  for (const pads of [undefined, 3, { x: 4 }, []]) assert.equal(key7({ layout: press('stop'), pads }, 'x'), 'stop');
  assert.equal(key7(cfg, 'toString'), 'stop');
});

test('the three parts of a layout come together, settings one by one', () => {
  const cfg = { ...config(), profiles: { Top: press('new') }, profile: 'Top' };
  assert.equal(key7(cfg, 'virtual'), 'reject');
  assert.deepEqual(P.list(Pads.seenBy(cfg, 'virtual')).length, 1);
  const only = { ...cfg, pads: { b: { tapWindowMs: 100 } } };
  assert.equal(key7(only, 'b'), 'new');
  const seen = Pads.seenBy(config(), 'n1-a');
  assert.deepEqual([seen.tapWindowMs, seen.brightness, seen.keyPx, seen.language], [200, 60, 96, 'it']);
  assert.equal(Pads.seenBy(config(), 'virtual').tapWindowMs, 350);
  assert.equal(Pads.seenBy({ pads: { b: { language: 'en' } }, language: 'it' }, 'b').language, 'it');
});

test('changing what a pad sees leaves the top and the other pads alone', () => {
  const cfg = config();
  const now = Pads.withSeen(cfg, 'n1-new', P.withLayout(Pads.seenBy(cfg, 'n1-new'), press('plan')));
  assert.equal(key7(now, 'n1-new'), 'plan');
  assert.deepEqual({ ...now, pads: 0 }, { ...cfg, pads: 0 });
  assert.equal(key7(now, 'n1-a'), 'approve');
  assert.deepEqual(Object.keys(now.pads['n1-new']), ['layout']);
  // No id: the top, as ever.
  assert.equal(key7(Pads.withSeen(cfg, undefined, { ...cfg, layout: press('plan') })), 'plan');
});

test('a copy replaces the configuration, not the name, the mirror or the hardware', () => {
  const cfg = config();
  const now = Pads.copy(cfg, 'n1-a', 'virtual');
  assert.equal(key7(now, 'virtual'), 'approve');
  assert.deepEqual(P.list(Pads.seenBy(now, 'virtual')).map(p => p.id), ['', 'Reviews']);
  const { virtual } = now.pads;
  assert.deepEqual([virtual.mirrors, virtual.tapWindowMs, virtual.brightness, virtual.keyPx, virtual.name], ['n1-a', 200, undefined, undefined, undefined]);
  // Separate from then on.
  const edited = Pads.withSeen(now, 'virtual', P.withLayout(Pads.seenBy(now, 'virtual'), press('new')));
  assert.equal(key7(edited, 'virtual'), 'new');
  assert.equal(key7(edited, 'n1-a'), 'approve');
  // And back onto the real one.
  const home = Pads.copy(edited, 'virtual', 'n1-a');
  assert.equal(key7(home, 'n1-a'), 'new');
  assert.deepEqual([home.pads['n1-a'].name, home.pads['n1-a'].brightness], ['Desk', 60]);
  // From a pad with nothing of its own: what it uses, kept even if the top changes later.
  const top = Pads.copy(cfg, 'n1-new', 'virtual');
  assert.equal(key7({ ...top, layout: press('plan') }, 'virtual'), 'stop');
  assert.throws(() => Pads.copy(cfg, 'virtual', 'virtual'));
  assert.throws(() => Pads.copy(cfg, 'virtual', '__proto__'));
});

test('a copy can be undone, with what was edited since kept for redoing it', () => {
  const cfg = config();
  assert.equal(Pads.canUndo(cfg, 'virtual'), false);
  const copied = Pads.copy(cfg, 'n1-a', 'virtual');
  assert.equal(Pads.canUndo(copied, 'virtual'), true);
  const edited = Pads.withSeen(copied, 'virtual', P.withLayout(Pads.seenBy(copied, 'virtual'), press('new')));
  const back = Pads.undo(edited, 'virtual');
  assert.equal(key7(back, 'virtual'), 'reject');
  assert.equal(back.pads.virtual.mirrors, 'n1-a');
  assert.equal(back.pads.virtual.tapWindowMs, undefined);
  assert.equal(key7(Pads.undo(back, 'virtual'), 'virtual'), 'new');
  // A pad that had nothing of its own uses the top again.
  const fresh = Pads.undo(Pads.copy(cfg, 'n1-a', 'n1-new'), 'n1-new');
  assert.equal(key7({ ...fresh, layout: press('plan') }, 'n1-new'), 'plan');
});

test('the top of the file can be given another configuration too, and get its own back', t => {
  const cfg = { ...config(), voiceSendMs: 900 };
  const given = Pads.give(cfg, undefined, { layout: press('new'), profiles: { A: press('plan') }, profile: 'A', tapWindowMs: 100 });
  assert.deepEqual([key7(given), given.tapWindowMs, given.voiceSendMs, given.brightness, given.language], ['plan', 100, undefined, 42, 'it']);
  const { file, read } = onDisk(t, { ...cfg, brightness: 7 });
  P.save(file, cfg, given);
  assert.deepEqual(read(), { ...given, brightness: 7 });
  const back = Pads.undo(given, undefined);
  P.save(file, given, back);
  const { previous, ...rest } = read();
  assert.deepEqual(rest, { ...cfg, brightness: 7 });
  assert.equal(previous.profile, 'A');
});

function onDisk(t, cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-pads-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  return { file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('saving writes only the configuration that changed, over what else changed meanwhile', t => {
  const cfg = config();
  const after = Pads.copy(cfg, 'n1-a', 'virtual');
  const now = config();
  now.pads.virtual.mirrors = null;
  now.pads['n1-a'].name = 'Left';
  now.pads['n1-b'] = { layout: press('plan') };
  const { file, read } = onDisk(t, now);
  P.save(file, cfg, after);
  const saved = read();
  assert.equal(key7(saved, 'virtual'), 'approve');
  assert.deepEqual([saved.pads.virtual.mirrors, saved.pads['n1-a'].name], [null, 'Left']);
  assert.equal(key7(saved, 'n1-b'), 'plan');
  assert.deepEqual({ ...saved, pads: 0 }, { ...now, pads: 0 });
});

test('a pad whose configuration changed meanwhile is not written over', t => {
  const cfg = config();
  const now = config();
  now.pads.virtual.layout = press('plan');
  const { file, read } = onDisk(t, now);
  assert.throws(() => P.save(file, cfg, Pads.copy(cfg, 'n1-a', 'virtual')), { code: 'CHANGED' });
  assert.deepEqual(read(), now);
});
