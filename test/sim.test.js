// The simulator: the whole deck with a made-up pad and made-up apps (tools/sim/).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { startSim } = require('../tools/sim');
const { faultsOf } = require('../tools/qa/run');

const SESSIONS = [
  { id: 'login', title: 'Fix the login page', project: 'web', state: 'input', model: 'claude-opus-5', effort: 'medium' },
  { id: 'docs', title: 'Tidy the docs', project: 'docs', state: 'done' },
];

let sim;
before(async () => { sim = await startSim({ sessions: SESSIONS, open: 'login' }); });
after(() => sim.stop());

test('the faces are read from the pad, after the driver has sent them as the pad wants them', async () => {
  const key = sim.keyOf('Fix the login page');
  assert.match(key, /^key[1-6]$/);
  assert.deepEqual(sim.texts('key7'), ['NEW']);
  const image = await sim.image('key7'); // what the pad was given: a JPEG it accepts
  assert.deepEqual([...image.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.ok(image.length <= 9000);
  assert.deepEqual(await sim.faults(), []);
});

test('Approve answers the card in the made-up Claude app, which then goes on', async () => {
  await sim.tap('key8');
  await sim.until(() => sim.sent.some(c => c.op === 'keys' && c.keys.includes('{ENTER}')));
  await sim.until(() => sim.session('login').state === 'working');
});

test('a session key opens that chat, and the keys follow', async () => {
  await sim.tap(sim.keyOf('Tidy the docs'));
  await sim.until(() => sim.app().open === 'docs');
  assert.equal(sim.sent.at(-1).url, 'claude://code/continue?session=local_docs');
  await sim.until(() => sim.texts('strip3').includes('high')); // that chat's effort, before the next test moves on
});

test('turning the knob sets the effort in the app', async () => {
  await sim.open('login');
  await sim.until(() => sim.texts('strip3').includes('medium'));
  await sim.turn(1);
  await sim.until(() => sim.session('login').effort === 'high');
});

test('an effort still being picked is not set in the chat you go to next, from the pad or in the app', async () => {
  const red = () => /opacity="0.28"/.test(sim.svg('strip3'));
  for (const go of [() => sim.tap(sim.keyOf('Tidy the docs')), () => sim.open('docs')]) {
    await sim.open('login');
    await sim.until(() => sim.texts('strip3').includes('high'));
    await new Promise(r => setTimeout(r, 600));
    const typed = sim.sent.length;
    await sim.turn(-1);
    await go();
    await sim.until(red);
    await new Promise(r => setTimeout(r, 1200));
    assert.deepEqual(sim.sent.slice(typed).filter(c => c.op !== 'open'), []);
    assert.equal(sim.session('login').effort, 'high');
    assert.equal(sim.session('docs').effort, 'high');
  }
  await sim.open('login');
});

test('holding a key is a long press', async () => {
  await sim.tap('key12');
  await sim.until(() => !sim.texts('key12').includes('ALL'));
  await sim.hold('key12');
  await sim.until(() => sim.texts('key12').includes('ALL'));
});

test('what happens in the app shows on the pad', async () => {
  await sim.set('docs', { state: 'error' });
  await sim.until(() => sim.texts('key11').includes('NEEDS YOU'));
  await sim.set('new one', { title: 'A new task', state: 'working', project: 'web' });
  await sim.until(() => sim.keyOf('A new task'));
});

test('the whole pad as one picture', async () => {
  const png = await sim.picture();
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.ok(png.length > 20000);
});

test('pulled out and plugged in again, the pad gets its faces back', async () => {
  await sim.unplug();
  await sim.until(() => sim.log.some(l => /pad disconnected/.test(l)));
  assert.equal(sim.svg('key7'), '');
  await sim.plug();
  await sim.until(() => sim.texts('key7').includes('NEW'), 10000);
});

test('the session of a `claude rc` run is driven over its own line, not typed into the app', async () => {
  await sim.set('remote', { rc: true, title: 'Nightly build', state: 'done' });
  await sim.until(() => sim.keyOf('Nightly build') && sim.session('remote').connected);
  await sim.tap(sim.keyOf('Nightly build'));
  const typed = sim.sent.length;
  await sim.tap('key10');
  await sim.until(() => sim.session('remote').got.includes('push'));
  assert.equal(sim.sent.length, typed);
});

test('a `claude rc` session that is on claude.ai comes up in the app as well', async () => {
  await sim.set('nightly', { rc: true, inApp: true, title: 'Nightly docs', state: 'done' });
  await sim.until(() => sim.session('nightly').connected && sim.keyOf('Nightly docs'));
  await sim.tap(sim.keyOf('Nightly docs'));
  await sim.until(() => sim.app().open === 'nightly');
  assert.equal(sim.sent.at(-1).url, 'claude://code/session_nightly');
});

test('it leaves nothing behind, and never uses the folder of a real deck', async t => {
  const other = await startSim({ config: { language: 'it' } });
  t.after(() => other.stop());
  assert.deepEqual(other.texts('key8'), ['APPROVA']);
  assert.ok(other.home.startsWith(fs.realpathSync(os.tmpdir())) || other.home.startsWith('/tmp/'));
  await other.stop();
  assert.equal(fs.existsSync(other.home), false);
});

test('a deck that is stuck during a press is ended: the press cannot arrive later, and the fault stays', { skip: process.platform === 'win32' }, async () => {
  const stuck = await startSim({ sessions: SESSIONS, patienceMs: 4000 });
  const before = stuck.sent.length;
  try {
    process.kill(stuck.pid, 'SIGSTOP');
    await assert.rejects(stuck.down('key8'), /does not answer any more \(down\)/);
    try { process.kill(stuck.pid, 'SIGCONT'); } catch { /* gone already */ }
    await assert.rejects(stuck.up('key8'), /does not answer any more \(down\)/);
    await stuck.stop();
    assert.match((await faultsOf(stuck))[0], /does not answer any more \(down\)/);
    assert.equal(stuck.sent.length, before);
    assert.throws(() => process.kill(stuck.pid, 0), { code: 'ESRCH' });
  } finally { await stuck.stop(); }
});

test('a permission card of the made-up app: it offers what the real one does, and is pressed the same way', async () => {
  await sim.set('docs', { state: 'input', tool: 'Bash', summary: 'rm old.txt' });
  await sim.open('docs');
  await sim.until(() => sim.texts('key8').includes('APPROVE'));
  await new Promise(r => setTimeout(r, 1200));
  await sim.hold('key8');
  await sim.until(() => sim.keyOf('FROM NOW ON'));
  await new Promise(r => setTimeout(r, 600));
  await sim.tap(sim.keyOf('FROM NOW ON'));
  await sim.until(() => sim.session('docs').allowed === 'always');
  assert.equal(sim.session('docs').state, 'working');
});

test('the window for your own words: what it asks, and an answer typed in it', async () => {
  await sim.set('remote', { title: 'Over the line', project: 'rc', state: 'input', rc: true });
  await sim.until(() => sim.keyOf('Over the line'));
  await sim.tap(sim.keyOf('Over the line'));
  await new Promise(r => setTimeout(r, 1200));
  await sim.hold('key9');
  await sim.until(() => sim.asking());
  assert.equal(sim.asking().button, 'Reject with note');
  await sim.typeIn('Use the Trash');
  await sim.until(() => sim.session('remote').got.includes('deny: Use the Trash'));
  assert.equal(sim.asking(), null);
});
