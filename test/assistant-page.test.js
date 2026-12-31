// The page of the assistant's subthreads: what each control is bound to while it is open, and every
// way out of it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/controls');
const R = require('../src/render');
const Layout = require('../src/layout');
// The layout as it is where the assistant has its key: the first page, in an app with one.
const resolve = cfg => { const r = Layout.resolve(cfg); return { ...r, controls: Layout.assistantControls(r) }; };
const { getProvider } = require('../src/providers');
const { createAssistantPage, offered, sampleThreads, OPEN } = require('../src/assistant-page');

const LAYOUT = resolve({ layout: { version: 1, controls: { key1: { single: OPEN } } } });
const make = (n, state = 'working') => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, state, title: `T${i}`, since: 1000 - i }));

function setup(threads, layout = LAYOUT) {
  const calls = [];
  const rec = n => (...a) => calls.push([n, ...a]);
  const d = { ok: rec('ok'), alert: rec('alert'), openUrl: rec('openUrl'), log: () => {}, repaintAll: () => {} };
  const v = createAssistantPage();
  const set = (t, controls = layout.controls) => v.update(t === undefined ? null : { name: 'Dot', url: 'app://dot', threads: () => t }, {}, controls);
  set(threads);
  const at = id => v.bind(id, layout.controls[id] || {});
  const press = id => { const b = at(id); return v.perform(d, b.single, { id, index: 0, thread: b.thread }); };
  const shown = () => C.KEYS.map(k => at(k.id).thread).filter(Boolean);
  return { v, set, at, press, shown, calls };
}

test('the layout takes the action and its face, with no problems', () => {
  assert.deepEqual(LAYOUT.problems, []);
  assert.deepEqual(LAYOUT.controls.key1, { face: 'assistant', single: OPEN });
  assert.equal(LAYOUT.slotsPerPage, 6, 'a session key on the other pages');
});

test('closed, every control keeps its own binding', () => {
  const { at } = setup(make(3));
  for (const c of C.ALL) assert.equal(at(c.id), LAYOUT.controls[c.id]);
});

test('open: Back on key1, a subthread on each session key, and nothing reaches a hidden session', () => {
  const { v, at, press, shown } = setup(make(3));
  press('key1');
  assert.ok(v.isOpen());
  assert.equal(at('key1').single, 'assistant.back');
  assert.deepEqual(shown(), ['t0', 't1', 't2']);
  for (const c of C.PRESSABLE) {
    const b = at(c.id);
    for (const g of ['single', 'double', 'triple', 'long']) assert.doesNotMatch(b[g] || '', /^(slot|page)\./, c.id);
  }
  for (const id of ['key2', 'key3', 'key4']) assert.equal(at(id).long, undefined, id);
  assert.deepEqual(at('key5'), { face: 'assistant.empty' }, 'an empty key does nothing');
  press('key1');
  assert.equal(v.isOpen(), false);
});

test('open: what means something to an assistant stays, New and Needs you are about it, the rest is dark', () => {
  const { at, press } = setup(make(20));
  press('key1');
  for (const id of ['key8', 'key9', 'key12', 'round1', 'round2', 'knob', 'strip1', 'strip2', 'strip3']) assert.deepEqual(at(id), LAYOUT.controls[id], id);
  assert.deepEqual(at('key7'), { face: 'assistant.chat', single: 'assistant.chat' });
  assert.deepEqual(at('key11'), { face: 'assistant.waiting', single: 'assistant.waiting' });
  assert.deepEqual(at('key15'), { ...LAYOUT.controls.key15, single: 'assistant.next' });
  for (const id of ['key10', 'key13', 'key14']) {
    const b = at(id);
    assert.equal(b.face, 'blank', id);
    for (const g of ['single', 'double', 'triple', 'long']) assert.ok(!b[g] || b[g] === 'none', id);
  }
});

test('nothing that types into the message box is left on any control', () => {
  const { v, press } = setup(make(2));
  press('key1');
  for (const a of ['ship', 'plan', 'code-review', 'model.next', 'model.default']) {
    for (const g of ['single', 'double', 'triple', 'long']) assert.equal(v.bind('round1', { [g]: a })[g], 'none', a);
  }
});

test('a key turned off or renamed drops its own picture and name', () => {
  const { v, press } = setup(make(2));
  press('key1');
  assert.deepEqual(v.bind('key10', { face: 'ship', single: 'ship', image: 'a.png', label: 'Go' }), { face: 'blank', single: 'none' });
  assert.deepEqual(v.bind('key8', { face: 'approve', single: 'approve', icon: 'a.png' }), { face: 'approve', single: 'approve', icon: 'a.png' });
});

test('Chat opens the assistant, and is off when the app has no link to it', () => {
  const s = setup(make(2));
  s.press('key1'); s.press('key7');
  assert.deepEqual(s.calls, [['openUrl', 'app://dot'], ['ok', 0]]);
  s.v.update({ name: 'Dot', threads: () => make(2) }, {}, LAYOUT.controls);
  assert.equal(s.at('key7').single, 'none');
  assert.equal(getProvider('codex').assistant.url, 'codex://dots');
});

test('Needs you: the longest wait first, then the oldest failure, then nothing to do', () => {
  const t = (id, state, since) => ({ id, state, since, url: `x:${id}` });
  for (const [list, want] of [
    [[t('a', 'input', 5), t('b', 'input', 2), t('c', 'error', 1)], [['openUrl', 'x:b'], ['ok', 0]]],
    [[t('a', 'error', 5), t('b', 'error', 2), t('c', 'working', 1)], [['openUrl', 'x:b'], ['ok', 0]]],
    [[t('c', 'working', 1)], [['ok', 0]]],
    [[{ id: 'a', state: 'input', since: 1 }], [['alert', 0]]],
  ]) {
    const { press, calls } = setup(list);
    press('key1'); press('key11');
    assert.deepEqual(calls, want);
  }
});

// Every subthread can be reached, `first` of them on the first page, turning with `turn`.
function walk(layout, n, pages, first, turn) {
  const { v, press, shown } = setup(make(n), layout);
  v.perform({ repaintAll() {}, ok() {}, log() {} }, OPEN, { index: 0 });
  assert.equal(v.pages(), pages, `${n} subthreads`);
  assert.equal(shown().length, first, `${n} subthreads`);
  const seen = new Set(shown());
  for (let i = 1; i < pages; i++) { press(turn); shown().forEach(id => seen.add(id)); }
  assert.equal(seen.size, n, 'every subthread is reachable');
  if (pages > 1) { press(turn); assert.equal(v.page(), 0, 'round to the first'); }
}

test('page sizes: 0, 1, a full page, one over, many; the Page key turns them', () => {
  for (const [n, pages, first] of [[0, 1, 0], [1, 1, 1], [5, 1, 5], [6, 2, 5], [10, 2, 5], [11, 3, 5], [200, 40, 5]]) walk(LAYOUT, n, pages, first, 'key15');
});

test('with no Page key, the last session key turns the page once there is a second one', () => {
  const l = resolve({ layout: { controls: { key1: { single: OPEN }, key15: null } } });
  for (const [n, pages, first] of [[5, 1, 5], [6, 2, 4], [8, 2, 4], [9, 3, 4]]) walk(l, n, pages, first, 'key6');
});

test('with fewer than two session keys the page takes the whole grid but Project', () => {
  const none = Object.fromEntries(['key2', 'key3', 'key4', 'key5'].map(k => [k, null]));
  const l = resolve({ layout: { controls: { key1: { single: OPEN }, ...none } } });
  assert.equal(l.slotsPerPage, 2);
  for (const [n, pages, first] of [[13, 1, 13], [14, 2, 12]]) walk(l, n, pages, first, 'key15');
});

test('Back is the key that opened the page, wherever it is', () => {
  const l = resolve({ layout: { controls: { key9: { single: OPEN } } } });
  const { at, press, shown } = setup(make(9), l);
  press('key9');
  assert.equal(at('key9').single, 'assistant.back');
  assert.equal(shown().length, 6);
  assert.equal(at('key8').single, 'approve');
});

test('two keys that open it: Back is the one pressed, also after a refresh', () => {
  const l = resolve({ layout: { controls: { key1: { single: OPEN }, key3: { single: 'slot.jump', double: OPEN, slot: 3 } } } });
  const { v, set, at, press } = setup(make(9), l);
  v.perform({ repaintAll() {} }, OPEN, { id: 'key3', index: 2 });
  set(make(9));
  assert.equal(at('key3').single, 'assistant.back');
  assert.equal(at('key1').single, 'assistant.thread');
  v.close();
  press('key1');
  assert.equal(at('key1').single, 'assistant.back');
  assert.equal(at('key3').single, 'assistant.thread');
});

test('opened by a double press on a session key, that key is Back', () => {
  const l = resolve({ layout: { controls: { key3: { single: 'slot.jump', double: OPEN, slot: 3 } } } });
  const { v, at } = setup(make(3), l);
  v.perform({ repaintAll() {} }, OPEN, { id: 'key3', index: 2 });
  assert.deepEqual(at('key3'), { face: 'assistant.back', single: 'assistant.back' });
});

test('another control that turns pages leaves every session key to the subthreads', () => {
  const l = resolve({ layout: { controls: { key1: { single: OPEN }, key15: null, round1: { double: 'page.prev' } } } });
  const { v, shown } = setup(make(6), l);
  v.perform({ repaintAll() {} }, OPEN, { id: 'key1', index: 0 });
  assert.equal(shown().length, 5);
});

test('changes: which controls do something else once it opens', () => {
  const { v } = setup(make(3));
  const ids = C.PRESSABLE.filter(c => v.changes(c.id, LAYOUT.controls[c.id] || {})).map(c => c.id);
  assert.deepEqual(ids, ['key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key7', 'key10', 'key11', 'key13', 'key14', 'key15']);
  setup(null).v.changes('key2', {});
});

test('buttons without a screen turn this page and cannot touch the hidden sessions', () => {
  const { v } = setup(make(20));
  v.perform({ repaintAll() {}, ok() {}, log() {} }, OPEN, { index: 0 });
  assert.deepEqual(v.bind('round1', { face: 'page', single: 'page.toggle', double: 'page.prev', long: 'slot.hide' }),
    { face: 'page', single: 'assistant.next', double: 'assistant.prev', long: 'none' });
  assert.equal(v.bind('round2', { single: 'stop', double: OPEN }).double, 'assistant.back');
});

test('it closes when the source goes, the app has none, or no control opens it any more', () => {
  for (const leave of [s => s.set(null), s => s.set(undefined), s => s.set(make(3), Layout.resolve({}).controls), s => s.v.close()]) {
    const s = setup(make(3));
    s.press('key1');
    leave(s);
    assert.equal(s.v.isOpen(), false);
    assert.equal(s.at('key2'), LAYOUT.controls.key2);
  }
});

test('the page shown stays in range when subthreads go away', () => {
  const { v, set, press, shown } = setup(make(30));
  press('key1'); press('key15'); press('key15');
  assert.equal(v.page(), 2);
  set(make(2));
  assert.equal(v.page(), 0);
  assert.equal(shown().length, 2);
});

test('with no source the key opens the assistant itself, and alerts only when there is no link to it', () => {
  const { v, press, calls } = setup(null);
  assert.equal(v.summary().ready, true);
  assert.match(R.assistantFace(v.summary()), /open chat/);
  assert.equal(v.canOpen(), false, 'nothing for the Project key to open');
  assert.equal(press('key1'), true);
  assert.equal(v.isOpen(), false);
  assert.deepEqual(calls, [['openUrl', 'app://dot'], ['ok', 0]]);
  v.update({ name: 'Dot', threads: () => null }, {}, LAYOUT.controls);
  assert.equal(v.summary().ready, false);
  press('key1');
  assert.deepEqual(calls.slice(2), [['alert', 0]]);
});

test('offered: only a sure no takes the assistant away', () => {
  const a = { name: 'Dot' };
  assert.equal(offered(undefined, {}), null);
  assert.equal(offered(a, {}), a);
  for (const [said, there] of [[true, true], [undefined, true], [null, true], [false, false]]) assert.equal(!!offered({ ...a, available: () => said }, {}), there, String(said));
});

test('waiting first, then failed, working, done; newest first; unknown states and ids left out', () => {
  const t = (id, state, since) => ({ id, state, since, title: id });
  const { press, shown } = setup([t('d', 'done', 9), t('w1', 'working', 1), t('w2', 'working', 5), t('e', 'error', 1), t('i', 'input', 1), t('x', 'toString', 1), t('', 'done', 1)]);
  press('key1');
  assert.deepEqual(shown(), ['i', 'e', 'w2', 'w1', 'd']);
});

test('a press opens the link of a subthread, or alerts when it has none', () => {
  const { press, calls } = setup([{ id: 'a', state: 'input', since: 2, url: 'codex://x' }, { id: 'b', state: 'input', since: 1 }]);
  press('key1'); press('key2'); press('key3');
  assert.deepEqual(calls, [['openUrl', 'codex://x'], ['ok', 0], ['alert', 0]]);
});

test('titles: emoji are dropped, an empty one gets a name', () => {
  const { v } = setup([{ id: 'a', state: 'done', title: '🏖️ Trip 👩‍💻 plan' }, { id: 'b', state: 'done', title: '🎉' }, { id: 'c', state: 'done', title: 'Top 10 #1' }]);
  assert.equal(v.thread('a').title, 'Trip plan');
  assert.equal(v.thread('b').title, 'Untitled');
  assert.equal(v.thread('c').title, 'Top 10 #1');
});

test('Codex offers made-up subthreads only when asked, marked as such; other apps offer none', () => {
  const { threads } = getProvider('codex').assistant;
  assert.equal(threads({}), null);
  assert.ok(threads({ assistantSample: true }).every(t => t.sample && !t.url));
  assert.equal(getProvider('claude').assistant, undefined);
  const { v } = setup(sampleThreads());
  assert.match(R.assistantFace(v.summary()), /SAMPLE/);
});

test('it says when it opens and closes, once each', () => {
  let n = 0;
  const v = createAssistantPage({ changed: () => n++ });
  v.update({ name: 'Dot', threads: () => make(2) }, {}, LAYOUT.controls);
  v.close();
  assert.equal(n, 0);
  v.perform({ repaintAll() {} }, OPEN, {});
  assert.equal(n, 1);
  v.close(); v.close();
  assert.equal(n, 2);
});
