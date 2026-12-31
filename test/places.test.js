// The places the Project key goes through (all, the assistant, each project), with the real page and
// the real actions: what is in force after each press, and what Needs you covers there.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS, needsYou, available } = require('../src/actions');
const { createAssistantPage, OPEN } = require('../src/assistant-page');
const { resolve, assistantControls } = require('../src/layout');

const K1 = { id: 'key1', index: 0 };
const ENV = { id: 'key12', index: 11 };
const NEXT = { id: 'key11', index: 10 };
const DOT = [
  { id: 'a', state: 'input', since: 30, title: 'A', url: 'x:a' },
  { id: 'b', state: 'error', since: 10, title: 'B', url: 'x:b' },
  { id: 'c', state: 'working', since: 1, title: 'C', url: 'x:c' },
];

function setup({ peek = false, projects = ['web', 'api'], threads = DOT, opener = true, sessions = [] } = {}) {
  const resolved = resolve(opener ? {} : { layout: { controls: { key1: { single: 'slot.jump', slot: 1 } } } });
  const layout = { ...resolved, controls: assistantControls(resolved) };
  const page = createAssistantPage();
  page.update({ name: 'Dot', url: 'x:dot', threads: () => threads }, {}, layout.controls);
  const calls = [];
  const st = {
    online: true, project: null, projects: projects.map(name => ({ name })), all: new Map(), reset: 0,
    projectName: () => st.project || '',
    cycleProject() { const i = projects.indexOf(st.project); st.project = projects[i + 1] || null; st.reset++; },
    clearProject() { st.project = null; st.reset++; },
    projectFolder: () => (st.project ? `/${st.project}` : ''),
    needsMe: () => sessions.filter(s => !st.project || s.project === st.project).sort((a, b) => a.since - b.since),
  };
  const d = {
    store: () => st, provider: () => ({ id: 'codex', actions: {}, newUrl: f => `new:${f}` }), host: () => 'local', target: () => 't', launching: () => false,
    log() {}, repaintAll() {}, setPage() {}, after() {}, send() {}, ok() {}, alert: i => calls.push(['alert', i]),
    jump: s => calls.push(['jump', s.key]), openUrl: u => calls.push(['openUrl', u]),
    environmentPeek: () => peek, assistantPeek: () => page.peek(), assistantIsPlace: () => page.isPlace(), appClosed: () => false,
    assistantIsOpen: () => page.isOpen(), assistantCanOpen: () => page.canOpen(), assistantClose: () => page.close(),
    assistantNeeds: () => page.needs(), assistantOpen: k => page.perform(d, OPEN, k),
  };
  const at = () => (page.isPlace() ? 'Dot' : st.project || 'all');
  const press = (id, k) => { if (!page.perform(d, id, k)) ACTIONS[id].run(d, k); return at(); };
  return { st, page, d, calls, at, press, layout };
}

test('Project goes through all, the assistant, each project, and round', () => {
  const s = setup();
  assert.deepEqual([1, 2, 3, 4, 5].map(() => s.press('project.next', ENV)), ['Dot', 'web', 'api', 'all', 'Dot']);
});

test('without a source, or without a key for the assistant, only the projects', () => {
  for (const o of [{ threads: null }, { opener: false }]) {
    const s = setup(o);
    assert.deepEqual([1, 2, 3].map(() => s.press('project.next', ENV)), ['web', 'api', 'all']);
  }
});

test('no projects: all and the assistant, and the sessions keep their keys', () => {
  const s = setup({ projects: [] });
  assert.equal(available(s.d, 'project.next'), true);
  assert.deepEqual([1, 2, 3].map(() => s.press('project.next', ENV)), ['Dot', 'all', 'Dot']);
  assert.equal(s.press('project.all', ENV), 'all');
  assert.equal(s.st.reset, 0);
  assert.equal(available(setup({ projects: [], threads: null }).d, 'project.next'), false);
});

test("the assistant's key opens it from anywhere; Back returns there, Project moves on, a hold goes to all", () => {
  const from = () => { const s = setup(); s.press('project.next', ENV); s.press('project.next', ENV); s.press('project.next', ENV); assert.equal(s.at(), 'api'); s.press(OPEN, K1); assert.equal(s.at(), 'Dot'); return s; };
  assert.equal(from().press('assistant.back', K1), 'api');
  assert.equal(from().press('project.next', ENV), 'web');
  assert.equal(from().press('project.all', ENV), 'all');
});

test('opened with the Project key, Back is still on the assistant key', () => {
  const s = setup();
  s.press('project.next', ENV);
  assert.equal(s.page.bind('key1', {}).single, 'assistant.back');
  assert.equal(s.page.bind('key12', s.layout.controls.key12).single, 'project.next');
});

test('Needs you covers the place: everything on all, one project, or the assistant', () => {
  const sessions = [{ key: 's1', project: 'web', since: 20, state: 'input' }, { key: 's2', project: 'api', since: 40, state: 'input' }];
  const s = setup({ sessions });
  assert.deepEqual(needsYou(s.d).map(x => x.key || x.id), ['b', 's1', 'a', 's2']);
  s.press('next', NEXT);
  s.press('project.next', ENV);
  s.press('assistant.waiting', NEXT);
  s.press('project.next', ENV);
  assert.deepEqual(needsYou(s.d).map(x => x.key), ['s1']);
  s.press('next', NEXT);
  assert.deepEqual(s.calls, [['openUrl', 'x:b'], ['openUrl', 'x:a'], ['jump', 's1']]);
});

test('made-up subthreads never reach Needs you on all', () => {
  const s = setup({ threads: DOT.map(t => ({ ...t, sample: true })) });
  assert.deepEqual(needsYou(s.d), []);
});

test('a page over the whole grid leaves Project alone, so the projects stay in reach', () => {
  const controls = Object.fromEntries(Object.entries(resolve({}).controls).map(([id, b]) => [id, b.face === 'slot' ? { face: 'blank' } : b]));
  controls.key1 = { single: OPEN };
  const page = createAssistantPage();
  page.update({ name: 'Dot', threads: () => DOT }, {}, controls);
  page.perform({ repaintAll() {}, ok() {} }, OPEN, ENV);
  assert.equal(page.isOpen(), true);
  assert.equal(page.bind('key12', controls.key12).single, 'project.next');
  assert.equal(page.bind('key1', controls.key1).single, 'assistant.back');
  assert.equal(page.bind('key10', controls.key10).face, 'assistant.empty');
});

// Peeking: what the session keys show and what the keys below do, place by place.
const inside = s => s.page.isOpen();
const does = (s, id) => s.page.bind(id, s.layout.controls[id]).single;

test('peeking: Project goes round every place and the subthreads stay', () => {
  const s = setup({ peek: true });
  s.press(OPEN, K1);
  for (const place of ['web', 'api', 'all', 'Dot', 'web']) {
    assert.equal(s.press('project.next', ENV), place);
    assert.equal(inside(s), true);
    assert.equal(does(s, 'key2'), 'assistant.thread');
    assert.equal(does(s, 'key1'), 'assistant.back');
    assert.equal(does(s, 'key7'), place === 'Dot' ? 'assistant.chat' : 'new');
    assert.equal(does(s, 'key11'), place === 'Dot' ? 'assistant.waiting' : 'next');
    for (const id of ['key10', 'key13', 'key14']) assert.equal(does(s, id), 'none');
  }
});

test('peeking: a hold goes to all and stays; Back shows the place chosen', () => {
  const s = setup({ peek: true });
  s.press(OPEN, K1);
  s.press('project.next', ENV);
  assert.equal(s.press('project.all', ENV), 'all');
  assert.equal(inside(s), true);
  s.press('project.next', ENV);
  s.press('project.next', ENV);
  assert.equal(s.press('assistant.back', K1), 'web');
  assert.equal(inside(s), false);
});

test('peeking: the page turned to stays turned', () => {
  const s = setup({ peek: true, threads: Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, state: 'working', since: i, url: `x:${i}` })) });
  s.press(OPEN, K1);
  s.press('assistant.next', { id: 'key15', index: 14 });
  s.press('project.next', ENV);
  assert.equal(s.page.page(), 1);
});

test('peeking: New opens in the place chosen and leaves the page', () => {
  const s = setup({ peek: true });
  const sent = [];
  s.d.send = c => sent.push(c[0].url);
  s.press(OPEN, K1);
  s.press('project.next', ENV);
  s.press('new', { id: 'key7', index: 6 });
  assert.deepEqual(sent, ['new:/web']);
  assert.equal(inside(s), false);
  assert.equal(s.at(), 'web');
});

test('peeking: Needs you leaves the page for a session, and not for a subthread', () => {
  const s = setup({ peek: true, sessions: [{ key: 's1', project: 'web', since: 20, state: 'input' }] });
  s.press(OPEN, K1);
  s.press('project.all', ENV);
  s.press('next', NEXT);
  assert.deepEqual(s.calls, [['openUrl', 'x:b']]);
  assert.equal(inside(s), true);
  s.press('project.next', ENV);
  s.press('project.next', ENV);
  s.press('next', NEXT);
  assert.deepEqual(s.calls[1], ['jump', 's1']);
  assert.equal(inside(s), false);
});

test('peeking with no projects: all and the assistant, on the same page', () => {
  const s = setup({ peek: true, projects: [] });
  s.press(OPEN, K1);
  assert.deepEqual([1, 2, 3].map(() => s.press('project.next', ENV)), ['all', 'Dot', 'all']);
  assert.equal(inside(s), true);
});

test('peeking turned off half way: the next press leaves the page and goes on', () => {
  const s = setup({ peek: true });
  s.press(OPEN, K1);
  s.press('project.next', ENV);
  s.d.environmentPeek = () => false;
  assert.equal(s.press('project.next', ENV), 'api');
  assert.equal(inside(s), false);
});

test('the page closing by itself forgets the peeking', () => {
  const s = setup({ peek: true });
  s.press(OPEN, K1);
  s.press('project.next', ENV);
  s.page.close();
  s.press(OPEN, K1);
  assert.equal(s.at(), 'Dot');
});

test('peeking: moving on and coming back both say that New and Needs you change, Approve not', () => {
  const { controls } = resolve({ layout: { controls: { key1: { single: OPEN } } } });
  const seen = [];
  const page = createAssistantPage({ changed: () => seen.push(['key7', 'key11', 'key8'].map(id => page.changes(id, controls[id]))) });
  page.update({ name: 'Dot', url: 'x:dot', threads: () => DOT }, {}, controls);
  const d = { repaintAll() {}, ok() {} };
  page.perform(d, OPEN, K1);
  page.peek();
  page.perform(d, OPEN, ENV);
  page.peek();
  page.close();
  assert.deepEqual(seen, Array(5).fill([true, true, false]));
});
