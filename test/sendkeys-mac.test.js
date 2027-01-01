// The macOS helper runs its commands one after the other, and the deck types nothing into a chat until
// the helper says it has opened it. So a program it starts that never ends must not hold up the rest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');

test('every program the helper starts has a time limit, and a chat that did not open is reported', async () => {
  const ran = [];
  const real = cp.execFile;
  cp.execFile = (cmd, args, options, done) => {
    if (typeof options === 'function') [options, done] = [{}, options];
    ran.push({ cmd, timeout: options.timeout });
    // `open` hangs, and is ended when its time is up. Without a limit it would never answer.
    setImmediate(done, cmd === 'open' ? new Error('killed') : null, 'yes', '');
  };
  const file = require.resolve('../src/sendkeys-mac');
  delete require.cache[file];
  try {
    const { handle } = require(file);
    assert.match(await handle({ op: 'open', url: 'claude://code/new' }), /^err could not open/);
    for (const cmd of [{ op: 'focus' }, { op: 'keys', keys: '{ENTER}' }, { op: 'call' }, { op: 'type', text: 'push', enter: true }, { op: 'seq', steps: [{ keys: '{ESC}' }] }]) await handle(cmd);
  } finally { cp.execFile = real; delete require.cache[file]; }
  assert.ok(ran.some(r => r.cmd === 'open') && ran.some(r => r.cmd === 'osascript'));
  assert.deepEqual(ran.filter(r => !(r.timeout > 0)), []);
});
