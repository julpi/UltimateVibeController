// The line to `claude rc` sessions: a permission request is answered once, by the session it came
// from and only after it was on the keys for a moment; a request answered elsewhere leaves.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createLink, SETTLE_MS } = require('../src/link');
const { Store } = require('../src/store');
const { createAim } = require('../src/aim');
const { ACTIONS, available } = require('../src/actions');

const HOOK = path.join(__dirname, '../plugin/hooks/link.mjs');
const dirs = [];
const links = [];
after(() => { links.forEach(l => l.stop()); dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })); });

const until = async f => {
  for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 20)); }
  throw new Error('timed out');
};
async function deck() {
  // A short path: a Unix socket's is limited to about 100 characters.
  const dir = fs.mkdtempSync('/tmp/deck-link-');
  dirs.push(dir);
  const clock = { t: Date.now() };
  const link = createLink({ dir, log: () => {}, now: () => clock.t });
  links.push(link);
  await link.start();
  return { dir, link, clock, state: id => JSON.parse(fs.readFileSync(path.join(dir, 'state', `rc_${id}.json`), 'utf8')) };
}
function hook(dir, mode, input, env = { DECK_LINK: '1' }) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE')));
  const p = spawn(process.execPath, [HOOK, mode], { env: { ...base, DECK_LINK_DIR: dir, ...env } });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stdin.end(JSON.stringify(input));
  return new Promise(r => p.on('close', () => r(out)));
}
const request = (session, extra = {}) => ({
  hook_event_name: 'PermissionRequest', session_id: session, cwd: '/w', tool_name: 'Bash', tool_input: { command: 'ls  -la' }, ...extra,
});
function session(link, id) {
  const sock = net.connect(link.file);
  const got = [];
  sock.setEncoding('utf8');
  sock.on('data', d => d.split('\n').filter(Boolean).forEach(l => got.push(JSON.parse(l))));
  const say = m => sock.write(JSON.stringify(m) + '\n');
  say({ type: 'session', session: id });
  return { sock, got, say };
}

test('only you can use the socket, and nothing else the deck does meanwhile gets its strict permissions', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync('/tmp/deck-link-');
  dirs.push(dir);
  const usual = process.umask();
  const link = createLink({ dir, log: () => {} });
  links.push(link);
  const started = link.start();
  // The deck starts programs now, such as the build of the menu bar helper: they inherit this.
  const meanwhile = process.umask(usual);
  await started;
  assert.equal(meanwhile, usual);
  assert.equal(fs.statSync(path.join(dir, 'link.sock')).mode & 0o777, 0o600);
});

test('the socket is only the owner\'s', async () => {
  const { link } = await deck();
  assert.equal(fs.statSync(link.file).mode & 0o777, 0o600);
});

test('approve and reject reach the request of the session they name, not another one', async () => {
  const { dir, link, clock, state } = await deck();
  const a = hook(dir, 'permission', request('a'));
  const b = hook(dir, 'permission', request('b'));
  await until(() => link.asksOf('a').length && link.asksOf('b').length);
  assert.equal(link.asksOf('a')[0].summary, 'ls -la');
  assert.equal(state('a').state, 'input');
  clock.t += SETTLE_MS;
  assert.equal(link.answer('b', 'deny'), null);
  assert.equal(JSON.parse(await b).hookSpecificOutput.decision.behavior, 'deny');
  assert.equal(link.asksOf('a').length, 1);
  assert.equal(link.answer('a', 'allow'), null);
  assert.deepEqual(JSON.parse(await a).hookSpecificOutput.decision, { behavior: 'allow' });
  assert.equal(state('a').state, 'working');
  assert.match(link.answer('a', 'allow'), /nothing/);
});

test('a press right after the keys changed is not sent', async () => {
  const { dir, link, clock } = await deck();
  const done = hook(dir, 'permission', request('a'));
  await until(() => link.asksOf('a').length);
  assert.match(link.answer('a', 'allow'), /only just/);
  clock.t += SETTLE_MS;
  assert.match(link.answer('a', 'allow', clock.t), /only just/); // the keys just turned to it
  assert.equal(link.answer('a', 'deny', clock.t - SETTLE_MS), null);
  await done;
});

test('the second request of a session needs its own moment on the keys', async () => {
  const { dir, link, clock } = await deck();
  const one = hook(dir, 'permission', request('a'));
  await until(() => link.asksOf('a').length === 1);
  const two = hook(dir, 'permission', request('a', { tool_name: 'Write' }));
  await until(() => link.asksOf('a').length === 2);
  clock.t += SETTLE_MS;
  assert.equal(link.answer('a', 'allow'), null);
  assert.match(link.answer('a', 'allow'), /only just/);
  clock.t += SETTLE_MS;
  assert.equal(link.answer('a', 'deny'), null);
  await Promise.all([one, two]);
});

test('answered on the phone: the request leaves the keys and the hook decides nothing', async () => {
  const { dir, link, state } = await deck();
  const s = session(link, 'a');
  await until(() => link.connected('a'));
  const done = hook(dir, 'permission', request('a'));
  await until(() => link.asksOf('a').length);
  s.say({ type: 'state', session: 'a', n: 1, status: 'waiting' });
  s.say({ type: 'state', session: 'a', n: 2, status: 'busy' });
  assert.equal(await done, '');
  await until(() => !link.asksOf('a').length);
  assert.equal(state('a').state, 'working');
});

test('no deck, a question, or a session that is not Remote Control\'s: the hook says nothing', async () => {
  const dir = fs.mkdtempSync('/tmp/deck-link-');
  dirs.push(dir);
  assert.equal(await hook(dir, 'permission', request('a')), '');
  const { dir: up, link } = await deck();
  assert.equal(await hook(up, 'permission', request('a', { tool_name: 'AskUserQuestion' })), '');
  assert.equal(await hook(up, 'permission', request('b'), { CLAUDE_CODE_ENTRYPOINT: 'cli' }), '');
  assert.equal(await hook(up, 'permission', request('c'), { CLAUDE_CODE_ENVIRONMENT_KIND: 'bridge', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), '');
  assert.equal(link.asksOf('a').length + link.asksOf('b').length + link.asksOf('c').length, 0);
  assert.deepEqual(fs.readdirSync(path.join(up, 'state')), ['rc_a.json']);
});

// Claude Code took a hook's allow for a tool served through claude.ai and the call was refused all
// the same ("MCP tool call requires approval"), so the keys must not offer it. The mcp_server values
// are those a real `claude rc` session gives its hooks.
test('a connector\'s request is left to the phone; other tools still ask the deck', async () => {
  const { dir, link, state } = await deck();
  const mcp = (name, source) => ({ tool_name: 'mcp__x__do', tool_input: { title: 't' }, mcp_server: { name, source } });
  for (const [id, server] of [['a', ['claude-code-remote', 'dynamic']], ['b', ['claude.ai Claude Academy', 'claudeai']]]) {
    const s = session(link, id);
    await until(() => link.connected(id));
    const run = hook(dir, 'permission', request(id, mcp(...server)));
    await until(() => link.elsewhere(id) || link.asksOf(id).length);
    assert.equal(link.asksOf(id).length, 0, `${server[0]} is not on the keys`);
    assert.match(link.answer(id, 'allow'), /nothing/);
    assert.equal(state(id).state, 'input', 'the session still shows that it waits');
    s.say({ type: 'state', session: id, n: 1, status: 'waiting' });
    s.say({ type: 'state', session: id, n: 2, status: 'busy' });
    assert.equal(await run, '', 'answered on the phone: the hook decides nothing');
    await until(() => !link.elsewhere(id));
    assert.equal(state(id).state, 'working');
  }
  const local = hook(dir, 'permission', request('c', mcp('files', 'user')));
  await until(() => link.asksOf('c').length);
  link.asksOf('c')[0].at -= SETTLE_MS;
  assert.equal(link.answer('c', 'allow'), null);
  assert.equal(JSON.parse(await local).hookSpecificOutput.decision.behavior, 'allow');
});

// Both kinds can wait in one session at once. Whichever came last, the phone's is still open after the
// other one was answered on the deck, and after that tool ran.
for (const phoneFirst of [false, true]) {
  test(`a request on the phone still shows after one on the deck is answered (phone ${phoneFirst ? 'first' : 'last'})`, async () => {
    const { dir, link, clock, state } = await deck();
    let phone = null;
    const connector = async () => {
      phone = hook(dir, 'permission', request('a', { tool_name: 'mcp__x__do', mcp_server: { name: 'x', source: 'claudeai' } }));
      await until(() => link.elsewhere('a'));
    };
    if (phoneFirst) await connector();
    const shell = hook(dir, 'permission', request('a'));
    await until(() => link.asksOf('a').length);
    if (!phoneFirst) await connector();
    clock.t += SETTLE_MS;
    assert.equal(link.answer('a', 'allow'), null);
    assert.equal(JSON.parse(await shell).hookSpecificOutput.decision.behavior, 'allow');
    assert.equal(state('a').state, 'input', 'still waiting, on the phone');
    await hook(dir, 'event', { hook_event_name: 'PostToolUse', session_id: 'a', tool_name: 'Bash' });
    const shown = () => link.withWaiting({ now: clock.t, hooks: [state('a'), { ...state('a'), cliSessionId: 'b' }] }).hooks.map(h => h.state);
    assert.deepEqual(shown(), ['input', 'working'], 'and after the command ran');
    link.stop(); // the deck goes: the hook ends and leaves it to the phone
    assert.equal(await phone, '');
    await until(() => !link.elsewhere('a'));
    assert.deepEqual(shown(), ['working', 'working']);
  });
}

test('a hidden session that waits on the phone comes back with new activity, as waiting', async () => {
  const { dir, link, clock, state } = await deck();
  const phone = hook(dir, 'permission', request('a', { tool_name: 'mcp__x__do', mcp_server: { name: 'x', source: 'claudeai' } }));
  await until(() => link.elsewhere('a'));
  const store = new Store(() => {}, `t${process.pid}`);
  store.save = () => {};
  const show = hooks => { store.apply(link.withWaiting({ now: clock.t, records: [], hooks })); return store.all.get('rc_a'); };
  const first = { ...state('a'), pid: process.pid, live: true };
  assert.equal(show([first]).state, 'input');
  clock.t = first.at + 1000;
  store.hide('rc_a');
  assert.equal(show([first]), undefined);
  clock.t = first.at + 5000;
  const back = show([{ ...first, state: 'working', event: 'PostToolUse', at: clock.t }]);
  assert.ok(back, 'it is listed again');
  assert.equal(back.state, 'input');
  link.stop();
  await phone;
});

test('a command goes to one session and reports back; the model it says it uses is shown', async () => {
  const { link } = await deck();
  const a = session(link, 'a');
  const b = session(link, 'b');
  await until(() => link.ids().length === 2);
  const result = new Promise(r => link.send('b', { op: 'command', name: 'model', args: 'opus' }, (ok, m) => r([ok, m])));
  const cmd = await until(() => b.got.find(m => m.op === 'command'));
  b.say({ type: 'ack', session: 'b', id: cmd.id, ok: true, model: 'big', text: 'set' });
  assert.deepEqual(await result, [true, 'set']);
  assert.equal(a.got.some(m => m.op === 'command'), false);
  assert.equal(link.current({ cliSessionId: 'b', model: 'old', effort: '' }).model, 'big');
  link.setEffort('b', 'low', 'high');
  assert.equal(link.current({ cliSessionId: 'b', effort: 'high' }).effort, 'low');
  assert.equal(link.current({ cliSessionId: 'b', effort: 'max' }).effort, 'max'); // changed elsewhere since
  a.sock.destroy();
  await until(() => !link.connected('a'));
  link.send('a', { op: 'stop' }, ok => assert.equal(ok, false));
});

test('aim: a tap chooses; alone only with one session and no desktop app', () => {
  let ids = ['a', 'b'];
  let alone = true;
  const aim = createAim({ ids: () => ids, visible: () => true, alone: () => alone });
  assert.equal(aim.current(), null); // two: never guess
  aim.set('b');
  assert.equal(aim.current(), 'b');
  ids = ['a'];
  assert.equal(aim.current(), 'a'); // b ended, a is the only one
  alone = false;
  assert.equal(aim.current(), null);
});

test('with a session aimed at, the keys send nothing to the app in front', () => {
  const calls = [];
  const s = { key: 'rc_a', cliSessionId: 'a', state: 'input' };
  const no = name => () => { throw new Error(name); };
  const d = {
    aimed: () => s, ask: () => ({ tool: 'Bash' }), store: () => ({ online: true, all: new Map() }), send: no('send'), provider: no('provider'),
    answer: (x, behavior) => calls.push(behavior), tell: (x, cmd) => calls.push(cmd.op), alert: () => calls.push('alert'),
  };
  for (const a of ['approve', 'reject', 'stop', 'ship', 'plan', 'code-review', 'composer.clear']) ACTIONS[a].run(d, { index: 0 });
  assert.deepEqual(calls, ['allow', 'deny', 'stop', 'prompt', 'prompt', 'command', 'alert']);
  assert.equal(available(d, 'approve'), true);
  assert.equal(available({ ...d, ask: () => null }, 'approve'), false);
});
