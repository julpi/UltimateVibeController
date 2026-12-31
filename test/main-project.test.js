// A Claude project on the pad, through the real main.js: what the keys draw and what reaches the app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RUN = `
const { sent, texts, press, wait, keys, front } = require(process.argv[1]);
(async () => {
  await wait(700);
  const out = {};
  const see = name => { out[name] = [1, 2, 3, 4, 5, 6, 7, 11, 12, 15].map(n => texts(n - 1)); };
  see('all');
  await press(1); see('inside');
  await press(7); out.chat = sent.splice(0);
  await press(2); out.jump = sent.splice(0);
  await press(12); see('peek');
  await press(1); see('back');
  await press(12, 900); await press(1); see('again');
  front('Codex', '/Applications/Codex.app'); await wait(300);
  front('Claude', '/Applications/Claude.app'); await wait(500); see('returned');
  console.log(JSON.stringify(out));
  process.exit(0);
})();
`;

test('the real deck: project key, inside, Chat, jump, peek, Back, app switch', { skip: process.platform !== 'darwin' && 'the fake home needs macOS paths' }, () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deck-main-')));
  try {
    const support = path.join(home, 'Library', 'Application Support');
    const records = path.join(support, 'Claude', 'claude-code-sessions', 'a', 'o');
    const transcripts = path.join(home, '.claude', 'projects', '-w-app');
    for (const d of [records, transcripts, path.join(support, 'ClaudeDeck')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(support, 'ClaudeDeck', 'config.json'), JSON.stringify({ menubar: false }));
    const put = (id, ago, thread, category) => {
      const at = Date.now() - ago * 60e3;
      fs.writeFileSync(path.join(records, `local_${id}.json`), JSON.stringify({
        sessionId: `local_${id}`, cliSessionId: id, title: id, cwd: '/w/app', createdAt: at, lastActivityAt: at, completedTurns: 1,
        postTurnSummary: { status_category: category }, remoteControlSpawn: thread ? { projectThreadChild: true } : undefined,
      }));
      const f = path.join(transcripts, `${id}.jsonl`);
      fs.writeFileSync(f, `${JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['Project: "Garden" (id: `chan_G`)'] } })}\n`);
      fs.utimesSync(f, at / 1000, at / 1000);
    };
    put('ga', 1, true, 'needs_input');
    put('gb', 2, true, 'completed');
    put('loose', 3, false, 'completed');
    const out = JSON.parse(execFileSync(process.execPath, ['-e', RUN, path.join(__dirname, '..', 'tools', 'fake-pad.js')], {
      env: { ...process.env, HOME: home, DECK_TEST_HOME: home }, encoding: 'utf8', timeout: 30000,
    }));

    assert.equal(out.all[0], '1|Garden|2 sessions|needs you');
    assert.match(out.all[1], /loose/);
    assert.match(out.all[8], /ALL/);
    assert.equal(out.inside[0], 'BACK');
    assert.match(out.inside[1], /ga/);
    assert.match(out.inside[2], /gb/);
    assert.equal(out.inside[3], '');
    assert.equal(out.inside[6], 'CHAT');
    assert.match(out.inside[8], /Garden\|INSIDE/);
    assert.deepEqual(out.chat.map(c => c.url), ['claude://claude.ai/code/project/chan_G']);
    assert.deepEqual(out.jump.map(c => c.url), ['claude://code/continue?session=local_ga']);
    assert.equal(out.peek[0], 'BACK');
    assert.match(out.peek[1], /ga/);
    assert.equal(out.peek[6], 'NEW');
    assert.match(out.peek[8], /app/);
    assert.equal(out.back[0], '1|Garden|2 sessions|needs you');
    assert.equal(out.again[0], 'BACK');
    assert.equal(out.returned[0], '1|Garden|2 sessions|needs you');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
