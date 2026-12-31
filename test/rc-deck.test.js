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
    { env: { ...process.env, HOME: home }, timeout: 40000 }, (e, o, err) => (e ? no(new Error(`${e.message}\n${o}\n${err}`)) : ok(o))));
  fs.rmSync(home, { recursive: true, force: true });
  const out = JSON.parse(stdout.split('\n').find(l => l.startsWith('RESULT ')).slice(7));
  assert.deepEqual(out.unaimed, []);
  assert.equal(out.ringOnB, true);
  assert.deepEqual(out.b.map(c => c.replace(/^\/model .+/, '/model')), ['push', '/model', 'Enter plan mode.', 'stop', '/effort medium']);
  assert.equal(out.approveFace, true);
  assert.deepEqual(out.answers, { b: 'allow' });
  assert.deepEqual(out.states, ['input', 'working']);
  assert.deepEqual(out.answersAfter, { a: 'deny', b: 'allow' });
  assert.deepEqual(out.aOnly, []); // nor the knob turn that was waiting when a ended
  assert.equal(out.effortsOnB, 1);
  assert.equal(out.bLast, 'push');
  assert.equal(out.typedWhileAimed, 0);
  assert.deepEqual(out.desktop, { typed: true, b: 0 });
  assert.deepEqual(out.follow, ['b', 'app', 'b', 'app']);
  // The white border: one key, the chat the keys act on.
  assert.deepEqual(out.markStays.keys, [out.markStays.b]);
  assert.deepEqual(out.markElsewhere, []); // a chat the pad does not list
  assert.deepEqual(out.markOnC, { keys: [out.markOnC.c], c: out.markOnC.c });
  assert.deepEqual(out.nothingOpen, { dim: [8, 9, 10, 14], marked: [] }); // Approve, Reject, Ship, Plan
  assert.equal(out.onScreen, true);
  assert.equal(out.justLeft, false);
  assert.deepEqual(out.afterLeavingB, { b: 0, app: 0 });
});
