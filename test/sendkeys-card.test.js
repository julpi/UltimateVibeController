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
  for (let i = 0; i < 12 && !said.includes('done d3 ok'); i++) {
    const held = ofCard();
    for (const c of held) calls.splice(calls.indexOf(c), 1);
    await answer();
    calls.push(...held);
  }
  assert.ok(said.includes('done d3 ok'), said.join());
  assert.ok(!said.some(l => l.startsWith('done d1')));
  assert.equal(ofCard().length, 1);
});
