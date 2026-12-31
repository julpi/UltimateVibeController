// The sessions of a Claude project share one key, on All and in every folder they are in.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-groups-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { Store, CONFIG_FILE, DEFAULT_CONFIG } = require('../src/store');
const { resolve } = require('../src/layout');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.now();
const GARDEN = { id: 'chan_G', name: 'Garden' };
const HOUSE = { id: 'chan_H', name: 'House move' };
const CAT = { input: 'needs_input', error: 'failed', done: 'completed' };
// A session `ago` minutes old. state: input, error, working, done or seen.
const rec = (id, ago, { p = null, root = '/w/app', state = 'seen' } = {}) => {
  const at = now - ago * 60e3;
  return {
    id, title: id, cwd: root, root, createdAt: at, lastActivityAt: at, completedTurns: 1, claudeProject: p, tm: 0,
    lastFocusedAt: state === 'seen' ? now : 0, summary: CAT[state] ? { status_category: CAT[state] } : null,
    ...(state === 'working' ? { rolloutState: 'working', rolloutAt: at, tm: now } : {}),
  };
};
const store = reach => { const st = new Store(() => {}, `g${Math.random()}`); st.reach = () => reach || resolve({}).reach; return st; };
const show = (st, records) => { st.apply({ now, records, hooks: [] }); return keys(st); };
const keys = st => st.slots.map(k => k).filter((k, i, a) => k || a.slice(i).some(Boolean));
const G = 'project:chan_G';
const H = 'project:chan_H';

test('grouping is on unless config.json turns it off', () => assert.equal(DEFAULT_CONFIG.groupProjects, true));

test('no projects, or one session of one: ordinary keys', () => {
  assert.deepEqual(show(store(), [rec('a', 1), rec('b', 2)]), ['a', 'b']);
  assert.deepEqual(show(store(), [rec('a', 1), rec('g1', 2, { p: GARDEN })]), ['a', 'g1']);
});

test('two or more sessions are one key, next to the loose ones, on All and in the folder', () => {
  const st = store();
  const records = [rec('g1', 1, { p: GARDEN }), rec('a', 2), rec('g2', 3, { p: GARDEN }), rec('h1', 4, { p: HOUSE }), rec('h2', 5, { p: HOUSE })];
  assert.deepEqual(show(st, records), [G, 'a', H]);
  st.cycleProject();
  assert.equal(st.projectName(), 'app');
  assert.deepEqual(show(st, records), [G, 'a', H]);
  assert.equal(st.overflow, 0);
});

test('a project over two folders: the same whole key on All and in both', () => {
  const st = store();
  const records = [rec('g1', 1, { p: GARDEN, root: '/w/app' }), rec('g2', 2, { p: GARDEN, root: '/w/site' }), rec('a', 3, { root: '/w/site' })];
  assert.deepEqual(show(st, records), [G, 'a']);
  st.cycleProject();
  assert.deepEqual(show(st, records), [G]);
  assert.equal(st.slot(0).count, 2);
  st.cycleProject();
  assert.deepEqual(show(st, records), [G, 'a']);
  assert.equal(st.slot(0).count, 2);
});

test('the projects themselves are no stops of the Project key', () => {
  const st = store();
  show(st, [rec('g1', 1, { p: GARDEN }), rec('g2', 2, { p: GARDEN })]);
  assert.deepEqual(st.projects.map(p => p.name), ['app']);
});

test('a second session turns the first one into the project key, in place; the last one left takes it back', () => {
  const st = store();
  assert.deepEqual(show(st, [rec('a', 1), rec('g1', 2, { p: GARDEN }), rec('b', 3)]), ['a', 'g1', 'b']);
  assert.deepEqual(show(st, [rec('a', 1), rec('g1', 2, { p: GARDEN }), rec('b', 3), rec('g2', 0, { p: GARDEN })]), ['a', G, 'b']);
  assert.deepEqual(show(st, [rec('a', 1), rec('b', 3), rec('g2', 0, { p: GARDEN })]), ['a', 'g2', 'b']);
});

test('forming and dissolving keep the key even when an earlier one falls free at the same moment', () => {
  const st = store();
  show(st, [rec('a', 1), rec('g1', 2, { p: GARDEN })]);
  assert.deepEqual(show(st, [rec('g1', 2, { p: GARDEN }), rec('g2', 0, { p: GARDEN })]), [null, G]);
  assert.deepEqual(show(st, [rec('g2', 0, { p: GARDEN })]), [null, 'g2']);
});

test('same name, two projects: two keys', () => {
  const twin = { id: 'chan_T', name: 'Garden' };
  assert.deepEqual(show(store(), [rec('g1', 1, { p: GARDEN }), rec('g2', 2, { p: GARDEN }), rec('t1', 3, { p: twin }), rec('t2', 4, { p: twin })]), [G, 'project:chan_T']);
});

test('the name: the newest session that has one, else the folder', () => {
  const st = store();
  show(st, [rec('g1', 1, { p: { id: 'chan_G', name: '' } }), rec('g2', 2, { p: { id: 'chan_G', name: 'New name' } }), rec('g3', 9, { p: GARDEN })]);
  assert.equal(st.slot(0).title, 'New name');
  show(st, [rec('g1', 1, { p: { id: 'chan_G', name: '' } }), rec('g2', 2, { p: { id: 'chan_G', name: '' } })]);
  assert.equal(st.slot(0).title, 'app');
});

test('the most urgent state wins, and the counts are of the whole project', () => {
  const order = ['input', 'error', 'working', 'done', 'seen'];
  for (let i = 0; i < order.length; i++) {
    const st = store();
    show(st, order.slice(i).concat('seen').map((state, n) => rec(`g${n}`, n + 1, { p: GARDEN, state })));
    assert.equal(st.slot(0).state, order[i]);
  }
  const st = store();
  show(st, [rec('g1', 1, { p: GARDEN, state: 'input' }), rec('g2', 2, { p: GARDEN, state: 'error' }), rec('g3', 3, { p: GARDEN, state: 'working' })]);
  const { count, waiting, failed, working } = st.slot(0);
  assert.deepEqual({ count, waiting, failed, working }, { count: 3, waiting: 1, failed: 1, working: 1 });
});

test('no free key: a project that needs you takes the quietest one', () => {
  const st = store([0, 1]);
  assert.deepEqual(show(st, [rec('a', 1), rec('b', 5)]), ['a', 'b']);
  assert.deepEqual(show(st, [rec('a', 1), rec('b', 5), rec('g1', 7, { p: GARDEN, state: 'input' }), rec('g2', 8, { p: GARDEN })]), ['a', G]);
  assert.equal(st.overflow, 1);
});

test('all its sessions hidden: the key goes, and returns when they do something new', () => {
  const st = store();
  const records = [rec('g1', 5, { p: GARDEN }), rec('g2', 6, { p: GARDEN }), rec('a', 7)];
  show(st, records);
  st.hide('g1'); st.hide('g2');
  assert.deepEqual(show(st, records), [null, 'a']);
  assert.deepEqual(show(st, [rec('g1', 1, { p: GARDEN }), rec('g2', 2, { p: GARDEN }), rec('a', 7)]), [G, 'a']);
});

test('Needs you still sees each session behind the key', () => {
  const st = store();
  show(st, [rec('g1', 1, { p: GARDEN, state: 'input' }), rec('g2', 2, { p: GARDEN, state: 'input' })]);
  assert.deepEqual(st.needsMe().map(s => s.key), ['g2', 'g1']);
});

test('groupProjects false: the flat list, the project key back to a session in place', () => {
  const st = store();
  const records = [rec('a', 1), rec('g1', 2, { p: GARDEN }), rec('g2', 3, { p: GARDEN })];
  assert.deepEqual(show(st, records), ['a', G]);
  st.cfg = { ...st.cfg, groupProjects: false };
  assert.deepEqual(show(st, records).sort(), ['a', 'g1', 'g2']);
  assert.equal(st.slots[0], 'a');
});

test('the keys survive a restart', () => {
  const name = 'restart';
  const st = new Store(() => {}, name);
  const records = [rec('a', 1), rec('g1', 2, { p: GARDEN }), rec('g2', 3, { p: GARDEN })];
  show(st, records);
  const again = new Store(() => {}, name);
  assert.deepEqual(show(again, records), ['a', G]);
  assert.ok(CONFIG_FILE.startsWith(home));
});
