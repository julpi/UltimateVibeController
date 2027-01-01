// A session key and then Approve at once, in an app that does not say which chat is on screen (Codex):
// until the link has opened, Enter would go to a request you have not seen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startSim } = require('../tools/sim');

let sqlite = null;
try { sqlite = require('node:sqlite'); } catch {}
test('no approval goes out while a session is still being opened', { skip: !sqlite }, async () => {
  const sim = await startSim({ front: 'codex', openMs: 6000 });
  try {
    const dir = path.join(sim.home, 'Library', 'Application Support', 'ClaudeDeck', 'state');
    fs.mkdirSync(dir, { recursive: true });
    const id = '019b0000-0000-7000-8000-000000000001';
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({
      agent: 'codex', key: id, cliSessionId: id, cwd: '/work/web', state: 'input', detail: 'Allow Bash?', firstPrompt: 'Fix the login', at: Date.now(),
    }));
    fs.mkdirSync(path.join(sim.home, '.codex'), { recursive: true });
    const db = new sqlite.DatabaseSync(path.join(sim.home, '.codex', 'state_5.sqlite'));
    db.exec(`CREATE TABLE threads (id TEXT, name TEXT, title TEXT, cwd TEXT, model TEXT, reasoning_effort TEXT, archived INT,
      created_at_ms INT, updated_at_ms INT, rollout_path TEXT, first_user_message TEXT, thread_source TEXT, originator TEXT);
      CREATE TABLE thread_read_receipts (thread_id TEXT, first_unread_turn TEXT, last_published_turn TEXT);`);
    db.prepare('INSERT INTO threads VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?)')
      .run(id, 'Fix the login', 'Fix the login', '/work/web', null, null, Date.now(), Date.now(), '', '', 'user', 'Codex Desktop');
    db.close();
    await sim.until(() => sim.keyOf('Fix the login'));
    await sim.tap(sim.keyOf('Fix the login'));
    await sim.tap('key8');
    await new Promise(r => setTimeout(r, 5500)); // however long it takes
    await sim.tap('key8');
    await new Promise(r => setTimeout(r, 1000));
    assert.deepEqual(sim.sent.map(c => c.op), ['open']);
    await sim.tap('key8');
    await sim.until(() => sim.sent.length === 2);
    assert.match(sim.sent[1].keys, /ENTER/);
  } finally { await sim.stop(); }
});
