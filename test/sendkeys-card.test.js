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

test('looking at the card or choosing on it brings no app forward, so no key waits or lands elsewhere', { skip: process.platform === 'win32' }, async () => {
  // The two looks above end first.
  for (let i = 0; i < 20; i++) { for (const c of calls.splice(0)) c.done(null, 'true', ''); await tick(); }
  const fronts = async cmd => {
    const order = [];
    let over = false;
    take(JSON.stringify({ op: 'card', id: 'c1', target: 'claude', ...cmd }), l => { over = over || l.startsWith('done'); });
    for (let i = 0; i < 20 && !over; i++) {
      await tick();
      for (const c of calls.splice(0)) {
        if (c.args.some(a => String(a).includes('app-card-mac'))) order.push('card');
        if (c.args.some(a => /frontmost/.test(String(a)))) { order.push('front'); assert.ok(!c.args.some(a => /delay/.test(String(a))), 'nor is there a wait in the line of the keys'); }
        c.done(null, c.args.some(a => String(a).includes('app-card-mac')) ? 'ok' : 'true', '');
      }
    }
    assert.ok(over);
    return order;
  };
  assert.deepEqual(await fronts({ do: 'read' }), ['card']);
  assert.deepEqual(await fronts({ do: 'pick' }), ['card']);
  assert.deepEqual(await fronts({ do: 'note' }), ['card', 'front'], 'you type the note, so the app comes forward once its field is open');
});
