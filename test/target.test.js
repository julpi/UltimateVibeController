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

test('no target once the Claude app is closed, though its log still names the last chat', () => {
  assert.equal(T.targetOf({ store: store([chat('b', { onScreen: true })]), closed: true }), null);
});

test('the request on screen: only one that is surely in the chat on screen', () => {
  const card = over => chat('a', { state: 'input', card: true, since: 7, ...over });
  const on = { onScreen: true };
  const request = (list, rest) => T.requestOn({ store: store(list), ...rest });
  assert.equal(request([card(on)]), 'a@7');
  assert.notEqual(request([card({ ...on, since: 8 })]), 'a@7');
  assert.equal(request([card(on), chat('b', { card: true })]), 'a@7');
  // Codex: one thread has the focus, another has the request, and nothing says which is on screen.
  assert.equal(request([card({ onScreen: undefined }), chat('b', { onScreen: undefined, focused: true })]), null);
  assert.equal(request([card(), chat('b', on)]), null);
  assert.equal(request([chat('a', { ...on, state: 'input', question: true })]), null);
  assert.equal(request([card(on)], { arriving: true }), null);
  assert.equal(request([card(on)], { closed: true }), null);
  assert.equal(T.requestOn({ store: { ...store([card(on)]), online: false } }), null);
});

test('where typed keys go: the chat and the requests open there, and nowhere certain without the sessions', () => {
  const at = (list, rest) => T.placeOf({ store: store(list), target: 'claude:local', chat: 'a', ...rest });
  const on = chat('a', { onScreen: true });
  assert.equal(at([on]), at([{ ...on, state: 'done' }]));
  assert.notEqual(at([on]), at([on], { chat: 'b' }));
  assert.notEqual(at([on]), at([on], { target: 'codex:local' }));
  assert.notEqual(at([on]), at([{ ...on, card: true }]));
  assert.notEqual(at([{ ...on, card: true }]), at([{ ...on, card: true, since: 9 }]));
  assert.equal(at([on]), at([on, chat('b', { card: true })])); // in a chat that is not on screen
  assert.equal(T.placeOf({ store: { ...store([on]), online: false }, target: 'claude:local', chat: 'a' }), null);
});

test('markTarget draws a white border around the face, which keeps its content', () => {
  const face = R.slotFace(chat('a', { index: 1 }), 0);
  const svg = R.markTarget(face);
  assert.match(MARK, /stroke="#ffffff"/);
  assert.ok(svg.endsWith(`${MARK}</svg>`));
  assert.ok(svg.includes('Chat a'));
  assert.doesNotThrow(() => R.toPng(svg));
});
