// Every running `claude rc` session is on the deck, with or without the deck-link plugin.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-live-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
delete process.env.CLAUDE_CONFIG_DIR;
const { CLAUDE_HOME } = require('../src/platform');
const { Store, STATE_DIR } = require('../src/store');
const claude = require('../src/providers/claude');
const R = require('../src/render');
after(() => fs.rmSync(home, { recursive: true, force: true }));

assert.ok(CLAUDE_HOME.startsWith(home));
const SESSIONS = path.join(CLAUDE_HOME, 'sessions');
const HOUR = 3600 * 1000;
const dead = spawnSync(process.execPath, ['-e', '']).pid;
const reset = () => { for (const d of [SESSIONS, STATE_DIR]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); } };
let n = 1000;
const run = (id, extra = {}) => fs.writeFileSync(path.join(SESSIONS, `${++n}.json`), JSON.stringify({
  pid: process.pid, sessionId: id, cwd: `/w/${id}`, startedAt: Date.now() - 1000, kind: 'interactive', entrypoint: 'sdk-cli',
  bridgeSessionId: 'session_x', name: `[mac] Task ${id}`, status: 'idle', statusUpdatedAt: Date.now() - 500, ...extra,
}));
const hook = (id, extra = {}) => fs.writeFileSync(path.join(STATE_DIR, `rc_${id}.json`), JSON.stringify({
  agent: 'claude', key: `rc_${id}`, linked: true, cliSessionId: id, pid: process.pid, cwd: `/w/${id}`, state: 'stopped', at: Date.now(), ...extra,
}));
const shown = () => { const st = new Store(() => {}, `t${Math.random()}`); st.apply(claude.snapshot()); return st.all; };

test('several sessions without the plugin are all listed, with what each is doing', () => {
  reset();
  run('a', { status: 'busy' }); run('b', { status: 'waiting' }); run('c');
  const all = shown();
  assert.deepEqual(['a', 'b', 'c'].map(id => all.get(`rc_${id}`).state), ['working', 'input', 'idle']);
  assert.equal(all.get('rc_a').title, 'Task a');
  assert.equal(all.get('rc_a').linked, true);
});

test('a session with the plugin is listed once, with the plugin\'s own state', () => {
  reset();
  run('a'); hook('a', { state: 'error' });
  const all = shown();
  assert.equal(all.size, 1);
  assert.equal(all.get('rc_a').state, 'error');
});

test('a running session stays however long it has been quiet', () => {
  reset();
  const old = Date.now() - 30 * HOUR;
  run('a', { startedAt: old, statusUpdatedAt: old });
  run('b', { startedAt: old, status: 'busy', statusUpdatedAt: old });
  run('c', { startedAt: old }); hook('c', { at: old + 1000 });
  assert.deepEqual([...shown().keys()].sort(), ['rc_a', 'rc_b', 'rc_c']);
  assert.equal(shown().get('rc_b').state, 'working');
});

test('a state left by an earlier run of the session does not hide or colour it', () => {
  reset();
  run('a'); hook('a', { state: 'ended', at: Date.now() - HOUR });
  run('b'); hook('b', { state: 'working', at: Date.now() - HOUR });
  assert.deepEqual([...shown().values()].map(s => s.state), ['idle', 'idle']);
});

test('ended sessions leave, and other kinds of session are not taken for rc ones', () => {
  reset();
  run('gone', { pid: dead });
  hook('gone2', { pid: dead, state: 'working' });
  run('desktop', { entrypoint: 'claude-desktop', hostSessionId: 'local_1' });
  run('desktop2', { hostSessionId: 'local_2' });
  run('terminal', { entrypoint: 'cli' });
  run('script', { bridgeSessionId: undefined });
  fs.writeFileSync(path.join(SESSIONS, '9.json'), '{ half');
  assert.equal(shown().size, 0);
});

test('no sessions folder: nothing to list, nothing thrown', () => {
  reset();
  fs.rmSync(SESSIONS, { recursive: true });
  assert.equal(shown().size, 0);
});

test('the RC tag is an outline while the keys cannot reach the session', () => {
  const s = { state: 'idle', title: 'T', project: 'p', since: Date.now(), linked: true };
  assert.match(R.slotFace({ ...s, connected: false }, 0), /height="22" rx="11" fill="none" stroke/);
  assert.match(R.slotFace({ ...s, connected: true }, 0), /height="22" rx="11" fill="#3a3d46"/);
});

test('a session the Claude app can show has a link to it; an odd id gives none', () => {
  reset();
  run('a', { bridgeSessionId: 'session_01Ab' }); hook('a');
  run('b', { bridgeSessionId: 'session_1/../x' });
  const all = shown();
  assert.equal(claude.jumpUrl(all.get('rc_a')), 'claude://code/session_01Ab');
  assert.equal(claude.jumpUrl(all.get('rc_b')), null);
});
