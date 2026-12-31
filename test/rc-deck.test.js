// The whole deck with a made-up pad and two rc sessions: every key reaches the chosen session and
// only that one, nothing is typed into the app in front meanwhile, and desktop use is unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

test('keys drive the chosen rc session', { skip: process.platform === 'win32' }, async () => {
  const home = fs.mkdtempSync('/tmp/rc-deck-'); // short, for the socket's path
  const stdout = await new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, '../tools/sim-rc-deck.js')],
    { env: { ...process.env, HOME: home }, timeout: 60000 }, (e, o, err) => (e ? no(new Error(`${e.message}\n${o}\n${err}`)) : ok(o))));
  fs.rmSync(home, { recursive: true, force: true });
  const out = JSON.parse(stdout.split('\n').find(l => l.startsWith('RESULT ')).slice(7));
  assert.deepEqual(out.unaimed, []);
  assert.equal(out.ringOnB, true);
  assert.deepEqual(out.b.map(c => c.replace(/^\/model .+/, '/model')), ['push', '/model', 'Enter plan mode.', 'stop', '/effort medium']);
  assert.equal(out.approveFace, true);
  assert.deepEqual(out.answers, { b: 'allow' });
  assert.deepEqual(out.states, ['input', 'working']);
  assert.deepEqual(out.answersAfter, { a: 'deny', b: 'allow' });
  const { ms, ...allow } = out.allow;
  assert.deepEqual(allow, { page: true, sent: [{ behavior: 'allow', choice: 'auto' }, { behavior: 'deny', note: 'Use the Trash' }] });
  assert.ok(ms.every(t => t < 200), `the pad must show a press within 200 ms, took ${ms}`);
  assert.deepEqual(out.question, {
    answer: true, skip: true, says: true, sessionsStay: true, page: true, send: true,
    answered: [{ behavior: 'allow', answers: { 'Which checks?': ['Lint', 'A smoke test'] } }], closed: true, nothingElseSent: true,
  });
  assert.deepEqual(out.aOnly, []); // nor the knob turn that was waiting when a ended
  assert.equal(out.effortsOnB, 1);
  assert.equal(out.bLast, 'push');
  assert.equal(out.typedWhileAimed, 0);
  assert.deepEqual(out.desktop, { typed: true, b: 0 });
  assert.deepEqual(out.app, {
    elsewhere: true, says: true, answer: true, page: true, left: true, answered: [{ behavior: 'allow', answers: { 'Which?': 'That' } }], closed: true, typed: 0,
  });
});
