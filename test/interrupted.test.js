// Dismissing a card, or interrupting a turn, runs none of the hooks the deck installs: only a line at
// the end of the transcript tells. Without it the card would count as open until the next message in that chat.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-interrupt-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
delete process.env.CLAUDE_CONFIG_DIR;
const { ROAMING, DECK_DIR, CLAUDE_HOME } = require('../src/platform');
const { Store } = require('../src/store');
const { available } = require('../src/actions');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.now();
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const line = (type, at, content, more = {}) => JSON.stringify({ type, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...more });
const text = t => [{ type: 'text', text: t }];
const CARD = now - 60e3;
const ask = line('assistant', CARD - 500, [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }]);
const denied = [
  line('user', CARD + 9000, [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: "The user doesn't want to proceed with this tool use." }]),
  line('user', CARD + 9010, text('[Request interrupted by user for tool use]')),
];
const after_ = [JSON.stringify({ type: 'last-prompt' }), JSON.stringify({ type: 'cost-state' })];

let n = 0;
async function session({ lines, state = 'input', at = CARD, cwd = '/w/p', originCwd, written = now - 40e3, hooked = true }) {
  const id = `local_s${++n}`;
  const dir = path.join(ROAMING, 'Claude', 'claude-code-sessions');
  fs.rmSync(dir, { recursive: true, force: true });
  put(path.join(dir, 'acc', 'org', `${id}.json`), JSON.stringify({ sessionId: id, cliSessionId: `c${n}`, cwd, originCwd, title: 'Task', createdAt: CARD - 1e5, lastActivityAt: CARD, completedTurns: 1 }));
  fs.rmSync(path.join(DECK_DIR, 'state'), { recursive: true, force: true });
  if (hooked) put(path.join(DECK_DIR, 'state', `${id}.json`), JSON.stringify({ agent: 'claude', key: id, hostSessionId: id, cliSessionId: `c${n}`, cwd, state, at }));
  const file = path.join(CLAUDE_HOME, 'projects', String(originCwd || cwd).replace(/[^A-Za-z0-9]/g, '-'), `c${n}.jsonl`);
  put(file, lines.join('\n') + '\n');
  fs.utimesSync(file, written / 1000, written / 1000);
  const st = new Store(() => {}, `t${n}`);
  await st.refresh();
  const d = { store: () => st, assistantNeeds: () => [] };
  return { state: st.all.get(id).state, approve: available(d, 'approve'), stop: available(d, 'stop'), next: available(d, 'next') };
}

test('a dismissed card is closed', async () => {
  assert.deepEqual(await session({ lines: [ask, ...denied, ...after_] }), { state: 'done', approve: false, stop: false, next: false });
});

test('an open card stays open, whatever else is written meanwhile', async () => {
  const open = { state: 'input', approve: true, stop: false, next: true };
  assert.deepEqual(await session({ lines: [ask, ...after_] }), open);
  const other = line('user', CARD + 3000, [{ type: 'tool_result', tool_use_id: 't0', content: 'ok' }]);
  assert.deepEqual(await session({ lines: [ask, other] }), open);
});

test('a card opened after an earlier interruption is open', async () => {
  const old = line('user', CARD - 9000, text('[Request interrupted by user]'));
  assert.equal((await session({ lines: [old, line('user', CARD - 5000, 'go on'), ask] })).approve, true);
  // The new message's hook has run, its line is not written yet.
  assert.equal((await session({ lines: [old], state: 'working' })).stop, true);
});

test('a hook that finished just after the interruption does not reopen the card', async () => {
  assert.equal((await session({ lines: [ask, ...denied], at: CARD + 9500 })).approve, false);
});

test('an interrupted turn no longer lights Stop', async () => {
  assert.equal((await session({ lines: [line('user', CARD + 9000, text('[Request interrupted by user]'))], state: 'working' })).stop, false);
});

test('lines Claude adds after the interruption do not make it a running turn', async () => {
  for (const hooked of [true, false]) {
    const s = await session({ lines: [ask, ...denied, ...after_], written: now, hooked });
    assert.deepEqual([s.state, s.stop], ['done', false], hooked ? 'hook' : 'no hook');
  }
});

test('a transcript that moves again is found again', () => {
  const { snapshot } = require('../src/providers/claude');
  const cfg = { windowHours: 12, projectDays: 7 };
  const dir = d => path.join(CLAUDE_HOME, 'projects', d);
  put(path.join(ROAMING, 'Claude', 'claude-code-sessions', 'acc', 'org', 'local_m.json'), JSON.stringify({ sessionId: 'local_m', cliSessionId: 'cm', cwd: '/nowhere', lastActivityAt: CARD }));
  put(path.join(dir('one'), 'cm.jsonl'), denied.join('\n') + '\n');
  const at = () => snapshot(cfg).records.find(x => x.id === 'local_m').interruptedAt;
  assert.ok(at());
  fs.mkdirSync(dir('two'));
  fs.renameSync(path.join(dir('one'), 'cm.jsonl'), path.join(dir('two'), 'cm.jsonl'));
  assert.ok(at());
});

test('words quoted in a chat are not an interruption', async () => {
  assert.equal((await session({ lines: [ask, line('user', CARD + 10, text('what is "[Request interrupted by user]"?'))] })).approve, true);
  assert.equal((await session({ lines: [ask, line('user', CARD + 10, text('[Request interrupted by user]'), { isSidechain: true })] })).approve, true);
});

test('a session that moved to another folder: its transcript stays where it began', async () => {
  assert.equal((await session({ lines: [ask, ...denied], cwd: '/w/p/tree', originCwd: '/w/p' })).approve, false);
});
