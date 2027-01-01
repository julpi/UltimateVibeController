// Inside a Claude project: what every press does, with the real store, layout, page and actions.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-project-page-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { Store } = require('../src/store');
const { resolve } = require('../src/layout');
const { ACTIONS, needsYou } = require('../src/actions');
const { createProjectPage, canGroup } = require('../src/project-page');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.now();
const GARDEN = { id: 'chan_G', name: 'Garden' };
const CAT = { input: 'needs_input', error: 'failed', done: 'completed' };
const rec = (id, ago, { p = null, root = '/w/app', state = 'seen' } = {}) => {
  const at = now - ago * 60e3;
  return { id, title: id, cwd: root, root, createdAt: at, lastActivityAt: at, completedTurns: 1, claudeProject: p, tm: 0, lastFocusedAt: state === 'seen' ? now : 0, summary: CAT[state] ? { status_category: CAT[state] } : null };
};
const garden = (n, o = {}) => Array.from({ length: n }, (_, i) => rec(`g${i + 1}`, i + 1, { p: GARDEN, ...o }));
// Garden (g1, g2 in app), a loose session in app, one in site.
const USUAL = [...garden(2), rec('a', 10), rec('b', 20, { root: '/w/site' })];

function setup({ records = USUAL, peek = true, config = {} } = {}) {
  const layout = resolve(config);
  const st = new Store(() => {}, `p${Math.random()}`);
  st.reach = () => layout.reach;
  st.canGroup = () => canGroup(layout.controls);
  const calls = [];
  const view = createProjectPage();
  let page = 0;
  let oks = 0;
  let data = records;
  const d = {
    store: () => st, host: () => 'local', target: () => 't', launching: () => false, busyOpening: () => false, appClosed: () => false,
    provider: () => ({ id: 'claude', actions: {}, newUrl: f => `new:${f}`, projectUrl: id => `chat:${id}` }),
    log() {}, repaintAll() {}, after() {}, ok: () => { oks++; }, alert: i => calls.push(['alert', i]),
    send: cmds => calls.push(...cmds.map(c => ['send', c.url])), jump: s => calls.push(['jump', s && s.key]),
    page: () => page, setPage: n => { page = n; }, pageCount: () => layout.pages, slotsPerPage: () => layout.slotsPerPage,
    environmentPeek: () => peek, projectPage: view,
    assistantIsOpen: () => false, assistantIsPlace: () => false, assistantCanOpen: () => false, assistantClose() {}, assistantPeek() {}, assistantNeeds: () => [],
  };
  const refresh = (next = data) => { data = next; st.apply({ now, records: data, hooks: [] }); view.update(st, layout.controls); };
  refresh();
  const bind = id => view.bind(id, layout.controls[id] || {});
  const press = (id, gesture = 'single') => {
    const b = bind(id);
    const k = { id, index: 0, slot: b.slot ? b.slot - 1 : null, stride: layout.slotsPerPage, thread: b.thread };
    const name = b[gesture];
    if (name && !view.perform(d, name, k)) ACTIONS[name].run(d, k);
    refresh();
    return where();
  };
  const where = () => (view.isPlace() ? 'PROJECT' : st.projectName() || 'all');
  const list = () => ['key1', 'key2', 'key3', 'key4', 'key5', 'key6'].map(id => { const b = bind(id); return b.single === 'focus.back' ? 'Back' : b.thread ?? null; });
  return { st, view, calls, bind, press, refresh, layout, where, list, page: () => page, oks: () => oks };
}
const ENV = 'key12'; const NEW = 'key7'; const NEXT = 'key11'; const PAGE = 'key15';

test('the layout these tests press', () => {
  const { controls } = resolve({});
  assert.deepEqual([ENV, NEW, NEXT, PAGE].map(id => controls[id].single), ['project.next', 'new', 'next', 'page.toggle']);
});

test('the project key opens it: Back on that key, its sessions on the rest', () => {
  const s = setup();
  assert.equal(s.st.slot(0).group, 'chan_G');
  assert.equal(s.press('key1'), 'PROJECT');
  assert.deepEqual(s.list(), ['Back', 'g1', 'g2', null, null, null]);
  assert.deepEqual(s.calls, []);
});

test('Back sits on whichever key was pressed', () => {
  const s = setup({ records: [rec('a', 0), ...garden(2)] });
  s.press('key2');
  assert.deepEqual(s.list(), ['g1', 'Back', 'g2', null, null, null]);
});

test('Back returns to the environment and the page of sessions', () => {
  const s = setup({ records: [...Array.from({ length: 6 }, (_, i) => rec(`a${i}`, i)), ...garden(2).map(r => ({ ...r, lastActivityAt: now - 60 * 60e3 }))] });
  s.press(ENV);
  assert.equal(s.where(), 'app');
  s.press(PAGE);
  assert.equal(s.page(), 1);
  assert.equal(s.press('key1'), 'PROJECT');
  assert.equal(s.press('key1'), 'app');
  assert.equal(s.page(), 1);
});

test('a session key jumps and stays inside; held, it hides that session', () => {
  const s = setup();
  s.press('key1');
  assert.equal(s.press('key2'), 'PROJECT');
  assert.deepEqual(s.calls, [['jump', 'g1']]);
  s.press('key2', 'long');
  assert.deepEqual(s.list(), ['Back', null, 'g2', null, null, null]);
});

test('holding a project key does nothing', () => {
  const s = setup();
  assert.equal(s.press('key1', 'long'), 'all');
  assert.equal(s.st.slot(0).group, 'chan_G');
  assert.deepEqual(s.st.hidden, {});
  assert.equal(s.oks(), 0);
  assert.deepEqual(s.calls, []);
});

test('Ship, Plan, Model, Approve, Reject and Stop keep their own actions', () => {
  const s = setup();
  const before = ['key8', 'key9', 'key10', 'key13', 'key14', 'round1', 'round2', 'knob'].map(id => [id, s.bind(id)]);
  s.press('key1');
  for (const [id, b] of before) assert.deepEqual(s.bind(id), b);
});

test('New is Chat inside, and an ordinary New that leaves while peeking', () => {
  const s = setup();
  s.press('key1');
  assert.equal(s.bind(NEW).face, 'assistant.chat');
  assert.equal(s.press(NEW), 'PROJECT');
  assert.deepEqual(s.calls, [['send', 'chat:chan_G']]);
  assert.equal(s.press(ENV), 'app');
  assert.equal(s.bind(NEW).single, 'new');
  s.press(NEW);
  assert.equal(s.view.isOpen(), false);
  assert.deepEqual(s.calls[1], ['send', 'new:/w/app']);
});

test('Needs you: only the project inside; the environment shown while peeking, and then a jump leaves', () => {
  const s = setup({ records: [...garden(2, { state: 'input' }), rec('b', 20, { root: '/w/site', state: 'input' })] });
  s.press('key1');
  assert.deepEqual(needsYou({ store: () => s.st, projectPage: s.view, assistantNeeds: () => [] }).map(x => x.key), ['g2', 'g1']);
  assert.equal(s.press(NEXT), 'PROJECT');
  assert.deepEqual(s.calls, [['jump', 'g2']]);
  s.press(ENV); s.press(ENV);
  assert.equal(s.where(), 'site');
  assert.equal(s.view.isOpen(), true);
  s.press(NEXT);
  assert.deepEqual(s.calls[1], ['jump', 'b']);
  assert.equal(s.view.isOpen(), false);
});

test('Environment peeks: the sessions stay, the project is one more stop after the one it was opened from', () => {
  const s = setup();
  s.press('key1');
  assert.deepEqual([1, 2, 3, 4, 5].map(() => s.press(ENV)), ['app', 'site', 'all', 'PROJECT', 'app']);
  assert.deepEqual(s.list(), ['Back', 'g1', 'g2', null, null, null]);
  assert.equal(s.press('key1'), 'app');
  assert.equal(s.view.isOpen(), false);
});

test('opened in a folder, the round starts from there', () => {
  const s = setup();
  s.press(ENV);
  s.press('key1');
  assert.deepEqual([1, 2, 3, 4].map(() => s.press(ENV)), ['site', 'all', 'app', 'PROJECT']);
});

test('the folder it was opened from ages out: the round still comes back to the project', () => {
  const s = setup();
  s.press(ENV); s.press(ENV);
  s.press(ENV);
  s.press(ENV);
  s.press('key1');
  s.st.projects = s.st.projects.filter(p => p.name !== 'app');
  const seen = [];
  for (let i = 0; i < 4; i++) { ACTIONS['project.next'].run({ ...stub(s), environmentPeek: () => true }, { index: 0 }); seen.push(s.where()); }
  assert.ok(seen.includes('PROJECT'), seen.join());
});
const stub = s => ({ store: () => s.st, projectPage: s.view, assistantIsPlace: () => false, assistantCanOpen: () => false, assistantPeek() {}, assistantClose() {}, setPage() {}, log() {}, target: () => 't', repaintAll() {}, ok() {} });

test('holding Environment leaves to All, inside or peeking', () => {
  for (const turns of [0, 1]) {
    const s = setup();
    s.press(ENV);
    s.press('key1');
    for (let i = 0; i < turns; i++) s.press(ENV);
    assert.equal(s.press(ENV, 'long'), 'all');
    assert.equal(s.view.isOpen(), false);
  }
});

test('environmentPeek false: Environment leaves and shows the next stop', () => {
  const s = setup({ peek: false });
  s.press('key1');
  assert.equal(s.press(ENV), 'app');
  assert.equal(s.view.isOpen(), false);
});

test('five sessions are one page, six are two of five', () => {
  const five = setup({ records: garden(5) });
  five.press('key1');
  assert.deepEqual(five.list(), ['Back', 'g1', 'g2', 'g3', 'g4', 'g5']);
  assert.equal(five.view.pages(), 1);
  const six = setup({ records: garden(6) });
  six.press('key1');
  assert.equal(six.view.pages(), 2);
  six.press(PAGE);
  assert.deepEqual(six.list(), ['Back', 'g6', null, null, null, null]);
  assert.equal(six.page(), 0);
  six.press(PAGE);
  assert.equal(six.list()[1], 'g1');
});

test('a layout without a Page control turns pages with the last session key', () => {
  const s = setup({ records: garden(6), config: { layout: { controls: { key15: null } } } });
  s.press('key1');
  assert.equal(s.bind('key6').single, 'focus.next');
  assert.equal(s.view.pages(), 2);
});

test('those that need you come first when it opens; then keys stay put and a new session takes a free one', () => {
  const s = setup({ records: [...garden(3), rec('g4', 9, { p: GARDEN, state: 'input' })] });
  s.press('key1');
  assert.deepEqual(s.list(), ['Back', 'g4', 'g1', 'g2', 'g3', null]);
  s.refresh([rec('g1', 1, { p: GARDEN }), rec('g3', 0, { p: GARDEN, state: 'input' }), rec('g4', 9, { p: GARDEN })]);
  assert.deepEqual(s.list(), ['Back', 'g4', 'g1', null, 'g3', null]);
  s.refresh([rec('g1', 1, { p: GARDEN }), rec('g3', 0, { p: GARDEN }), rec('g4', 9, { p: GARDEN }), rec('g5', 0, { p: GARDEN })]);
  assert.deepEqual(s.list(), ['Back', 'g4', 'g1', 'g5', 'g3', null]);
});

test('down to one session the view stays; with none it closes to the environment shown', () => {
  const s = setup();
  s.press('key1');
  s.press(ENV);
  s.refresh([rec('g1', 1, { p: GARDEN }), rec('a', 10)]);
  assert.deepEqual(s.list(), ['Back', 'g1', null, null, null, null]);
  s.refresh([rec('a', 10)]);
  assert.equal(s.view.isOpen(), false);
  assert.equal(s.where(), 'app');
});

test('grouping turned off while inside closes it', () => {
  const s = setup();
  s.press('key1');
  s.st.cfg = { ...s.st.cfg, groupProjects: false };
  s.refresh();
  assert.equal(s.view.isOpen(), false);
});

test('opening and closing report which controls change what they do', () => {
  let n = 0;
  const { controls } = resolve({});
  const st = new Store(() => {}, `c${Math.random()}`);
  st.apply({ now, records: garden(2), hooks: [] });
  const view = createProjectPage({ changed: () => n++ });
  view.update(st, controls);
  view.open(st, st.slot(0), { id: 'key1' });
  assert.equal(n, 1);
  assert.equal(view.changes('key1', controls.key1), true);
  assert.equal(view.changes('key8', controls.key8), false);
  view.close();
  assert.equal(n, 2);
  view.close();
  assert.equal(n, 2);
});

test('coming back to the project from a peek reports that New changes', () => {
  const { controls } = resolve({});
  const st = new Store(() => {}, `r${Math.random()}`);
  st.apply({ now, records: garden(2), hooks: [] });
  let view = null;
  const seen = [];
  view = createProjectPage({ changed: () => seen.push(view.changes('key7', controls.key7)) });
  view.update(st, controls);
  view.open(st, st.slot(0), { id: 'key1' });
  view.peek(st); // app
  view.peek(st); // all, where it was opened
  view.peek(st); // the project
  assert.equal(view.isPlace(), true);
  assert.deepEqual([seen[0], seen[1], seen[3]], [true, true, true]);
});

// ---------- layouts of your own ----------
const without = (...ids) => ({ layout: { version: 1, controls: Object.fromEntries(ids.map(id => [id, { face: 'fireworks', single: 'fireworks' }])) } });

test('with fewer than three session keys nothing is grouped, so no command key is ever taken', () => {
  const two = setup({ config: without('key3', 'key4', 'key5', 'key6') });
  assert.equal(two.layout.slotsPerPage, 2);
  assert.equal(two.st.slot(0).group, undefined);
  two.press('key1');
  assert.equal(two.view.isOpen(), false);
  assert.equal(two.bind('key8').single, two.layout.controls.key8.single);
  const three = setup({ config: without('key4', 'key5', 'key6') });
  assert.equal(three.st.slot(0).group, 'chan_G');
  three.press('key1');
  assert.deepEqual(['key2', 'key3'].map(id => three.bind(id).thread), ['g1', 'g2']);
  for (const id of ['key8', 'key9', 'key10']) assert.deepEqual(three.bind(id), three.layout.controls[id]);
});

test('a layout that loses its session keys while inside closes the project', () => {
  const s = setup();
  s.press('key1');
  s.view.update(s.st, resolve(without('key3', 'key4', 'key5', 'key6')).controls);
  assert.equal(s.view.isOpen(), false);
});

test('a round button or the knob set to a session does nothing inside: that session is not on screen', () => {
  const s = setup({ config: { layout: { version: 1, controls: { round1: { single: 'slot.jump', long: 'slot.hide', slot: 2 }, knob: { left: 'slot.hide', slot: 2 } } } } });
  const before = s.bind('round1');
  assert.equal(before.single, 'slot.jump');
  s.press('key1');
  for (const peeking of [false, true]) {
    if (peeking) s.press(ENV);
    const at = [s.bind('round1').single, s.bind('round1').long, s.bind('knob').left];
    assert.deepEqual(at, ['none', 'none', 'none']);
    s.press('round1'); s.press('round1', 'long');
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.st.hidden, {});
    assert.equal(s.view.isOpen(), true);
  }
});

test('the states of its sessions in key order, a gap where one left', () => {
  const s = setup({ records: [rec('g1', 1, { p: GARDEN, state: 'input' }), ...garden(3).slice(1)] });
  s.press('key1');
  assert.deepEqual(s.view.states(), ['input', 'seen', 'seen']);
  s.refresh([rec('g1', 1, { p: GARDEN, state: 'input' }), garden(3)[2]]);
  assert.deepEqual(s.view.states(), ['input', null, 'seen']);
});

test('the waiting time of a session on another computer follows that computer\'s clock', () => {
  const s = setup();
  s.press('key1');
  const own = s.view.session('g1').since - s.st.clockSkew;
  s.st.clockSkew = 5000;
  s.view.update(s.st, s.layout.controls);
  assert.equal(s.view.session('g1').since, own + 5000);
  assert.equal(s.view.session('nobody'), null);
});

test('a project key on the second page opens the same way', () => {
  const s = setup({ records: [...Array.from({ length: 6 }, (_, i) => rec(`a${i}`, i + 1)), ...garden(2).map(r => ({ ...r, lastActivityAt: now - 60 * 60e3 }))] });
  assert.equal(s.st.slot(6).group, 'chan_G');
  s.press(PAGE);
  assert.equal(s.page(), 1);
  s.press('key1');
  assert.deepEqual(s.list().slice(0, 3), ['Back', 'g1', 'g2']);
  s.press('key1');
  assert.equal(s.page(), 1);
  assert.equal(s.view.isOpen(), false);
});
