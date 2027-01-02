// The whole deck with a made-up pad and two rc sessions: every key reaches the chosen session and
// only that one, nothing is typed into the app in front meanwhile, and desktop use is unchanged.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

// Every computer this runs on is set to Italian; the made-up one is English all the same, so the
// texts looked for below are the same everywhere.
const ITALIAN = `import cp from 'node:child_process';
  const own = cp.execFileSync;
  cp.execFileSync = (cmd, args, ...more) => !String(cmd).endsWith('defaults') ? own(cmd, args, ...more) : args.at(-1) === 'AppleLocale' ? 'it_IT' : '( "it-IT" )';`;

// Runs tools/sim-rc-deck.js in a home folder of its own, and gives back what it found.
async function simulate(...args) {
  const home = fs.mkdtempSync('/tmp/rc-deck-'); // short, for the socket's path
  const stdout = await new Promise((ok, no) => execFile(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(ITALIAN)}`, path.join(__dirname, '../tools/sim-rc-deck.js'), ...args],
    { env: { ...process.env, HOME: home }, timeout: 300000 }, (e, o, err) => (e ? no(new Error(`${e.message}\n${o}\n${err}`)) : ok(o))));
  fs.rmSync(home, { recursive: true, force: true });
  return JSON.parse(stdout.split('\n').find(l => l.startsWith('RESULT ')).slice(7));
}

test('keys drive the chosen rc session', { skip: process.platform === 'win32' }, async () => {
  const out = await simulate();
  assert.equal(out.english, true);
  assert.deepEqual(out.unaimed, []);
  assert.equal(out.ringOnB, true);
  assert.deepEqual(out.b.map(c => c.replace(/^\/model .+/, '/model')), ['push', '/model', 'Enter plan mode.', 'stop', '/effort medium']);
  assert.equal(out.approveFace, true);
  assert.deepEqual(out.answers, { b: 'allow' });
  assert.deepEqual(out.states, ['input', 'working']);
  assert.deepEqual(out.request, { first: true, unseen: [], next: true, seen: ['two allow'], held: ['two allow'], last: ['two allow', 'four allow'] });
  assert.deepEqual(out.same, { shown: true, unseen: [], changed: true, answered: ['same allow'], third: [], thirdAfter: ['again allow'] });
  assert.deepEqual(out.frozenVoice, { sent: false, log: ['voice listening (claude)', 'voice stopped (claude), nothing sent'] });
  assert.deepEqual(out.refused, [true, true]);
  assert.deepEqual(out.local, { unseen: 0, seen: true });
  assert.deepEqual(out.round, { unseen: false, seen: true });
  assert.deepEqual(out.turn, { unseen: false, seen: true });
  assert.deepEqual(out.answersAfter, { a: 'deny', b: 'allow' });
  const { ms, ...allow } = out.allow;
  assert.deepEqual(allow, { page: true, lit: true, sent: [{ behavior: 'allow', choice: 'auto' }, { behavior: 'deny', note: 'Use the Trash' }] });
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
    elsewhere: true, says: true, answer: true, lit: true, page: true, left: true, answered: [{ behavior: 'allow', answers: { 'Which?': 'That' } }], closed: true, typed: 0, off: true, hungUp: true, switched: 0, onAgain: true, noTelling: true, toldAgain: true, noLog: 0, noLogFace: true, beforeRewrite: true, rewritten: 0, rewrittenFace: true, turned: true, late: 0, later: true, leaving: true, stayed: true,
  });
  assert.deepEqual(out.follow, ['b', 'app', 'b', 'app']);
  // The white border: one key, the chat the keys act on.
  assert.deepEqual(out.markStays.keys, [out.markStays.b]);
  assert.deepEqual(out.markElsewhere, []); // a chat the pad does not list
  assert.deepEqual(out.markOnC, { keys: [out.markOnC.c], c: out.markOnC.c });
  assert.deepEqual(out.nothingOpen, { dim: [8, 9, 10, 14], marked: [] }); // Approve, Reject, Ship, Plan
  assert.equal(out.onScreen, true);
  assert.equal(out.justLeft, false);
  assert.deepEqual(out.afterLeavingB, { b: 0, app: 0 });
  assert.equal(out.unknownChat, 'b');
  assert.deepEqual(out.unreached, { no: true, typed: [], b: 1 });
  assert.deepEqual(out.ignored, { typed: ['claude://code/session_01A'], b: 0, dim: [8, 9, 10, 14], yours: true, late: [] });
  assert.deepEqual(out.inApp, {
    sent: ['claude://code/session_01B'], onTheWay: 'b', there: 'b', back: 'b', left: 'app', byHand: 'b', gone: 'app', second: 'b', chatLast: 'app', late: 'b', missed: 'app', never: 'b', neverApprove: 'b', instead: 'b', closed: [],
  });
});

test('a permission card of the Claude app: held, Approve shows what it offers and Reject opens its note', { skip: process.platform === 'win32' }, async () => {
  assert.deepEqual(await simulate('card'), {
    plain: true, badge: true, page: true, stays: true, closed: true, another: true, waits: true, still: true,
    sent: ['note', 'read', 'pick auto Allow and switch to Auto Permission request: Run rm old.txt', 'read', 'read', 'pick once Permission request: Run rm old.txt', 'read', 'pick deny Permission request: Run rm old.txt'], typed: 0,
  });
});
