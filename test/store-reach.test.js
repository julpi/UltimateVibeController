// Sessions get only the slots a key can show: a layout with fewer slot keys leaves the rest out
// and counts them as overflow, instead of parking them where no key reaches.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-store-'));
process.env.HOME = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { Store } = require('../src/store');
const { resolve } = require('../src/layout');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.now();
const snap = n => ({ now, records: [], hooks: Array.from({ length: n }, (_, i) => ({ key: `h${i}`, cwd: '/w/p', at: now - i * 1000, state: 'idle' })) });
const store = reach => { const st = new Store(() => {}, `t${Math.random()}`); st.reach = reach && (() => reach); return st; };

test('the default layout reaches all twelve slots', () => {
  assert.deepEqual(resolve({}).reach, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const st = store(resolve({}).reach);
  st.apply(snap(12));
  assert.equal(st.slots.filter(Boolean).length, 12);
  assert.equal(st.overflow, 0);
});

test('two slot keys fewer: eight slots, the rest is overflow', () => {
  const r = resolve({ layout: { controls: { key5: null, key6: null } } });
  assert.equal(r.slotsPerPage, 4);
  assert.deepEqual(r.reach, [0, 1, 2, 3, 4, 5, 6, 7]);
  const st = store(r.reach);
  st.apply(snap(12));
  assert.equal(st.slots.length, 8);
  assert.equal(st.overflow, 4);
});

test('a session parked in a slot no key shows moves to one that does', () => {
  const st = store(null);
  st.apply(snap(12));
  assert.equal(st.slots[11], 'h11');
  st.reach = () => [0, 1, 2, 3, 6, 7, 8, 9];
  st.apply(snap(12));
  assert.equal(st.slots.length, 10);
  assert.equal(st.slots.filter(Boolean).length, 8);
  assert.equal(st.overflow, 4);
});

test('ten pages of five hold fifty sessions, and shrinking keeps the first pages full', () => {
  const r = resolve({ layout: { pages: 10, controls: { key6: null } } });
  let { reach } = r;
  const st = store(null);
  st.reach = () => reach;
  st.apply(snap(60));
  assert.equal(st.slots.filter(Boolean).length, 50);
  assert.equal(st.overflow, 10);
  reach = resolve({}).reach;
  st.apply(snap(60));
  assert.equal(st.slots.length, 12);
  assert.equal(st.slots.filter(Boolean).length, 12);
  reach = [];
  st.apply(snap(3));
  assert.deepEqual(st.slots, []);
  assert.equal(st.overflow, 3);
});
