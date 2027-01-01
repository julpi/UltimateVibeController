// The macOS helper: looking at the app's card takes a second or two, and no key may wait for that.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');

const calls = [];
cp.execFile = (cmd, args, opts, done = opts) => { calls.push({ args, done }); };
const { take } = require('../src/sendkeys-mac');
const tick = () => new Promise(f => setTimeout(f, 20));
const ofCard = () => calls.filter(c => c.args.some(a => String(a).includes('app-card-mac')));

test('a key is typed while the card is being read, and two looks at the card do not overlap', { skip: process.platform === 'win32' }, async () => {
  const said = [];
  const say = l => said.push(l);
  const answer = async () => { for (const c of calls.splice(0)) c.done(null, 'true', ''); await tick(); };
  take(JSON.stringify({ op: 'card', do: 'read', id: 'd1', target: 'claude' }), say);
  take(JSON.stringify({ op: 'card', do: 'pick', id: 'd2', target: 'claude' }), say);
  take(JSON.stringify({ op: 'keys', keys: '{ENTER}', id: 'd3', target: 'claude' }), say);
  for (let i = 0; i < 20 && !(said.includes('done d3 ok') && ofCard().length); i++) {
    const held = ofCard();
    for (const c of held) calls.splice(calls.indexOf(c), 1);
    await answer();
    calls.push(...held);
  }
  assert.ok(said.includes('done d3 ok'), said.join());
  assert.ok(!said.some(l => l.startsWith('done d1')));
  assert.equal(ofCard().length, 1);
});

test('the card never brings the app forward while a key is on its way to another one', { skip: process.platform === 'win32' }, async () => {
  // The two looks above end first.
  for (let i = 0; i < 20; i++) { for (const c of calls.splice(0)) c.done(null, 'true', ''); await tick(); }
  const said = [];
  const fronts = () => calls.filter(c => c.args.some(a => /to activate$/.test(String(a))));
  take(JSON.stringify({ op: 'keys', keys: '{ENTER}', id: 'k1', target: 'codex' }), l => said.push(l));
  take(JSON.stringify({ op: 'card', do: 'read', id: 'c1', target: 'claude' }), l => said.push(l));
  let most = 0;
  for (let i = 0; i < 20 && !ofCard().length; i++) {
    await tick();
    most = Math.max(most, fronts().length);
    const c = calls.find(x => !ofCard().includes(x));
    if (c) { calls.splice(calls.indexOf(c), 1); c.done(null, 'true', ''); }
  }
  assert.equal(most, 1, 'one at a time brings an app forward');
  assert.ok(said.includes('done k1 ok'));
  assert.equal(ofCard().length, 1, 'and then the card is looked at');
});
