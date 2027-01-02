// Which chat the Claude app has open, read from the app's own log, and what the keys make of it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-open-chat-'));
process.env.HOME = home;
process.env.LOCALAPPDATA = path.join(home, 'Local');
process.env.APPDATA = path.join(home, 'Roaming');
const { createOpenChat, createArrival } = require('../src/open-chat');
const { Store } = require('../src/store');
const { available, perform } = require('../src/actions');
after(() => fs.rmSync(home, { recursive: true, force: true }));

const T = '2026-12-31 18:28:42 [info] ';
const FOCUS = id => `${T}[CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`;
const START = `${T}[startup-perf] main window created 458 ms after launch, state { visible: true }\n`;
const SENT = id => `${T}LocalSessions.sendMessage: sessionId=${id}, messageLength=41, imageCount=0\n`;
let n = 0;
function log(text, old) {
  const dir = path.join(home, `logs${n++}`);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'main.log');
  if (text !== undefined) fs.writeFileSync(file, text);
  if (old !== undefined) fs.writeFileSync(path.join(dir, 'main1.log'), old);
  const chat = createOpenChat([dir]);
  return { dir, file, read: chat.read, sure: chat.sure, certain: chat.certain, where: chat.where, add: t => fs.appendFileSync(file, t) };
}

test('the open chat is the last one the app logged', () => {
  const l = log(FOCUS('local_a') + FOCUS('null') + FOCUS('local_b') + `${T}something else\n`);
  assert.equal(l.read(), 'local_b');
  l.add(FOCUS('null'));
  assert.equal(l.read(), null, 'no chat open');
  l.add(FOCUS('session_01X'));
  assert.equal(l.read(), 'session_01X');
});

test('nothing to go by: unknown, not "no chat"', () => {
  assert.equal(log().read(), undefined);
  assert.equal(log(`${T}something else\n`).read(), undefined);
  assert.equal(createOpenChat([path.join(home, 'nowhere')]).read(), undefined);
});

test('a log that is gone or cannot be read: the last answer stands, but it is not sure', () => {
  const l = log(FOCUS('local_a'));
  assert.equal(l.read(), 'local_a');
  assert.equal(l.sure(), true);
  fs.renameSync(l.file, `${l.file}.away`);
  assert.equal(l.read(), 'local_a');
  assert.equal(l.sure(), false);
  fs.mkdirSync(l.file); // there, but not to be read
  l.read();
  assert.equal(l.sure(), false);
  fs.rmdirSync(l.file);
  fs.renameSync(`${l.file}.away`, l.file);
  l.add(FOCUS('local_b'));
  assert.equal(l.read(), 'local_b');
  assert.equal(l.sure(), true);
  assert.equal(log().sure(), false, 'never read');
});

test('a log that can no longer be opened is not sure either, though it looks the same', () => {
  const l = log(FOCUS('local_a'));
  l.read();
  const { openSync } = fs;
  fs.openSync = () => { throw new Error('EACCES'); };
  try { l.read(); assert.equal(l.sure(), false); } finally { fs.openSync = openSync; }
  assert.equal(l.read(), 'local_a');
  assert.equal(l.sure(), true);
});

test('a log with a gap is not sure until it names a chat again', () => {
  const OTHER = `${T}something else\n`;
  const swap = (l, text) => { fs.writeFileSync(`${l.file}.new`, text); fs.renameSync(`${l.file}.new`, l.file); };
  const gaps = {
    'replaced, the old one gone': l => swap(l, OTHER),
    'cut short in place': l => fs.writeFileSync(l.file, 'x\n'),
    'rewritten in place, to the same size': l => fs.writeFileSync(l.file, `${'x'.repeat(fs.statSync(l.file).size - 1)}\n`),
    'rewritten in place, longer': l => fs.writeFileSync(l.file, OTHER.repeat(40)),
    'full, and the old one not to be read': l => {
      fs.renameSync(l.file, path.join(l.dir, 'main1.log'));
      fs.writeFileSync(l.file, OTHER);
      const { openSync } = fs;
      fs.openSync = (f, ...a) => { if (String(f).endsWith('main1.log')) throw new Error('EACCES'); return openSync(f, ...a); };
      try { l.read(); } finally { fs.openSync = openSync; }
    },
  };
  for (const [name, gap] of Object.entries(gaps)) {
    const l = log(FOCUS('local_a'));
    l.read();
    gap(l);
    l.read(); l.read();
    assert.equal(l.sure(), false, name);
    l.add(OTHER);
    l.read();
    assert.equal(l.sure(), false, name);
    l.add(FOCUS('local_b'));
    assert.equal(l.read(), 'local_b', name);
    assert.equal(l.sure(), true, name);
  }
  // Full, and read to its end: nothing is missing.
  const l = log(FOCUS('local_a'));
  l.read();
  fs.renameSync(l.file, path.join(l.dir, 'main1.log'));
  fs.writeFileSync(l.file, OTHER);
  assert.equal(l.read(), 'local_a');
  assert.equal(l.sure(), true);
});

test('a log rewritten in place, and longer than before by the next look, is read from its start', () => {
  const OTHER = '2026-12-31 20:00:00 [info] Something else\n';
  const l = log(FOCUS('local_a') + OTHER);
  assert.equal(l.read(), 'local_a');
  fs.writeFileSync(l.file, FOCUS('local_b') + OTHER.repeat(40));
  assert.equal(l.read(), 'local_b');
  assert.equal(l.sure(), true);
});

test('certain() reads the log anew, so it also sees a chat named between two places that did not change', () => {
  const END = `2026-12-31 20:00:00 [info] ${'the same '.repeat(40)}\n`;
  const B = FOCUS('local_b');
  for (const more of ['', END]) {
    const l = log(FOCUS('local_a') + `${'x'.repeat(B.length - 1)}\n` + END);
    assert.equal(l.read(), 'local_a');
    assert.equal(l.certain(), true);
    fs.writeFileSync(l.file, FOCUS('local_a') + B + END + more);
    l.read();
    assert.equal(l.certain(), false);
    assert.equal(l.read(), 'local_b', 'and from then on it is right');
    assert.equal(l.certain(), true);
  }
});

test('certain() sees a chat opened while it reads, and is not put off by another line', () => {
  for (const [line, yes] of [[FOCUS('local_b'), false], [`${T}something else\n`, true]]) {
    const l = log(FOCUS('local_a'));
    l.read();
    const { fstatSync } = fs;
    fs.fstatSync = fd => { const st = fstatSync(fd); fs.fstatSync = fstatSync; l.add(line); return st; };
    try { assert.equal(l.certain(), yes, line); } finally { fs.fstatSync = fstatSync; }
  }
});

test('certain() goes on until nothing was added, also while it read again, and gives up on a log that does not rest', () => {
  const B = FOCUS('local_b');
  const other = `${T}something else\n`;
  for (const [added, yes] of [[[other, B], false], [[other, other, B], false], [[other, other], true], [[B.trimEnd()], false], [Array(50).fill(other), false]]) {
    const l = log(FOCUS('local_a'));
    l.read();
    const { fstatSync } = fs;
    const rest = [...added];
    fs.fstatSync = fd => { const st = fstatSync(fd); if (rest.length) l.add(rest.shift()); return st; };
    try { assert.equal(l.certain(), yes, added.slice(0, 3).join('')); } finally { fs.fstatSync = fstatSync; }
  }
});

test('a log rewritten in place with the same end is told by the line that named the chat', () => {
  const END = `2026-12-31 20:00:00 [info] ${'the same '.repeat(40)}\n`;
  for (const more of ['', END]) {
    const l = log(FOCUS('local_a') + END);
    l.read();
    l.add(END);
    assert.equal(l.read(), 'local_a');
    fs.writeFileSync(l.file, FOCUS('local_b') + END + END + more);
    assert.equal(l.read(), 'local_b');
    assert.equal(l.sure(), true);
  }
});

test('a line written in two parts counts once it is whole', () => {
  const l = log(FOCUS('local_a'));
  l.read();
  const line = FOCUS('local_bcd');
  l.add(line.slice(0, -4));
  assert.equal(l.read(), 'local_a');
  l.add(line.slice(-4));
  assert.equal(l.read(), 'local_bcd');
});

test('the app starts with no chat open until it logs one', () => {
  const l = log(FOCUS('local_a') + START);
  assert.equal(l.read(), null);
  l.add(FOCUS('local_a'));
  assert.equal(l.read(), 'local_a');
});

test('the log starts over: the lines before and after the change both count', () => {
  const l = log(FOCUS('local_a'));
  assert.equal(l.read(), 'local_a');
  l.add(FOCUS('local_b'));
  fs.renameSync(l.file, path.join(l.dir, 'main1.log'));
  l.read(); // the new file is not there yet
  fs.writeFileSync(l.file, `${T}something else\n`);
  assert.equal(l.read(), 'local_b');
  l.add(FOCUS('local_c'));
  assert.equal(l.read(), 'local_c');
});

test('a deck that starts just after the log started over looks in the older one', () => {
  assert.equal(log(`${T}something else\n`, FOCUS('local_a')).read(), 'local_a');
});

test('a message sent in a chat that is not the open one: the log is not to be trusted until it names a chat again', () => {
  const l = log(FOCUS('local_a') + SENT('local_a'));
  assert.equal(l.read(), 'local_a');
  l.add(SENT('local_b'));
  assert.equal(l.read(), undefined);
  l.add(FOCUS('local_c'));
  assert.equal(l.read(), 'local_c');
});

// ---------- the keys ----------
const now = Date.now();
const record = over => ({
  id: 'local_a', cwd: '/w/p', root: '/w/p', title: 'Task', lastActivityAt: now - 60e3, createdAt: now - 90e3,
  lastFocusedAt: 0, completedTurns: 1, tm: now - 60e3, summary: null, summaryFresh: false, ...over,
});
const hook = (id, state) => ({ key: id, hostSessionId: id, cwd: '/w/p', at: now - 59e3, state });
const both = { records: [record(), record({ id: 'local_b', model: 'claude-opus-5', lastFocusedAt: 1 })] };
function deck(snap, more = {}) {
  const st = new Store(() => {}, `t${Math.random()}`);
  st.apply({ now, records: [], hooks: [], ...snap });
  const did = [];
  const d = {
    store: () => st, assistantNeeds: () => [], log: () => {}, host: () => 'local', busyOpening: () => false,
    provider: () => ({ id: 'claude', actions: { approve: () => 'approve', reject: () => 'reject', stop: () => 'stop' } }),
    send: c => did.push(c), ok: () => did.push('ok'), alert: () => did.push('alert'), ...more,
  };
  return { st, d, press: name => { did.length = 0; perform(d, name, { index: 1 }); return [...did]; }, on: name => available(d, name) };
}

test('Approve and Reject light only while the chat with the card is on screen', () => {
  const hooks = [hook('local_a', 'input'), hook('local_b', 'stopped')];
  for (const [openChat, lit] of [['local_a', true], ['local_b', false], ['session_01X', false], [null, false], [undefined, true]]) {
    const k = deck({ ...both, hooks, openChat });
    assert.equal(k.on('approve'), lit, `approve, ${openChat} open`);
    assert.equal(k.on('reject'), lit, `reject, ${openChat} open`);
    assert.equal(k.on('next'), true, 'Needs you still leads there');
  }
});

test('with no chat open, or the app closed, the keys that act on a chat are dim and send nothing', () => {
  const hooks = [hook('local_a', 'input'), hook('local_b', 'working')];
  const names = ['approve', 'reject', 'stop', 'ship', 'plan', 'code-review'];
  const none = deck({ ...both, hooks, openChat: null });
  // The log keeps the last chat's name when the app quits.
  const closed = [deck({ ...both, hooks, openChat: 'local_a' }, { appClosed: () => true }), deck({ ...both, hooks }, { appClosed: () => true })];
  for (const k of [none, ...closed]) {
    for (const n of names) {
      assert.equal(k.on(n), false, n);
      assert.deepEqual(k.press(n), ['alert'], n);
    }
    assert.equal(k.on('next'), true);
    assert.equal(k.on('new'), true);
  }
});

test('Ship and Plan stay lit on any open chat, listed here or not, and when the app does not tell', () => {
  for (const openChat of ['local_a', 'session_01X', undefined]) {
    for (const n of ['ship', 'plan', 'code-review']) assert.equal(deck({ ...both, openChat }).on(n), true, `${n}, ${openChat}`);
  }
});

test('a chosen rc session keeps Ship and Plan lit with the app closed', () => {
  const k = deck({ ...both, openChat: null }, { appClosed: () => true, aimed: () => ({ key: 'rc_1', state: 'idle' }) });
  for (const n of ['ship', 'plan', 'code-review']) assert.equal(k.on(n), true, n);
});

test('Stop lights only while the chat that works is on screen', () => {
  const hooks = [hook('local_a', 'working'), hook('local_b', 'stopped')];
  for (const [openChat, lit] of [['local_a', true], ['local_b', false], [null, false], [undefined, true]]) {
    assert.equal(deck({ ...both, hooks, openChat }).on('stop'), lit, `${openChat} open`);
  }
});

test('a press while what it is for is in another chat types nothing', () => {
  const card = deck({ ...both, hooks: [hook('local_a', 'input')], openChat: 'local_b' });
  assert.deepEqual(card.press('approve'), ['alert']);
  assert.deepEqual(card.press('reject'), ['alert']);
  const turn = deck({ ...both, hooks: [hook('local_a', 'working')], openChat: 'local_b' });
  assert.deepEqual(turn.press('stop'), ['alert']);
});

test('a press still goes out when the chat is on screen, is not known, or no other chat has a card', () => {
  const hooks = [hook('local_a', 'input')];
  assert.deepEqual(deck({ ...both, hooks, openChat: 'local_a' }).press('approve'), ['approve', 'ok']);
  assert.deepEqual(deck({ ...both, hooks }).press('approve'), ['approve', 'ok']);
  // The deck may not know of a card yet, so a dimmed key alone does not refuse.
  assert.deepEqual(deck({ ...both, openChat: 'local_a' }).press('approve'), ['approve', 'ok']);
});

test('on the way to another chat neither lights nor sends: the old one may still be on screen', () => {
  const k = deck({ ...both, hooks: [hook('local_a', 'input')], openChat: 'local_a' }, { arriving: () => true });
  assert.equal(k.on('approve'), false);
  assert.deepEqual(k.press('approve'), ['alert']);
});

test('a session of the app whose id the deck did not get counts unless another chat is known to be open', () => {
  const h = { key: 'cli_z', hostSessionId: '', cliSessionId: 'z', entrypoint: 'claude-desktop', cwd: '/w/p', at: now - 1000, state: 'input' };
  assert.equal(deck({ hooks: [h], openChat: 'local_new' }).on('approve'), true);
  assert.equal(deck({ ...both, hooks: [h], openChat: 'local_a' }).on('approve'), false);
  assert.equal(deck({ hooks: [h], openChat: null }).on('approve'), false);
});

test('the model and effort shown are those of the open chat, not of the one the records say was looked at last', () => {
  const records = [record({ lastFocusedAt: now }), record({ id: 'local_b' })];
  assert.equal(deck({ records, openChat: 'local_b' }).st.focused.id, 'local_b');
  assert.equal(deck({ records, openChat: null }).st.focused.id, 'local_a');
});

// ---------- going there from the pad ----------
test('a jump is on its way until the app says that chat is open, or it takes too long', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  assert.equal(a.pending('local_a'), false);
  a.go('local_b');
  assert.equal(a.pending('local_a'), true);
  assert.equal(a.pending('local_b'), false, 'there');
  a.go('local_b');
  assert.equal(a.pending(undefined), false, 'no way to tell when it is there');
  a.go('local_b');
  t = 3001;
  assert.equal(a.pending('local_a'), false, 'it never came');
});

test('what a chat that comes on screen is: the one asked for, one on the way to it, or one you opened', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  assert.equal(a.lands('local_a'), 'yours');
  a.go('local_b');
  assert.equal(a.lands('local_a'), 'between', 'asked for just before b, or opened by you: not known yet');
  assert.equal(a.lands('local_b'), 'asked');
  assert.equal(a.lands('local_b'), 'yours', 'you went back there yourself');
  a.go('local_b');
  t = 3001;
  assert.equal(a.lands('local_a'), 'yours', 'b never came');
  t = 11e3;
  assert.equal(a.lands('local_b'), 'yours');
});

test('a chat asked for before the keys were turned elsewhere comes too late to take them', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('local_b');
  a.drop();
  assert.equal(a.lands('local_a'), 'yours');
  assert.equal(a.lands('local_b'), 'late');
  a.go('local_b');
  assert.equal(a.lands('local_b'), 'asked');
});

test('a chat that must be seen to be there: the wait ends with it, or with a chat you choose yourself', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  const go = () => { a.go('session_1', { sure: true }); t += 20e3; };
  assert.equal(a.unsure('local_a'), false);
  for (const there of ['local_a', null, undefined]) {
    go();
    assert.equal(a.unsure(there), true, `${there}`);
    assert.equal(a.pending(there), true, `${there}`);
  }
  assert.equal(a.pending('session_1'), false);
  go();
  assert.equal(a.lands('local_b'), 'yours');
  assert.equal(a.unsure('local_b'), false);
  go();
  a.chosen(); // New, for one
  assert.equal(a.unsure('local_a'), false);
  go();
  a.go('local_a');
  assert.equal(a.unsure('local_b'), false);
});

test('a chat asked for before the one that must be seen is no choice of yours, however late it comes', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('local_c');
  a.go('session_1', { sure: true });
  t = 2000;
  assert.equal(a.lands('local_c'), 'between');
  t = 3300; // looked at again, still the same chat
  assert.equal(a.lands('local_c'), 'between');
  assert.equal(a.unsure('local_c'), true);
  t = 20e3;
  assert.equal(a.lands('local_c'), 'between');
  assert.equal(a.pending('local_c'), true);
  assert.equal(a.lands('local_d'), 'yours');
  assert.equal(a.unsure('local_d'), false);
});

test('nor does it become one when it first comes after all others would have been given up', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('local_c');
  t = 100;
  a.go('session_1', { sure: true });
  for (t of [10100, 60e3]) {
    assert.equal(a.lands('local_c'), 'between');
    assert.equal(a.unsure('local_c'), true);
  }
});

test('nor when you press the key of the one that must be seen again meanwhile', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('local_c');
  for (t of [100, 10100, 30e3]) a.go('session_1', { sure: true });
  a.go('session_2', { sure: true }); // another such one
  t = 44e3;
  assert.equal(a.lands('local_c'), 'between');
  assert.equal(a.unsure('local_c'), true);
  assert.equal(a.lands('local_d'), 'yours');
  a.go('session_1', { sure: true });
  t = 50e3;
  assert.equal(a.lands('local_c'), 'yours', 'that wait is over');
});

test('one asked for before the last one comes late when it lands after it, and is no choice of yours', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('session_c');
  t = 100;
  a.go('session_a');
  assert.equal(a.lands('session_a'), 'asked');
  assert.equal(a.lands('session_c'), 'late');
  assert.equal(a.lands('local_d'), 'yours');
  assert.equal(a.lands('session_c'), 'yours', 'back to it by yourself');
  a.go('session_c');
  a.go('session_a');
  a.lands('session_c');
  a.lands('session_a');
  assert.equal(a.lands('session_c'), 'yours', 'it came before the last one, so this is you');
});

test('when the last one never comes, the one before it is there as the pad\'s doing and not yours', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  a.go('session_c');
  t = 100;
  a.go('session_a');
  t = 200;
  assert.equal(a.lands('session_c'), 'between');
  t = 3200;
  assert.equal(a.lands('session_c'), 'late');
  assert.equal(a.lands('local_d'), 'yours');
});

test('chats that came and went between two looks are told, oldest first', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-open-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const say = id => fs.appendFileSync(path.join(dir, 'main.log'), `2026 [info] LocalSessions.setFocusedSession: sessionId=${id}\n`);
  say('local_old'); say('local_a');
  const chat = createOpenChat([dir]);
  assert.equal(chat.read(), 'local_a');
  assert.deepEqual(chat.passed(), [], 'not what was before the deck looked at all');
  say('local_b'); chat.read(); say('null'); say('local_c');
  assert.equal(chat.read(), 'local_c');
  assert.deepEqual(chat.passed(), ['local_b', null]);
  assert.deepEqual(chat.passed(), []);
});

test('such a chat is your choice again when you come back to it, press its key, or it was asked for long ago', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  const both = () => { a.go('local_b'); a.go('local_c'); a.go('session_1', { sure: true }); };
  both();
  assert.equal(a.lands('local_c'), 'between');
  assert.equal(a.lands('local_b'), 'between', 'asked for too');
  t += 4000;
  assert.equal(a.lands('local_c'), 'yours', 'it was there before');
  both();
  a.go('local_c');
  assert.equal(a.lands('local_c'), 'asked');
  a.go('local_b');
  a.go('local_c');
  assert.equal(a.lands('local_b'), 'between');
  assert.equal(a.lands('local_c'), 'asked');
  a.go('session_1', { sure: true });
  t += 4000;
  assert.equal(a.lands('local_b'), 'yours', 'it has been there already');
  a.go('local_b');
  a.go('local_c');
  t += 11e3;
  a.go('session_1', { sure: true });
  t += 4000;
  assert.equal(a.lands('local_c'), 'yours');
});

test('the app coming to the front is the pad\'s doing just after it asked for that chat, known to be there or not', () => {
  let t = 0;
  const a = createArrival({ now: () => t });
  assert.equal(a.asked('session_1'), false);
  a.go('session_1');
  assert.equal(a.pending(undefined), false);
  assert.equal(a.asked('session_1'), true);
  assert.equal(a.asked('session_2'), false);
  t = 3001;
  assert.equal(a.asked('session_1'), false);
});

test('a press on Approve or Reject while the chat on screen only has a question types nothing', () => {
  const q = { ...hook('local_a', 'input'), detail: 'Allow AskUserQuestion?' };
  for (const openChat of ['local_a', undefined]) {
    const k = deck({ ...both, hooks: [q], openChat });
    assert.deepEqual(k.press('approve'), ['alert'], `${openChat}`);
    assert.deepEqual(k.press('reject'), ['alert'], `${openChat}`);
    assert.deepEqual(k.press('stop'), ['stop', 'ok'], 'Stop is as before');
  }
  // A permission request beside it is what the press is for.
  const asks = [{ tool: 'AskUserQuestion' }, { tool: 'Bash' }];
  assert.deepEqual(deck({ ...both, hooks: [{ ...q, asks }], openChat: 'local_a' }).press('approve'), ['approve', 'ok']);
  // Nor may it land in the chat on screen while the question is in another.
  for (const openChat of ['local_b', null]) {
    assert.deepEqual(deck({ ...both, hooks: [q], openChat }).press('approve'), ['alert'], `${openChat} open`);
    assert.deepEqual(deck({ ...both, hooks: [q], openChat }).press('reject'), ['alert'], `${openChat} open`);
  }
});

test('on a claude rc session the keys still answer its question', () => {
  const s = { key: 'rc_x', cliSessionId: 'x', state: 'input' };
  const said = [];
  const q = { ...hook('local_a', 'input'), detail: 'AskUserQuestion' };
  const k = deck({ ...both, hooks: [q], openChat: 'local_a' }, { aimed: () => s, answer: (_, behavior) => said.push(behavior) });
  assert.deepEqual(k.press('approve'), []);
  assert.deepEqual(k.press('reject'), []);
  assert.deepEqual(said, ['allow', 'deny']);
});

test('a question of the Codex app is not a request either', () => {
  for (const detail of ['request_user_input', 'Allow request_user_input?']) {
    const k = deck({ records: [record({ id: 'c1' })], hooks: [{ key: 'c1', agent: 'codex', cwd: '/w/p', at: now - 1000, state: 'input', detail }] });
    assert.equal(k.on('approve'), false, detail);
    assert.equal(k.on('next'), true, detail);
    assert.deepEqual(k.press('approve'), ['alert'], detail);
  }
});

test('where reading stopped is the end of the last whole line, so a line half written is not passed over', () => {
  const l = log();
  assert.equal(l.where(), null, 'never read');
  const line = '2027-01-01 [info] LocalSessions.setFocusedSession: sessionId=local_a\n';
  l.add(line);
  l.add('2027-01-01 [info] LocalSessions.setFoc');
  assert.equal(l.read(), 'local_a');
  assert.deepEqual(l.where(), { file: l.file, ino: fs.statSync(l.file).ino, pos: line.length, mark: Buffer.from(line).toString('base64') });
  fs.rmSync(l.file);
  l.read();
  assert.equal(l.where(), null, 'the log is gone');
});
