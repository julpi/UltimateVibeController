// What could go wrong with two pads at once, and with keys that wait for the keyboard: none of it may
// answer a request you did not mean to answer.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startSim } = require('../tools/sim');
const { HOLD_MS } = require('../src/controls');

const wait = ms => new Promise(r => setTimeout(r, ms));
let sim;
let from;
const told = [];
const keys = () => sim.sent.slice(from).filter(c => c.op === 'keys').map(c => c.keys);
const approvals = () => keys().filter(k => k.includes('{ENTER}'));
const press = async control => { await sim.window({ op: 'down', control }); await sim.window({ op: 'up', control }); };
const red = id => sim.svg(id).includes('opacity="0.28"') && /fill="#ef4444"[^>]*opacity="0.28"/.test(sim.svg(id));
const flashed = id => sim.svg(id).includes('opacity="0.28"');
// Presses Approve while the window has the keyboard, and gives the keyboard back.
async function approveFromKeyboard() {
  await sim.window({ op: 'keyboard', on: true });
  told.length = 0;
  await press('key8');
  await sim.until(() => told.some(m => m.op === 'giveBack'));
  await sim.window({ op: 'keyboard', on: false });
}
before(async () => {
  sim = await startSim({
    sessions: [
      { id: 'login', title: 'Fix the login page', project: 'web', state: 'input' },
      { id: 'docs', title: 'Tidy the docs', project: 'web', state: 'input' },
    ],
    open: 'login',
    config: { layout: { controls: { key9: { single: 'ship', double: 'stop' } } } },
  });
  // You have gone to the app each time, so the window does not take the keyboard again.
  sim.onWindow = m => { told.push(m); if (m.op === 'takeBack') sim.window({ op: 'keyboard', on: false }).catch(() => {}); };
  await sim.window({ op: 'open' });
});
after(() => sim.stop());
beforeEach(async () => {
  await sim.window({ op: 'keyboard', on: false });
  await sim.open('login');
  await sim.set('login', { state: 'input' });
  await wait(1700); // the deck has read it, and the last test's taps are over
  from = sim.sent.length;
});

test('an approval that waited goes out when nothing changed', async () => {
  await approveFromKeyboard();
  await sim.until(() => approvals().length === 1);
});

test('you open another chat while it waits: the approval goes nowhere, and the key says so', async () => {
  await approveFromKeyboard();
  await sim.open('docs');
  await sim.until(() => red('key8'));
  await wait(300);
  assert.deepEqual(approvals(), []);
});

test('the chat has another request by then: the approval was not for that one', async () => {
  await approveFromKeyboard();
  await sim.set('login', { state: 'input', tool: 'Write' });
  await sim.until(() => red('key8'));
  await wait(300);
  assert.deepEqual(approvals(), []);
});

test('a request comes up while a key that types waits: its Enter must not answer it', async () => {
  await sim.set('login', { state: 'done' });
  await wait(1700);
  await sim.window({ op: 'keyboard', on: true });
  await press('key10');
  await sim.window({ op: 'keyboard', on: false });
  await sim.set('login', { state: 'input' });
  await sim.until(() => red('key10'));
  await wait(300);
  assert.equal(sim.sent.length, from);
});

test('the sessions cannot be read by then: a key that types types nothing, and works again after', async () => {
  // A session record the deck cannot make sense of.
  const record = fs.readdirSync(sim.home, { recursive: true }).find(f => f.endsWith('local_login.json') && JSON.parse(fs.readFileSync(path.join(sim.home, f))).sessionId);
  const broken = path.join(sim.home, path.dirname(record), 'local_broken.json');
  await sim.set('login', { state: 'done' });
  await wait(1700);
  await sim.window({ op: 'keyboard', on: true });
  const log = sim.log.length;
  await press('key10');
  fs.writeFileSync(broken, JSON.stringify({ sessionId: 'broken', gitAnchors: { commonDir: ['/work/.git'] } }));
  try {
    await sim.window({ op: 'keyboard', on: false });
    await sim.until(() => red('key10'));
    await wait(300);
    assert.ok(sim.log.slice(log).some(l => /snapshot failed/.test(l)));
    assert.equal(sim.sent.length, from);
  } finally { fs.rmSync(broken); }
  await wait(1700);
  await press('key10');
  await sim.until(() => sim.sent.length > from);
});

test('a session key and then Approve: nothing is approved in the chat that key opens', async () => {
  await sim.window({ op: 'keyboard', on: true });
  await press(sim.keyOf('Tidy the docs'));
  await press('key8');
  await sim.until(() => red('key8'));
  await sim.window({ op: 'keyboard', on: false });
  await sim.until(() => sim.app().open === 'docs');
  await wait(300);
  assert.deepEqual(approvals(), []);
});

test('a session key and then Ship: nothing is typed in the chat that key opens, nor in the one it leaves', async () => {
  for (const id of ['login', 'docs']) await sim.set(id, { state: 'done' });
  await wait(1700);
  await sim.window({ op: 'keyboard', on: true });
  await press(sim.keyOf('Tidy the docs'));
  await press('key10');
  await sim.window({ op: 'keyboard', on: false });
  await sim.until(() => red('key10'));
  await sim.until(() => sim.app().open === 'docs');
  await wait(300);
  assert.deepEqual(sim.sent.slice(from).map(c => c.op), ['open']);
  await press('key10');
  await sim.until(() => sim.sent.length > from + 1);
  await sim.set('docs', { state: 'input' });
});

test('Ship while a chat is still being opened, on either pad: refused, and it works once the chat is there', async () => {
  const slow = await startSim({
    sessions: [{ id: 'login', title: 'Fix the login', state: 'done' }, { id: 'docs', title: 'Tidy the docs', state: 'done' }], open: 'login', openMs: 1500,
  });
  try {
    await slow.window({ op: 'open' });
    await slow.until(() => slow.keyOf('Tidy the docs'));
    await slow.tap(slow.keyOf('Tidy the docs'));
    await slow.tap('key10');
    await slow.until(() => /opacity="0.28"/.test(slow.svg('key10')));
    await wait(500);
    await slow.window({ op: 'down', control: 'key10' });
    await slow.window({ op: 'up', control: 'key10' });
    await wait(1500);
    assert.deepEqual(slow.sent.map(c => c.op), ['open']);
    assert.equal(slow.log.filter(l => /not sent: a chat is still being opened|dropped: the pad still marked another session/.test(l)).length, 2);
    await slow.tap('key10');
    await slow.until(() => slow.sent.length === 2);
  } finally { await slow.stop(); }
});

test('Approve on both pads at once approves once', async () => {
  await sim.window({ op: 'keyboard', on: true });
  await press('key8');
  await sim.down('key8');
  await sim.up('key8');
  await sim.window({ op: 'keyboard', on: false });
  await sim.until(() => red('key8'));
  await sim.until(() => approvals().length === 1);
  await wait(300);
  assert.equal(approvals().length, 1);
});

test('an app that does not say which chat is on screen: no approval waits, and the next press works', async () => {
  await sim.front('codex');
  await sim.until(() => sim.log.some(l => /deck target -> codex/.test(l)));
  await sim.window({ op: 'keyboard', on: true });
  told.length = 0;
  await press('key8');
  await sim.until(() => red('key8') && told.some(m => m.op === 'giveBack'));
  await sim.window({ op: 'keyboard', on: false });
  await wait(700);
  assert.deepEqual(approvals(), []);
  await press('key8');
  await sim.until(() => approvals().length === 1);
  await sim.front('claude');
  await sim.until(() => /deck target -> claude/.test(sim.log.filter(l => /deck target/.test(l)).at(-1)));
});

test('the keys answer within 200 ms while the keyboard is on its way back, on either pad', async () => {
  for (const on of [() => press('key8'), async () => { await sim.down('key8'); await sim.up('key8'); }]) {
    await sim.window({ op: 'keyboard', on: true });
    await sim.until(() => !flashed('key8'));
    const at = Date.now();
    await on();
    await sim.until(() => flashed('key8'));
    assert.ok(Date.now() - at < 200, `${Date.now() - at} ms`);
    // Never given back: refused, in red.
    await sim.until(() => red('key8'));
    await sim.window({ op: 'keyboard', on: false });
  }
  await wait(700);
  assert.deepEqual(approvals(), []);
});

test('a dictation the app never heard of is not shown as on', async () => {
  await sim.window({ op: 'keyboard', on: true });
  const log = sim.log.length;
  await press('round1');
  await sim.until(() => sim.log.slice(log).some(l => /kept the keyboard/.test(l)));
  await sim.window({ op: 'keyboard', on: false });
  await wait(600);
  await press('round1');
  await sim.until(() => keys().length === 1);
  await wait(1300);
  assert.deepEqual(approvals(), []); // it began a dictation; it did not send one
  await press('round1');
  await sim.until(() => approvals().length === 1);
});

test('a press on one pad does not shorten a hold on the other', async () => {
  await sim.down('key8');
  await wait(700);
  await sim.window({ op: 'down', control: 'key8' });
  await sim.window({ op: 'cancel', control: 'key8' });
  await sim.up('key8');
  await wait(500);
  assert.deepEqual(approvals(), []);
});

test('one tap on each pad is two single presses, not a double one', async () => {
  const log = sim.log.length;
  await sim.tap('key9');
  await press('key9');
  await wait(600);
  const ran = sim.log.slice(log).filter(l => /gesture \w+ on key9/.test(l)).map(l => /gesture (\w+)/.exec(l)[1]);
  assert.deepEqual(ran, ['single', 'single']);
});

test('closing the window leaves a dictation held on the pad alone', async () => {
  await sim.down('round1');
  await sim.until(() => keys().length === 1);
  await sim.window({ op: 'down', control: 'key3' });
  await sim.window({ op: 'close' });
  await wait(300);
  assert.equal(keys().length, 1);
  await sim.window({ op: 'open' });
  await wait(HOLD_MS);
  await sim.up('round1');
  await sim.until(() => approvals().length === 1);
});
