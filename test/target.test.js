// Which session the keys act on, and how the keys show it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/target');
const R = require('../src/render');

const chat = (key, over = {}) => ({ key, title: `Chat ${key}`, inApp: true, state: 'working', since: 0, onScreen: false, ...over });
const store = (list, slots = list.map(s => s.key)) => ({
  all: new Map(list.map(s => [s.key, s])), sessions: new Map(list.map(s => [s.key, s])), slots,
});
const MARK = R.markTarget(R.frame('')).slice(R.markTarget(R.frame('')).lastIndexOf('<rect'), -'</svg>'.length);

test('the target is the chat on screen', () => {
  const b = chat('b', { onScreen: true });
  assert.equal(T.targetOf({ store: store([chat('a'), b]) }), b);
});

test('a chosen rc session wins over the chat on screen', () => {
  const rc = chat('rc_1', { inApp: false, linked: true });
  assert.equal(T.targetOf({ aimed: rc, store: store([chat('b', { onScreen: true })]) }), rc);
});

test('no target while the app is still opening a chat, has none open, or does not tell', () => {
  const on = store([chat('b', { onScreen: true })]);
  assert.equal(T.targetOf({ store: on, arriving: true }), null);
  assert.equal(T.targetOf({ store: store([chat('a')]) }), null);
  assert.equal(T.targetOf({ store: store([chat('a', { onScreen: undefined })]) }), null);
});

test('the mark goes on the session key, or on the key that leads to it', () => {
  const t = chat('b', { onScreen: true });
  const st = store([chat('a'), t]);
  assert.equal(T.markOn({ target: t, store: st, shown: ['a', 'b'] }), 'slot');
  assert.equal(T.markOn({ target: t, store: st, shown: ['a'] }), 'page');
  st.sessions.delete('b'); st.slots = ['a'];
  assert.equal(T.markOn({ target: t, store: st, shown: ['a'] }), 'project');
  assert.equal(T.markOn({ target: null, store: st, shown: [] }), null);
});

test('no key leads to a session that has no slot', () => {
  const t = chat('b', { onScreen: true });
  assert.equal(T.markOn({ target: t, store: store([chat('a'), t], ['a']), shown: ['a'] }), null);
});

test('markTarget draws a white border around the face, which keeps its content', () => {
  const face = R.slotFace(chat('a', { index: 1 }), 0);
  const svg = R.markTarget(face);
  assert.match(MARK, /stroke="#ffffff"/);
  assert.ok(svg.endsWith(`${MARK}</svg>`));
  assert.ok(svg.includes('Chat a'));
  assert.doesNotThrow(() => R.toPng(svg));
});

test('Approve and Reject name the session they answer', () => {
  for (const name of ['approve', 'reject']) {
    const svg = R.commandFace(name, name, { tag: { number: 2, title: 'API <push>' } });
    assert.ok(svg.includes('>2</text>') && svg.includes('API &lt;push&gt;') && svg.includes(name.toUpperCase()));
    assert.ok(!R.commandFace(name, name).includes('<circle cx="24"'));
  }
  const long = R.commandFace('approve', 'Approve', { tag: { number: 12, title: 'Port the whole deck to raw HID' } });
  assert.ok(long.includes('…') && !long.includes('raw HID'));
  assert.ok(R.pictureFace('data:image/png;base64,AA==', 'Yes', { name: 'approve', tag: { number: 3, title: 'Docs' } }).includes('Docs'));
  assert.ok(R.askFace('approve', { title: 'Docs', number: 3, tool: 'Bash', text: 'ls' }).includes('>3</text>'));
});

test('a session without a key is named without a number', () => {
  const svg = R.commandFace('approve', 'Approve', { tag: { number: null, title: 'Docs' } });
  assert.ok(svg.includes('Docs') && !svg.includes('null'));
});
