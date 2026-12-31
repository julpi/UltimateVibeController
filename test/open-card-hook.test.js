// The status hook: a card stays open until it is answered, whatever else the session does meanwhile.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-hook-'));
after(() => fs.rmSync(home, { recursive: true, force: true }));
const HOOK = path.join(__dirname, '..', 'hooks', 'claude-deck-hook.mjs');
const env = { ...process.env, HOME: home, LOCALAPPDATA: path.join(home, 'Local'), CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
const dir = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : env.LOCALAPPDATA;
let n = 0;
function session() {
  const id = `local_s${n++}`;
  const file = path.join(dir, 'ClaudeDeck', 'state', `${id}.json`);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    fire(hook_event_name, more = {}) {
      spawnSync(process.execPath, [HOOK], { env: { ...env, CLAUDE_CODE_HOST_SESSION_ID: id }, input: JSON.stringify({ hook_event_name, session_id: 'x', cwd: '/w', ...more }) });
      const s = read();
      return [s.state, s.detail];
    },
    // As if everything so far had happened that long ago.
    age(ms) {
      const s = read();
      fs.writeFileSync(file, JSON.stringify({ ...s, at: s.at - ms, asks: (s.asks || []).map(a => ({ ...a, at: a.at - ms })) }));
    },
  };
}
const A = { tool_name: 'Bash', tool_input: { command: 'rm a' } };
const B = { tool_name: 'Bash', tool_input: { command: 'ls' } };

test('another call that ends does not close the card', () => {
  const s = session();
  assert.deepEqual(s.fire('PermissionRequest', A), ['input', 'Allow Bash?']);
  assert.deepEqual(s.fire('PostToolUse', B), ['input', 'Allow Bash?']);
  assert.deepEqual(s.fire('PostToolUse', { ...B, agent_id: 'sub' }), ['input', 'Allow Bash?']);
  assert.deepEqual(s.fire('PostToolUse', A), ['working', '']);
});

test('of two cards, the one left keeps the session waiting', () => {
  const s = session();
  s.fire('PermissionRequest', A);
  s.fire('PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: 'f' } });
  assert.deepEqual(s.fire('PostToolUse', A), ['input', 'Allow Edit?']);
  assert.deepEqual(s.fire('PostToolUseFailure', { tool_name: 'Edit', tool_input: { file_path: 'f' } }), ['working', '']);
});

test('a question or a plan closes though its answer changed the call', () => {
  const s = session();
  const q = { tool_name: 'AskUserQuestion', tool_input: { questions: [1] } };
  assert.deepEqual(s.fire('PreToolUse', q), ['input', 'AskUserQuestion']);
  s.fire('PermissionRequest', q);
  assert.deepEqual(s.fire('PostToolUse', B), ['input', 'Allow AskUserQuestion?']);
  assert.deepEqual(s.fire('PostToolUse', { ...q, tool_input: { questions: [1], answers: {} } }), ['working', '']);
});

test('a card you rejected with words is over once that agent goes on to its next call', () => {
  const s = session();
  s.fire('PermissionRequest', A);
  assert.deepEqual(s.fire('PreToolUse', B), ['input', 'Allow Bash?'], 'a call of the same batch');
  s.age(5000);
  assert.deepEqual(s.fire('PreToolUse', { ...B, agent_id: 'sub' }), ['input', 'Allow Bash?'], 'another agent');
  assert.deepEqual(s.fire('PreToolUse', B), ['working', '']);
});

test('a message, the end of the turn and an error close every card', () => {
  for (const [ev, state] of [['UserPromptSubmit', 'working'], ['Stop', 'stopped'], ['StopFailure', 'error'], ['SessionEnd', 'ended']]) {
    const s = session();
    s.fire('PermissionRequest', A);
    assert.equal(s.fire(ev)[0], state, ev);
    assert.equal(s.fire('PostToolUse', B)[0], 'working', `${ev}, then a call ends`);
  }
});

test('a call that starts with no card open changes nothing', () => {
  const s = session();
  s.fire('UserPromptSubmit', { prompt: 'hi' });
  assert.deepEqual(s.fire('PreToolUse', B), ['working', '']);
});

test('cards that open at the same moment are all kept', async () => {
  const id = 'local_many';
  await Promise.all(Array.from({ length: 10 }, (_, i) => new Promise(done => {
    const p = spawn(process.execPath, [HOOK], { env: { ...env, CLAUDE_CODE_HOST_SESSION_ID: id }, stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('exit', done);
    p.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'x', cwd: '/w', tool_name: 'Bash', tool_input: { command: `${i}` } }));
  })));
  const state = path.join(dir, 'ClaudeDeck', 'state');
  assert.equal(JSON.parse(fs.readFileSync(path.join(state, `${id}.json`), 'utf8')).asks.length, 10);
  assert.deepEqual(fs.readdirSync(state).filter(f => f.startsWith(id)), [`${id}.json`], 'nothing left behind');
});

test('a lock left by a hook that was killed does not stop the next one', () => {
  const s = session();
  s.fire('UserPromptSubmit', { prompt: 'hi' });
  const lock = path.join(dir, 'ClaudeDeck', 'state', `local_s${n - 1}.json.lock`);
  fs.mkdirSync(lock);
  const old = new Date(Date.now() - 60e3);
  fs.utimesSync(lock, old, old);
  assert.equal(s.fire('Stop')[0], 'stopped');
});
