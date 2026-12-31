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

test('markTarget draws a white border around the face, which keeps its content', () => {
  const face = R.slotFace(chat('a', { index: 1 }), 0);
  const svg = R.markTarget(face);
  assert.match(MARK, /stroke="#ffffff"/);
  assert.ok(svg.endsWith(`${MARK}</svg>`));
  assert.ok(svg.includes('Chat a'));
  assert.doesNotThrow(() => R.toPng(svg));
});
