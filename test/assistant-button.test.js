// The "assistant or session" key: the assistant's on the first page of an app that has one, and an
// ordinary session key everywhere else. With the real layout, session store and provider.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-assistant-'));
process.env.HOME = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { Store } = require('../src/store');
const { resolve, controlsOn, assistantControls, reachWith } = require('../src/layout');
const { getProvider } = require('../src/providers');
const { offered, OPEN } = require('../src/assistant-page');
const E = require('../src/editor-files');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const SESSION = { face: 'slot', slot: 1, single: 'slot.jump', long: 'slot.hide', assistant: true };
const DOT = { face: 'assistant', single: OPEN };
const layout = controls => resolve({ layout: { version: 1, controls } });
const now = Date.now();
const snap = n => ({ now, records: [], hooks: Array.from({ length: n }, (_, i) => ({ key: `h${i}`, cwd: '/w/p', at: now - i * 1000, state: 'idle' })) });
// What the session keys show on a page, as main.js finds it.
const shown = (r, st, page, on) => Object.entries(controlsOn(r, page, on)).filter(([id]) => /^key[1-6]$/.test(id))
  .map(([, b]) => (b.face === 'slot' ? (st.slot(b.slot - 1 + page * r.slotsPerPage) || {}).key || '-' : b.face));

test('by default key1: the assistant on the first page where there is one, else a session', () => {
  const r = resolve({});
  assert.equal(r.assistant, 'key1');
  assert.deepEqual(controlsOn(r, 0, true).key1, DOT);
  for (const [page, on] of [[1, true], [2, true], [0, false], [1, false]]) assert.deepEqual(controlsOn(r, page, on).key1, SESSION, `page ${page}, ${on}`);
});

test('of the apps only Codex has one; not being able to tell counts as having it', () => {
  assert.equal(offered(getProvider('codex').assistant, {}).name, 'Dot');
  for (const id of ['claude', 'antigravity']) assert.equal(offered(getProvider(id).assistant, {}), null, id);
});

test('sessions: five beside the assistant and six on page 2, none lost or hidden under it', () => {
  const r = resolve({});
  for (const n of [0, 1, 5, 6, 11, 12]) {
    const st = new Store(() => {}, `t${n}`);
    st.reach = () => reachWith(r, true);
    st.apply(snap(n));
    const all = [...shown(r, st, 0, true), ...shown(r, st, 1, true)];
    assert.equal(all[0], 'assistant');
    assert.equal(all.filter(k => /^h/.test(k)).length, Math.min(n, 11), `${n} sessions`);
    assert.equal(st.overflow, Math.max(0, n - 11), `${n} sessions`);
  }
});

test('the assistant coming and going: its session moves to a free key, and the key is one again', () => {
  const r = resolve({});
  let on = false;
  const st = new Store(() => {}, 'toggle');
  st.reach = () => reachWith(r, on);
  st.apply(snap(4));
  assert.deepEqual(shown(r, st, 0, on), ['h0', 'h1', 'h2', 'h3', '-', '-']);
  on = true; st.apply(snap(4));
  assert.deepEqual(shown(r, st, 0, on), ['assistant', 'h1', 'h2', 'h3', 'h0', '-'], 'the others keep their keys');
  on = false; st.apply(snap(5));
  assert.deepEqual(shown(r, st, 0, on), ['h4', 'h1', 'h2', 'h3', 'h0', '-']);
});

test('only the first key counts; the others are session keys, and that is reported', () => {
  const r = layout({ key1: { single: 'slot.jump', slot: 1 }, key3: { single: OPEN, slot: 3 }, key4: { single: OPEN, slot: 4 } });
  assert.equal(r.assistant, 'key3');
  assert.equal(r.controls.key3.slot, 3);
  assert.deepEqual(r.controls.key4, { face: 'slot', slot: 4, single: 'slot.jump', long: 'slot.hide' });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /key4: the assistant is already on key3; key4 is a session key/);
  assert.equal(assistantControls(r).key4.face, 'slot');
});

test('its slot number is kept, whatever the order of the keys', () => {
  const r = layout({ key1: { single: OPEN, slot: 3 }, key3: { single: 'slot.jump', slot: 1 } });
  assert.equal(r.controls.key1.slot, 3);
  assert.deepEqual(reachWith(r, true).slice(0, 3), [0, 1, 3]);
  assert.deepEqual(r.problems, []);
});

test('the slot can be left out: the first number no other key has', () => {
  assert.equal(layout({ key1: { single: OPEN } }).controls.key1.slot, 1);
  const r = layout({ key9: { single: OPEN } });
  assert.equal(r.assistant, 'key9');
  assert.equal(r.controls.key9.slot, 7);
  assert.equal(r.slotsPerPage, 7);
  assert.deepEqual(r.problems, []);
});

test('a slot number another key shows does not cost the assistant its key', () => {
  const r = layout({ key2: { single: OPEN, slot: 1 } });
  assert.equal(r.assistant, 'key2');
  assert.deepEqual([r.controls.key1.slot, r.controls.key2.slot, r.slotsPerPage], [1, 2, 6]);
  assert.deepEqual(r.problems, []);
});

test('a further assistant key with the same slot number is still a session key', () => {
  const r = layout({ key2: { single: OPEN, slot: 2 }, key3: { single: OPEN, slot: 2 } });
  assert.equal(r.assistant, 'key2');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => r.controls[`key${n}`].slot), [1, 2, 3, 4, 5, 6]);
  assert.equal(r.problems.length, 1);
});

test('Hide on a hold needs no slot number either', () => {
  const r = layout({ key1: { single: OPEN, long: 'slot.hide' } });
  assert.deepEqual(r.controls.key1, SESSION);
  assert.deepEqual(r.problems, []);
});

test('no key for it: every key keeps its sessions', () => {
  for (const key1 of [{ single: 'slot.jump', slot: 1 }, null]) {
    const r = layout({ key1 });
    assert.equal(r.assistant, null);
    assert.equal(controlsOn(r, 0, true), r.controls);
    assert.equal(reachWith(r, true), r.reach);
  }
});

test('own gestures and picture stay with the assistant, but nothing that acts on a session', () => {
  const r = layout({ key1: { single: OPEN, slot: 1, double: 'slot.hide', triple: 'fireworks', long: 'ship', image: 'a.png', icon: 'b.png', label: 'x' } });
  assert.deepEqual(assistantControls(r).key1, { ...DOT, image: 'a.png', triple: 'fireworks', long: 'ship' });
  assert.equal(r.controls.key1.long, 'ship');
  assert.equal(r.controls.key1.icon, undefined);
});

test('one page, or the assistant as the only session key, still works', () => {
  const one = resolve({ layout: { pages: 1 } });
  assert.deepEqual(reachWith(one, true), [1, 2, 3, 4, 5]);
  const only = layout(Object.fromEntries([2, 3, 4, 5, 6].map(n => [`key${n}`, null])));
  assert.deepEqual(reachWith(only, true), [1], 'page 2 has its session');
  const st = new Store(() => {}, 'only');
  st.reach = () => reachWith(only, true);
  st.apply(snap(3));
  assert.equal(st.overflow, 2);
});

test('an older "gestures" setting for the session keys reaches this one too', () => {
  const r = resolve({ gestures: { slot: { double: 'ship' } } });
  for (let i = 1; i <= 6; i++) assert.equal(r.controls[`key${i}`].double, 'ship');
  assert.deepEqual(r.problems, []);
});

test('editors are offered it by a name that says what it does', () => {
  assert.equal(E.actionsDoc().actions.find(a => a.name === OPEN).label, 'Assistant or session');
});
