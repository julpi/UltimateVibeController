// Opening one chat after another: the helper must not make the second wait until the first has
// settled. Runs the real helper, with an `open` and an `osascript` that only write down when they ran.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HELPER = path.join(__dirname, '..', 'src', 'sendkeys-mac.js');

async function run(lines, gap = 0) {
  const dir = fs.mkdtempSync('/tmp/deck-open-');
  const did = path.join(dir, 'did');
  fs.writeFileSync(did, '');
  for (const name of ['open', 'osascript']) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\necho "${name} $*" | tr '\\n' ' ' >> '${did}'\necho >> '${did}'\necho true\ncase "$*" in *broken*) exit 1;; esac\n`, { mode: 0o755 });
  }
  const p = spawn(process.execPath, [HELPER], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  const done = [];
  const t0 = Date.now();
  p.stdout.on('data', d => { for (const l of String(d).split('\n')) if (/^done/.test(l)) done.push({ id: l.split(' ')[1], at: Date.now() - t0 }); });
  for (const l of lines) { p.stdin.write(`${JSON.stringify(l)}\n`); if (gap) await new Promise(r => setTimeout(r, gap)); }
  while (done.length < lines.length && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 5));
  p.kill();
  const log = fs.readFileSync(did, 'utf8').split('\n').filter(l => l.trim());
  fs.rmSync(dir, { recursive: true, force: true });
  return { done, log };
}
const chat = id => ({ op: 'open', url: `claude://${id}`, target: 'claude', id });
const skip = process.platform === 'win32';

test('a newer open does not wait for the one before it to settle', { skip }, async () => {
  const { done, log } = await run([chat('a'), chat('b'), chat('c')], 40);
  assert.deepEqual(done.map(d => d.id), ['a', 'b', 'c']);
  assert.deepEqual(log.filter(l => l.startsWith('open')).map(l => l.trim()), ['open claude://a', 'open claude://b', 'open claude://c']);
  // An open takes 400 ms to settle, which is what the second one waited for before.
  assert.ok(done[1].at < 400, `the second was open after ${done[1].at} ms`);
  assert.equal(log.filter(l => l.startsWith('osascript')).length, 1); // only the last brings the app forward
});

test('nor while the pad\'s window is open, where each is followed by a question when it is done', { skip }, async () => {
  const after = id => ({ op: 'after', id });
  const { done, log } = await run([chat('a'), after('1'), chat('b'), after('2')], 20);
  assert.deepEqual(done.map(d => d.id), ['a', '1', 'b', '2']);
  assert.ok(done[2].at - done[0].at >= 380, 'the last one settles');
  assert.ok(done[0].at < 400, `the first was done after ${done[0].at} ms`);
  assert.equal(log.filter(l => l.startsWith('osascript')).length, 1);
});

test('keys after an open still wait until the app is in front', { skip }, async () => {
  const { done, log } = await run([chat('a'), { op: 'keys', keys: '{ENTER}', target: 'claude', id: 'k' }]);
  assert.ok(done[0].at >= 400, `the open settled after ${done[0].at} ms`);
  assert.match(log[0], /^open/);
  assert.ok(log.findIndex(l => /activate/.test(l)) < log.findIndex(l => /key code/.test(l) && !/^open/.test(l)));
});

test('when the newer open fails, keys still wait for the one before it', { skip }, async () => {
  const { done, log } = await run([chat('a'), chat('broken'), chat('broken'), { op: 'keys', keys: '{ENTER}', target: 'claude', id: 'k' }]);
  assert.deepEqual(done.map(d => d.id), ['a', 'broken', 'broken', 'k']);
  const keys = log.findIndex(l => /key code/.test(l));
  assert.ok(done[2].at - done[0].at >= 380, `the keys went out ${done[2].at - done[0].at} ms after a was asked for`);
  assert.equal(log.slice(0, keys).filter(l => /activate/.test(l)).length, 1, 'the app came forward with a first');
});
