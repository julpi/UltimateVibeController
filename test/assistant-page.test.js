// The page of the assistant's subthreads: what each control is bound to while it is open, and every
// way out of it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/controls');
const R = require('../src/render');
const { resolve } = require('../src/layout');
const { getProvider } = require('../src/providers');
const { createAssistantPage, sampleThreads, OPEN } = require('../src/assistant-page');

const LAYOUT = resolve({ layout: { version: 1, controls: { key1: { single: OPEN } } } });
const make = (n, state = 'working') => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, state, title: `T${i}`, since: 1000 - i }));

function setup(threads, reachable = true) {
  const calls = [];
  const rec = n => (...a) => calls.push([n, ...a]);
  const d = { ok: rec('ok'), alert: rec('alert'), openUrl: rec('openUrl'), log: () => {}, repaintAll: () => {} };
  const v = createAssistantPage();
  const set = (t, r = true) => v.update(t === undefined ? null : { name: 'Dot', threads: () => t }, {}, r);
  set(threads, reachable);
  const at = id => v.bind(id, LAYOUT.controls[id] || {});
  const press = id => { const b = at(id); return v.perform(d, b.single, { id, index: 0, thread: b.thread }); };
  const shown = () => C.KEYS.map(k => at(k.id).thread).filter(Boolean);
  return { v, set, at, press, shown, calls };
}

test('the layout takes the action and its face, with no problems', () => {
  assert.deepEqual(LAYOUT.problems, []);
  assert.deepEqual(LAYOUT.controls.key1, { face: 'assistant', single: OPEN });
  assert.equal(LAYOUT.slotsPerPage, 5);
});

test('closed, every control keeps its own binding', () => {
  const { at } = setup(make(3));
  for (const c of C.ALL) assert.equal(at(c.id), LAYOUT.controls[c.id]);
});

test('open: Back on key1, a subthread per key, no hold and no session action anywhere', () => {
  const { v, at, press, shown } = setup(make(3));
  press('key1');
  assert.ok(v.isOpen());
  assert.equal(at('key1').single, 'assistant.back');
  assert.deepEqual(shown(), ['t0', 't1', 't2']);
  for (const c of C.PRESSABLE) {
    const b = at(c.id);
    for (const g of ['single', 'double', 'triple', 'long']) assert.doesNotMatch(b[g] || '', /^(slot|page)\./, c.id);
    if (c.kind === 'key') assert.equal(b.long, undefined, c.id);
  }
  assert.equal(at('key5').single, undefined, 'an empty key does nothing');
  press('key1');
  assert.equal(v.isOpen(), false);
});

test('page sizes: 0, 1, a full page, one over, many', () => {
  for (const [n, pages, first] of [[0, 1, 0], [1, 1, 1], [14, 1, 14], [15, 2, 13], [26, 2, 13], [27, 3, 13], [200, 16, 13]]) {
    const { v, at, press, shown } = setup(make(n));
    press('key1');
    assert.equal(v.pages(), pages, `${n} subthreads`);
    assert.equal(shown().length, first, `${n} subthreads`);
    const seen = new Set(shown());
    for (let i = 1; i < pages; i++) { press('key15'); shown().forEach(id => seen.add(id)); }
    assert.equal(seen.size, n, 'every subthread is reachable');
    if (pages > 1) { press('key15'); assert.equal(v.page(), 0, 'round to the first'); }
    else assert.notEqual(at('key15').single, 'assistant.next');
  }
});

test('buttons without a screen turn this page and cannot touch the hidden sessions', () => {
  const { v } = setup(make(20));
  v.perform({ repaintAll() {}, ok() {}, log() {} }, OPEN, { index: 0 });
  assert.deepEqual(v.bind('round1', { face: 'page', single: 'page.toggle', double: 'page.prev', long: 'slot.hide' }),
    { single: 'assistant.next', double: 'assistant.prev', long: 'none' });
  for (const a of ['next', 'project.next', 'project.all', 'ship', 'slot.jump', 'some.new-action']) assert.equal(v.bind('knob', { single: a }).single, 'none', a);
  assert.equal(v.bind('round2', { single: 'stop' }).single, 'stop');
  assert.equal(v.bind('knob', { left: 'effort.down' }).left, 'effort.down');
});

test('it closes when the source goes, the app has none, or no control opens it any more', () => {
  for (const leave of [s => s.set(null), s => s.set(undefined), s => s.set(make(3), false), s => s.v.close()]) {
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

test('with no source the key alerts and opens nothing', () => {
  const { v, press, calls } = setup(null);
  assert.equal(press('key1'), true);
  assert.equal(v.isOpen(), false);
  assert.deepEqual(calls, [['alert', 0]]);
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
  v.update({ name: 'Dot', threads: () => make(2) }, {}, true);
  v.close();
  assert.equal(n, 0);
  v.perform({ repaintAll() {} }, OPEN, {});
  assert.equal(n, 1);
  v.close(); v.close();
  assert.equal(n, 2);
});
