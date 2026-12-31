// The window that "Other" opens on the Mac: a system dialog run by osascript, so it needs no
// permission, and the text never passes through a command line.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const L = require('../src/locale');
const { createAskText } = require('../src/ask-text');

const ASK = { title: 'Set up the API', question: 'Which "checks"?', ticked: ['Lint', 'Types'], text: 'before' };
function rig() {
  const r = { spawned: [], killed: 0, got: [] };
  const spawn = (cmd, args) => {
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() { r.killed++; } });
    p.said = '';
    p.stdin.on('data', d => { p.said += d; });
    r.spawned.push({ cmd, args, p });
    return p;
  };
  r.ask = createAskText({ spawn, log() {} });
  r.end = async (out, code = 0) => { const { p } = r.spawned.at(-1); p.stdout.end(out); await new Promise(f => setImmediate(f)); p.emit('close', code); };
  return r;
}

test('asks in a window, and gives back what was typed', async () => {
  const r = rig();
  r.ask(ASK, t => r.got.push(t));
  const { cmd, args, p } = r.spawned[0];
  assert.equal(cmd, 'osascript');
  assert.ok(!args.join(' ').includes('checks'));
  await new Promise(f => setImmediate(f));
  assert.deepEqual(JSON.parse(p.said), { title: 'Set up the API asks', message: 'Which "checks"?\n\nAlso ticked on the pad: Lint, Types', text: 'before', button: 'Use this answer', cancel: 'Cancel' });
  await r.end(JSON.stringify({ text: 'perché no? "sì"\n' }));
  assert.deepEqual(r.got, ['perché no? "sì"\n']);
});

test('cancelled, broken, or unable to start: nothing was typed', async () => {
  const r = rig();
  r.ask(ASK, t => r.got.push(t));
  await r.end('{"cancelled":true}');
  r.ask(ASK, t => r.got.push(t));
  await r.end('', 1);
  r.ask(ASK, t => r.got.push(t));
  r.spawned.at(-1).p.emit('error', new Error('no osascript'));
  r.spawned.at(-1).p.emit('close', -2);
  assert.deepEqual(r.got, [null, null, null]);
});

test('closed by the deck: the window goes and says nothing more', async () => {
  const r = rig();
  const close = r.ask(ASK, t => r.got.push(t));
  close();
  await r.end('', null);
  assert.deepEqual([r.killed, r.got], [1, []]);
});

test('the window speaks the language of the deck', async () => {
  L.apply({ language: 'it' });
  try {
    const r = rig();
    r.ask({ question: 'Quale?', ticked: ['Lint'] }, () => {});
    await new Promise(f => setImmediate(f));
    assert.deepEqual(JSON.parse(r.spawned[0].p.said), { title: 'Claude chiede', message: 'Quale?\n\nGià scelte sul pad: Lint', text: '', button: 'Usa questa risposta', cancel: 'Annulla' });
  } finally { L.apply({}); }
});

test('a window for something else names its own button', async () => {
  const r = rig();
  r.ask({ question: 'Bash: rm x', button: 'Reject with note' }, () => {});
  await new Promise(f => setImmediate(f));
  const { button, cancel } = JSON.parse(r.spawned[0].p.said);
  assert.deepEqual([button, cancel], ['Reject with note', 'Cancel']);
});
