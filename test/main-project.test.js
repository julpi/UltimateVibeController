// A Claude project on the pad, through the real main.js: what the keys draw and what reaches the app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PAD = path.join(__dirname, '..', 'tools', 'fake-pad.js');
const skip = process.platform !== 'darwin' && 'the fake home needs macOS paths';

// Runs `script` against a deck with these sessions: [id, minutes ago, in the project?, category].
function run(sessions, layout, script, ready = 'Garden') {
  // A short path: the deck's Unix socket is in it, limited to about 100 characters.
  const home = fs.realpathSync(fs.mkdtempSync('/tmp/deck-main-'));
  try {
    const support = path.join(home, 'Library', 'Application Support');
    const records = path.join(support, 'Claude', 'claude-code-sessions', 'a', 'o');
    const transcripts = path.join(home, '.claude', 'projects', '-w-app');
    for (const d of [records, transcripts, path.join(support, 'ClaudeDeck')]) fs.mkdirSync(d, { recursive: true });
    const config = path.join(support, 'ClaudeDeck', 'config.json');
    fs.writeFileSync(config, JSON.stringify({ menubar: false, layout }));
    for (const [id, ago, thread, category] of sessions) {
      const at = Date.now() - ago * 60e3;
      fs.writeFileSync(path.join(records, `local_${id}.json`), JSON.stringify({
        sessionId: `local_${id}`, cliSessionId: id, title: id, cwd: '/w/app', createdAt: at, lastActivityAt: at, completedTurns: 1,
        postTurnSummary: { status_category: category }, remoteControlSpawn: thread ? { projectThreadChild: true } : undefined,
      }));
      const f = path.join(transcripts, `${id}.jsonl`);
      fs.writeFileSync(f, `${JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['Project: "Garden" (id: `chan_G`)'] } })}\n`);
      fs.utimesSync(f, at / 1000, at / 1000);
    }
    const code = `
      const { sent, texts, press, wait, keys, strips, front, until } = require(process.argv[1]);
      const fs = require('node:fs');
      const CONFIG = ${JSON.stringify(config)};
      const out = {};
      const see = name => { out[name] = Object.fromEntries(keys.map((_, i) => [i + 1, texts(i)])); };
      (async () => { await until(() => /${ready}/.test(keys[0])); ${script}
        process.stdout.write(JSON.stringify(out), () => process.exit(0)); })().catch(e => { console.error(e); process.exit(1); });`;
    return JSON.parse(execFileSync(process.execPath, ['-e', code, PAD], {
      env: { ...process.env, HOME: home, DECK_TEST_HOME: home }, encoding: 'utf8', timeout: 30000,
    }));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
const FEW = [['ga', 1, true, 'needs_input'], ['gb', 2, true, 'completed'], ['loose', 3, false, 'completed']];
const MANY = [['ga', 1, true, 'needs_input'], ...[2, 3, 4, 5, 6, 7].map(n => [`g${n}`, n, true, 'completed']), ['loose', 8, false, 'failed']];
const GROUP = '1|Garden|2 sessions|needs you';

test('the real deck: project key, inside, Chat, jump, peek, Back', { skip }, () => {
  const out = run(FEW, undefined, `
    see('all');
    await press(1); see('inside');
    await press(7); out.chat = sent.splice(0);
    await press(2); out.jump = sent.splice(0);
    await press(12); see('peek');
    await press(1); see('back');`);
  assert.equal(out.all[1], GROUP);
  assert.match(out.all[2], /loose/);
  assert.match(out.all[12], /ALL/);
  assert.equal(out.inside[1], 'BACK');
  assert.match(out.inside[2], /ga/);
  assert.match(out.inside[3], /gb/);
  assert.equal(out.inside[4], '');
  assert.equal(out.inside[7], 'CHAT');
  assert.match(out.inside[12], /Garden\|INSIDE/);
  assert.deepEqual(out.chat.map(c => c.url), ['claude://claude.ai/code/project/chan_G']);
  assert.deepEqual(out.jump.map(c => c.url), ['claude://code/continue?session=local_ga']);
  assert.equal(out.peek[1], 'BACK');
  assert.match(out.peek[2], /ga/);
  assert.equal(out.peek[7], 'NEW');
  assert.match(out.peek[12], /app/);
  assert.equal(out.back[1], GROUP);
});

test('the real deck: the Page key and the strip are about the project while inside', { skip }, () => {
  const strip = { strip1: { face: 'sessions' }, strip2: { face: 'page' }, strip3: { face: 'project' } };
  const out = run(MANY, { version: 1, controls: strip }, `
    const strip = name => { out[name] = [strips[0].split('r="11"').length - 1, ...[1, 2].map(i => texts(i, strips))]; };
    strip('stripAll'); out.mark = keys.slice(0, 2).map(k => k.includes(MARK));
    await press(1); see('inside'); strip('stripInside');
    await press(15); see('second'); strip('stripSecond');
    await press(12); strip('stripPeek');`.replace('MARK', JSON.stringify('x="126" y="59.5"')));
  assert.match(out.inside[15], /1\u20135\|PAGE 1\/2/);
  assert.match(out.second[15], /6\u201310\|PAGE 2\/2/);
  assert.match(out.inside[12], /\+1 ELSEWHERE/);
  assert.deepEqual(out.mark, [false, true]); // a hold on the project key does nothing
  assert.equal(out.stripAll[0], 2);
  assert.match(out.stripAll[2], /ALL/i);
  assert.deepEqual(out.stripInside, [7, 'PAGE|1/2', 'PROJECT|Garden']);
  assert.equal(out.stripSecond[1], 'PAGE|2/2');
  assert.equal(out.stripPeek[0], 7);
  assert.match(out.stripPeek[2], /app/);
});

test('the real deck: with no key that turns the page, the last session key does', { skip }, () => {
  const out = run(MANY, { version: 1, controls: { key15: { face: 'fireworks', single: 'fireworks' } } }, `
    await press(1); see('inside');
    await press(6); see('second');`);
  assert.match(out.inside[6], /1 OF 2/);
  assert.match(out.second[6], /2 OF 2/);
});

test('the real deck: another app or another layout never shows a mix, not even for one drawing', { skip }, () => {
  const out = run(FEW, undefined, `
    await press(1);
    fs.writeFileSync(CONFIG, JSON.stringify({ menubar: false, layout: { version: 1, controls: { key2: { face: 'approve', single: 'approve' }, key7: { face: 'stop', single: 'stop' } } } }));
    await until(() => texts(6) === 'STOP'); see('layout');
    front('Codex', '/Applications/Codex.app');
    await until(() => /CODEX/.test(texts(14))); see('codex');
    front('Claude', '/Applications/Claude.app');
    await until(() => /Garden/.test(keys[0])); see('returned');`);
  assert.equal(out.layout[1], 'BACK');
  assert.equal(out.layout[2], 'APPROVE');
  assert.notEqual(out.codex[1], 'BACK');
  assert.equal(out.returned[1], GROUP);
});

test('the real deck: a tap still waiting for a second one is dropped when the project opens', { skip }, () => {
  const out = run(FEW, { version: 1, controls: { key2: { face: 'slot', slot: 2, single: 'slot.jump', double: 'stop' } } }, `
    press(2); await wait(60); await press(1); await wait(600); see('inside'); out.sent = sent.splice(0);`);
  assert.equal(out.inside[1], 'BACK');
  assert.deepEqual(out.sent, []);
});

test('the real deck: sessions beyond the last page are not counted on the strip while inside', { skip }, () => {
  const loose = Array.from({ length: 14 }, (_, i) => [`l${i}`, i + 10, false, 'completed']);
  const out = run([...FEW, ...loose], { version: 1, pages: 2, controls: { strip1: { face: 'sessions' } } }, `
    out.all = texts(0, strips); await press(1); out.inside = texts(0, strips);`);
  assert.match(out.all, /\+\d/);
  assert.equal(out.inside, '');
});

test('the real deck: with two session keys every session keeps its own', { skip }, () => {
  const off = { face: 'fireworks', single: 'fireworks' };
  const out = run(FEW, { version: 1, controls: { key3: off, key4: off, key5: off, key6: off } }, "see('all');", 'ga');
  assert.match(out.all[1], /ga/);
  assert.match(out.all[2], /gb/);
});

test('the real deck: a claude rc session the keys drive and a project you are inside do not disturb each other', { skip }, () => {
  const out = run(FEW, undefined, `
    const net = require('node:net'); const path = require('node:path'); const os = require('node:os');
    const dir = path.join(os.homedir(), '.claude', 'sessions'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: 'r1', bridgeSessionId: 'b', entrypoint: 'sdk-cli', name: 'remote one', cwd: '/w/app', status: 'idle', startedAt: Date.now(), statusUpdatedAt: Date.now() }));
    const line = m => { const c = net.connect(path.join(path.dirname(CONFIG), 'link.sock')); c.got = ''; c.on('data', d => { c.got += d; }); c.on('error', () => {}); c.write(JSON.stringify(m) + '\\n'); return c; };
    line({ type: 'session', session: 'r1' });
    let at; await until(() => (at = keys.findIndex((_, i) => /remote/.test(texts(i)))) !== -1);
    await press(at + 1);
    await press(1); see('inside');
    const ask = line({ type: 'permission', session: 'r1', tool: 'Bash', summary: 'ls' });
    await until(() => /Bash/.test(texts(7))); await wait(700); see('asked');
    await press(8); await until(() => ask.got); see('answered'); out.reply = ask.got;
    sent.splice(0); await press(2); see('jumped'); out.sent = sent.splice(0);`);
  assert.equal(out.inside[1], 'BACK');
  assert.match(out.inside[2], /ga/);
  assert.equal(out.asked[1], 'BACK');
  assert.match(out.reply, /allow/);
  assert.equal(out.answered[1], 'BACK');
  assert.deepEqual(out.sent.filter(c => c.op === 'open').map(c => c.url), ['claude://code/continue?session=local_ga']);
  assert.equal(out.jumped[1], 'BACK');
});

// The Claude app's log, where it names the chat on screen, and a card in a chat, as the hook writes it.
const APP = `
  const path = require('node:path'); const os = require('node:os');
  fs.writeFileSync(CONFIG, JSON.stringify({ menubar: false, dimUnavailable: 0.6 }));
  const logs = path.join(os.homedir(), 'Library', 'Logs', 'Claude'); fs.mkdirSync(logs, { recursive: true });
  const show = id => fs.appendFileSync(path.join(logs, 'main.log'), '2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=' + id + '\\n');
  const states = path.join(path.dirname(CONFIG), 'state'); fs.mkdirSync(states, { recursive: true });
  const card = id => fs.writeFileSync(path.join(states, 'local_' + id + '.json'), JSON.stringify({ key: 'local_' + id, hostSessionId: 'local_' + id, cliSessionId: id, cwd: '/w/app', at: Date.now(), state: 'input', detail: 'Allow Bash?' }));
  const lit = () => !/fill="#000" opacity="0.6"/.test(keys[7]) && !/fill="#000" opacity="0.6"/.test(keys[8]);
  const typed = () => sent.splice(0).filter(m => m.op !== 'open');`;

test('the real deck: inside a project Approve follows the chat on screen, and waits while Chat opens', { skip }, () => {
  const out = run(FEW, undefined, `${APP}
    show('local_loose'); card('gb');
    await press(1); await until(() => texts(6) === 'CHAT' && !lit()); sent.splice(0);
    await press(8); out.other = typed();
    show('local_gb'); await until(lit); await press(8); out.here = typed().length > 0;
    await wait(300); card('gb'); await until(lit); sent.splice(0);
    await press(7); out.opened = sent.filter(m => m.op === 'open').map(m => m.url); typed();
    out.litOnTheWay = lit(); await press(8); out.onTheWay = typed();
    show('null'); await wait(500); out.litInChat = lit(); await press(8); out.inChat = typed();
    show('local_gb'); await until(lit); out.back = texts(0);`);
  assert.deepEqual(out.other, []);
  assert.equal(out.here, true);
  assert.match(out.opened[0], /code\/project\/chan_G/);
  assert.equal(out.litOnTheWay, false);
  assert.deepEqual(out.onTheWay, []);
  assert.equal(out.litInChat, false);
  assert.deepEqual(out.inChat, []);
  assert.equal(out.back, 'BACK');
});

test('the real deck: the white border is on the session itself, so on no key while its project is closed', { skip }, () => {
  const out = run(FEW, undefined, `${APP}
    const bordered = () => keys.flatMap((f, i) => (f && f.includes('stroke="#ffffff" stroke-width="12"') ? [texts(i)] : []));
    show('local_loose'); await until(() => bordered().length); show('local_ga'); await until(() => !bordered().length); await wait(300); out.outside = bordered();
    await press(1); await until(() => texts(0) === 'BACK' && bordered().length); out.inside = bordered();
    show('local_loose'); await until(() => !bordered().length); out.other = bordered();
    await press(1); await until(() => bordered().length); out.back = bordered();`);
  assert.deepEqual(out.outside, []);
  assert.equal(out.inside.length, 1); assert.match(out.inside[0], /ga/); assert.doesNotMatch(out.inside[0], /Garden 2/);
  assert.deepEqual(out.other, []);
  assert.equal(out.back.length, 1); assert.match(out.back[0], /loose/);
});

test('the real deck: a question opens over the project you are inside, and the project is behind it', { skip }, () => {
  const out = run(MANY, undefined, `
    const net = require('node:net'); const path = require('node:path'); const os = require('node:os');
    const dir = path.join(os.homedir(), '.claude', 'sessions'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: 'r1', bridgeSessionId: 'b', entrypoint: 'sdk-cli', name: 'remote one', cwd: '/w/app', status: 'idle', startedAt: Date.now(), statusUpdatedAt: Date.now() }));
    const line = m => { const c = net.connect(path.join(path.dirname(CONFIG), 'link.sock')); c.got = ''; c.on('data', d => { c.got += d; }); c.on('error', () => {}); c.write(JSON.stringify(m) + '\\n'); return c; };
    line({ type: 'session', session: 'r1' });
    let at; await until(() => (at = keys.findIndex((_, i) => /remote/.test(texts(i)))) !== -1);
    await press(at + 1);
    await press(1); await press(15); see('inside');
    const ask = line({ type: 'permission', session: 'r1', tool: 'AskUserQuestion', summary: 'Which?', questions: [
      { question: 'Which?', header: 'Which', multiSelect: false, options: [{ label: 'This', description: '' }, { label: 'That', description: '' }] }] });
    await until(() => /Answer/.test(texts(7))); await wait(700); see('asked');
    await press(8); see('open'); sent.splice(0);
    await press(7); out.chat = sent.splice(0).filter(c => c.op === 'open').map(c => c.url); see('afterChat');
    await press(1); see('closed');
    await press(8); await press(3); await press(8); await until(() => ask.got); see('answered'); out.reply = ask.got;`);
  const project = o => [1, 2, 3, 4, 5, 6, 7, 12, 15].map(n => o[n]);
  assert.equal(out.inside[1], 'BACK');
  assert.match(out.inside[15], /PAGE 2\/2/);
  assert.deepEqual(project(out.asked), project(out.inside)); // no takeover before Answer
  assert.match(out.open[2], /This/);
  assert.match(out.open[3], /That/);
  // Off while you choose, as New is, so you cannot leave the question by mistake.
  assert.equal(out.open[7], '');
  assert.deepEqual(out.chat, []);
  assert.match(out.afterChat[2], /This/);
  assert.deepEqual(project(out.closed), project(out.inside));
  assert.deepEqual(project(out.answered), project(out.inside));
  assert.match(out.reply, /That/);
});
