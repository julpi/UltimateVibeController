// Codex provider: effort goes through Codex's own commands, never as typed text, and local threads
// are listed with their state even after Codex has compressed their rollout file.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-codex-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const codex = require('../src/providers/codex');
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('a knob turn presses the effort shortcut once per level and types nothing', () => {
  const [cmd] = codex.actions.stepEffort(3);
  assert.equal(cmd.op, 'seq');
  assert.equal(cmd.steps.filter(s => s.keys).length, 3);
  assert.ok(cmd.steps.every(s => !('type' in s) && !s.enter && !/ENTER/.test(s.keys || '')));
  assert.match(cmd.steps[0].keys, /\{UP\}$/);
  assert.match(codex.actions.stepEffort(-1)[0].steps[0].keys, /\{DOWN\}$/);
  assert.equal(codex.actions.stepEffort(0), null);
  assert.equal(codex.actions.applyEffort, undefined);
});

let sqlite = null;
try { sqlite = require('node:sqlite'); } catch {}
test('lists own, handed-over and cloud-opened threads, not subagents; reads .zst rollouts', { skip: !sqlite || !zlib.zstdCompressSync }, () => {
  const dir = path.join(home, '.codex');
  fs.mkdirSync(dir, { recursive: true });
  const db = new sqlite.DatabaseSync(path.join(dir, 'state_5.sqlite'));
  db.exec(`CREATE TABLE threads (id TEXT, name TEXT, title TEXT, cwd TEXT, model TEXT, reasoning_effort TEXT, archived INT,
    created_at_ms INT, updated_at_ms INT, rollout_path TEXT, first_user_message TEXT, thread_source TEXT, originator TEXT);
    CREATE TABLE thread_read_receipts (thread_id TEXT, first_unread_turn TEXT, last_published_turn TEXT);`);
  const now = Date.now();
  const line = (type, payload) => JSON.stringify({ timestamp: new Date(now - 5000).toISOString(), type, payload });
  const done = [line('turn_context', { model: 'gpt-x', effort: 'high' }), line('event_msg', { type: 'task_started' }), line('event_msg', { type: 'task_complete' })].join('\n');
  const live = [line('turn_context', { model: 'gpt-x', effort: 'low' }), line('event_msg', { type: 'task_started' })].join('\n');
  const add = (id, source, body, packed) => {
    const p = path.join(dir, `${id}.jsonl`);
    if (packed) fs.writeFileSync(`${p}.zst`, zlib.zstdCompressSync(Buffer.from(body))); else fs.writeFileSync(p, body);
    db.prepare('INSERT INTO threads VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?)').run(id, id, id, '/w/p', null, null, now, now, p, '', source, 'Codex Desktop');
  };
  add('packed', 'user', done, true);
  add('running', 'chatgpt_handoff', live, false);
  add('cloud', 'cloud_threads.create', done, false);
  add('review', 'guardian_review', done, false);
  add('sub', 'subagent', done, false);
  db.close();
  const by = Object.fromEntries(codex.snapshot().records.map(r => [r.id, r]));
  assert.deepEqual(Object.keys(by).sort(), ['cloud', 'packed', 'running']);
  assert.equal(by.packed.rolloutState, 'done');
  assert.equal(by.packed.effort, 'high');
  assert.ok(by.packed.tm <= now - 5000 + 1, 'a freshly compressed file must not look like a live turn');
  assert.equal(by.running.rolloutState, 'working');
});
