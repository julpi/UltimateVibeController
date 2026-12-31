// When Approve, Reject and Stop light up. Only an open card, or a turn to stop, in the app they act
// on counts: a chat whose turn is over and that waits for your next message has nothing to approve.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-card-'));
process.env.HOME = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { Store } = require('../src/store');
const { available } = require('../src/actions');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.now();
const record = over => ({
  id: 'local_a', cwd: '/w/p', root: '/w/p', title: 'Task', lastActivityAt: now - 60e3, createdAt: now - 90e3,
  lastFocusedAt: 0, completedTurns: 1, tm: now - 60e3, summary: null, summaryFresh: false, ...over,
});
const hook = over => ({ key: 'local_a', hostSessionId: 'local_a', cwd: '/w/p', at: now - 59e3, state: 'stopped', ...over });
const summary = status_category => ({ summary: { status_category, needs_action: 'Merge it?' }, summaryFresh: true });

// Which of the keys can act, and whether Needs you does, with these sessions.
function lit({ records = [], hooks = [] }) {
  const st = new Store(() => {}, `t${Math.random()}`);
  st.apply({ now, records, hooks });
  const d = { store: () => st, assistantNeeds: () => [] };
  const on = Object.fromEntries(['approve', 'reject', 'stop', 'next'].map(n => [n, available(d, n)]));
  assert.equal(on.approve, on.reject);
  return { approve: on.approve, stop: on.stop, next: on.next };
}

test('a turn that ended waiting for your reply lights Needs you, not Approve and Reject', () => {
  for (const s of ['blocked', 'needs_input']) {
    assert.deepEqual(lit({ records: [record(summary(s))], hooks: [hook()] }), { approve: false, stop: false, next: true }, s);
    assert.deepEqual(lit({ records: [record(summary(s))] }), { approve: false, stop: false, next: true }, `${s}, no hook`);
  }
});

test('an open card in the app lights Approve and Reject: permission or plan', () => {
  for (const detail of ['Allow Bash?', 'ExitPlanMode', 'Allow ExitPlanMode?']) {
    const h = hook({ state: 'input', detail });
    assert.deepEqual(lit({ records: [record(summary('blocked'))], hooks: [h] }), { approve: true, stop: false, next: true }, detail);
    assert.deepEqual(lit({ hooks: [h] }), { approve: true, stop: false, next: true }, `${detail}, no record yet`);
  }
});

test('a card only the session log tells of counts too', () => {
  assert.equal(lit({ records: [record({ rolloutState: 'input', rolloutAt: now - 1000 })] }).approve, true);
});

test('one open card is enough among chats that only wait for a reply', () => {
  const card = hook({ key: 'local_b', hostSessionId: 'local_b', state: 'input', detail: 'Allow Bash?' });
  assert.equal(lit({ records: [record(summary('blocked')), record({ id: 'local_b' })], hooks: [hook(), card] }).approve, true);
});

test('a session outside the app lights neither: the keys type into the app', () => {
  const rc = { key: 'rc_x', linked: true, live: true, hostSessionId: '', cliSessionId: 'x', entrypoint: 'sdk-cli' };
  const cli = { key: 'cli_y', hostSessionId: '', cliSessionId: 'y', entrypoint: 'cli' };
  for (const s of [rc, cli]) {
    assert.deepEqual(lit({ hooks: [hook({ ...s, state: 'input', detail: 'Allow Bash?' })] }), { approve: false, stop: false, next: true }, s.key);
    assert.deepEqual(lit({ hooks: [hook({ ...s, state: 'working' })] }), { approve: false, stop: false, next: false }, s.key);
  }
});

test('a session of the app whose id the hook did not get still counts', () => {
  const h = { key: 'cli_z', hostSessionId: '', cliSessionId: 'z', entrypoint: 'claude-desktop' };
  assert.equal(lit({ hooks: [hook({ ...h, state: 'input', detail: 'Allow Bash?' })] }).approve, true);
  assert.equal(lit({ hooks: [hook({ ...h, state: 'working' })] }).stop, true);
});

test('Stop lights while a session in the app works', () => {
  assert.deepEqual(lit({ records: [record({})], hooks: [hook({ state: 'working' })] }), { approve: false, stop: true, next: false });
});

test('a card the app itself reports is open though a hook said the session works', () => {
  const at = now - 5000;
  const rec = record({ rolloutState: 'input', rolloutAt: at });
  assert.equal(lit({ records: [rec], hooks: [hook({ state: 'working', at: at - 1000 })] }).approve, true);
  assert.equal(lit({ records: [rec], hooks: [hook({ state: 'working', at: at + 4000 })] }).approve, false, 'answered since');
});

test('a question with choices has nothing to approve: it lights only Needs you', () => {
  const asks = [{ tool: 'AskUserQuestion', agent: '', call: '' }];
  for (const detail of ['AskUserQuestion', 'Allow AskUserQuestion?', 'Claude needs your permission to use AskUserQuestion']) {
    for (const more of [{}, { asks }]) {
      const h = hook({ state: 'input', detail, ...more });
      const want = { approve: false, stop: false, next: true };
      assert.deepEqual(lit({ records: [record()], hooks: [h] }), want, detail);
      assert.deepEqual(lit({ hooks: [h] }), want, `${detail}, no record yet`);
    }
  }
});

test('a permission request beside a question lights them, whichever came last', () => {
  const asks = [{ tool: 'AskUserQuestion', agent: '', call: '' }, { tool: 'Bash', agent: 'sub', call: 'x' }];
  for (const detail of ['Allow AskUserQuestion?', 'Allow Bash?']) {
    for (const list of [asks, [...asks].reverse()]) {
      assert.equal(lit({ records: [record()], hooks: [hook({ state: 'input', detail, asks: list })] }).approve, true, detail);
    }
  }
});

test('a permission request that only mentions a question tool still lights them', () => {
  assert.equal(lit({ hooks: [hook({ state: 'input', detail: 'Allow mcp__x__AskUserQuestion?' })] }).approve, true);
});
