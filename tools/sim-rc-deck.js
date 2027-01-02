// Runs the whole deck (src/main.js) with a made-up pad and no key sender, presses keys, and prints
// what two connected rc sessions and the key sender received. Started by test/rc-deck.test.js.
// The deck on a Mac, wherever this runs: nothing real is started below.
Object.defineProperty(process, 'platform', { value: 'darwin' });
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const cp = require('node:child_process');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

// It writes made-up sessions and settings, so never in the folder a real deck uses.
if (path.resolve(os.homedir()) === path.resolve(os.userInfo().homedir)) {
  console.error('set HOME to a temporary folder first');
  process.exit(1);
}

const typed = [];   // what would have been typed into the app in front
let cardMs = 0;     // how long a look at it takes
const cards = [];   // what was asked of the app's permission card
const CARD = { label: 'Permission request: Run rm old.txt', summary: 'Run rm old.txt', note: true, choices: [{ id: 'always', scope: 'lasting', name: 'Always allow' }, { id: 'auto', scope: 'session', name: 'Allow and switch to Auto' }] };
const windows = []; // the windows opened for "Other"
let watcher;
cp.spawn = (cmd, args) => {
  if (args.some(a => String(a).includes('ask-text'))) { // the window for "Other"
    const w = Object.assign(new EventEmitter(), { pid: 7000, stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {} });
    windows.push(w);
    return w;
  }
  const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {}, exitCode: null });
  p.stdin.on('data', d => String(d).split('\n').filter(Boolean).map(l => JSON.parse(l)).forEach(c => {
    if (c.op === 'card') { // the app's own permission card (app-card.js), made up
      cards.push([c.do, c.choice, c.name, c.label].filter(Boolean).join(' '));
      if (c.chat !== 'local_d' || !(c.until > Date.now()) || fs.statSync(c.log.file).size !== c.log.pos || fs.statSync(c.log.file).ino !== c.log.ino || !fs.readFileSync(c.request.file, 'utf8').includes(c.request.asks)) cards.push('not told which chat, or until when');
      if (c.do === 'read' && cardMs) { setTimeout(() => p.stdout.write(`card ${c.id} ${JSON.stringify(CARD)}\ndone ${c.id} ok\n`), cardMs); return; }
      if (c.do === 'read') p.stdout.write(`card ${c.id} ${JSON.stringify(CARD)}\n`);
    } else if (c.op !== 'fg') typed.push(c);
    if (c.id) p.stdout.write(`done ${c.id} ok\n`); // as the helper says once it has run
  }));
  if (args.some(a => String(a).includes('frontmost'))) watcher = p.stdout;
  return p;
};
cp.execFile = () => new EventEmitter();
// The made-up computer is set to English, whatever this one is set to.
const { execFileSync } = cp;
const system = { AppleLanguages: '( "en-US" )', AppleLocale: 'en_US' };
cp.execFileSync = (cmd, args, ...more) => (String(cmd).endsWith('defaults') ? system[args.at(-1)] || '' : execFileSync(cmd, args, ...more));
let pad;
const faces = [];
const strips = [];
class Deck extends EventEmitter {
  constructor() { super(); pad = this; this.keyCount = 15; this.keyPx = 112; }
  async open() {}
  close() {}
  setKeyImage(i, svg) { faces[i] = svg; }
  async setStripImage(i, svg) { strips[i] = svg; }
}
for (const m of ['setBrightness', 'clearKey', 'clearAll', 'wake', 'sleepPanel', 'shutdown']) Deck.prototype[m] = async () => {};
require('../src/device').Deck = Deck;
require('../src/device').isPresent = () => true;
require('../src/protocol').encodeImage = svg => svg;

const { DECK_DIR, LOCAL, CLAUDE_LOGS, CLAUDE_HOME } = require('../src/platform');
const STATE = path.join(DECK_DIR, 'state');
fs.mkdirSync(STATE, { recursive: true });
const write = (id, state, event = 'Stop') => fs.writeFileSync(path.join(STATE, `rc_${id}.json`), JSON.stringify({
  agent: 'claude', key: `rc_${id}`, linked: true, cliSessionId: id, pid: process.pid, cwd: `/w/${id}`, state, event, firstPrompt: `Task ${id}`, model: '', effort: 'high', at: Date.now(),
}));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const key = async n => { pad.emit('down', 'key', n - 1); await sleep(30); pad.emit('up', 'key', n - 1); await sleep(450); };
const got = { a: [], b: [] };
const line = (sock, m) => sock.write(JSON.stringify(m) + '\n');
function connect(first, on) {
  const s = net.connect(path.join(DECK_DIR, 'link.sock'));
  s.on('connect', () => line(s, first));
  s.on('error', () => {});
  s.on('data', d => String(d).split('\n').filter(Boolean).forEach(l => on(JSON.parse(l), s)));
  return s;
}
let idle = false; // the sessions have nothing to stop
const session = id => connect({ type: 'session', session: id }, (m, s) => {
  if (m.op === 'hello') return;
  got[id].push(m.op === 'command' ? `/${m.name} ${m.args || ''}`.trim() : m.op === 'prompt' ? m.text : m.op);
  const ok = !(idle && m.op === 'stop');
  line(s, { type: 'ack', session: id, id: m.id, ok, message: ok ? undefined : 'nothing is running', model: m.name === 'model' ? m.args : undefined });
});
const MARK = 'stroke="#ffffff" stroke-width="12"'; // the border of the session the keys act on
const marked = () => faces.flatMap((f, i) => (f && f.includes(MARK) ? [i + 1] : []));
const slotKey = id => faces.findIndex(f => f && (f.includes(`>Task ${id}<`) || f.includes(`>Chat ${id}<`))) + 1;
const state = id => JSON.parse(fs.readFileSync(path.join(STATE, `rc_${id}.json`), 'utf8')).state;

const dim = () => faces.flatMap((f, i) => (f && f.includes('fill="#000" opacity="0.6"') ? [i + 1] : []));
const has = (n, t) => faces[n - 1].includes(t);
// Lets a key go and waits for `there()`: how long the pad took to show it.
const timed = async (n, held, there) => {
  pad.emit('down', 'key', n - 1);
  await sleep(held);
  const t = performance.now();
  pad.emit('up', 'key', n - 1);
  while (!there() && performance.now() - t < 2000) await sleep(2);
  return performance.now() - t;
};
const logs = path.join(CLAUDE_LOGS, 'main.log');
fs.mkdirSync(CLAUDE_LOGS, { recursive: true });
const log8 = id => fs.appendFileSync(logs, `2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`);
const records = path.join(LOCAL, 'Claude', 'claude-code-sessions', 'account', 'org');
fs.mkdirSync(records, { recursive: true });
const chat = (id, lastFocusedAt) => { if (lastFocusedAt > 1) log8(`local_${id}`); return record(id, lastFocusedAt); };
const record = (id, lastFocusedAt) => fs.writeFileSync(path.join(records, `local_${id}.json`), JSON.stringify({
  sessionId: `local_${id}`, cliSessionId: id, title: `Chat ${id}`, cwd: `/w/${id}`, createdAt: Date.now(), lastActivityAt: Date.now(), lastFocusedAt,
}));
const chatState = (id, st, more = {}) => fs.writeFileSync(path.join(STATE, `local_${id}.json`), JSON.stringify({
  agent: 'claude', key: `local_${id}`, hostSessionId: `local_${id}`, cliSessionId: id, cwd: `/w/${id}`, entrypoint: 'claude-desktop', state: st, at: Date.now(), ...more,
}));
// The permission card of the Claude app, on its own: sim-rc-deck.js card.
async function appCard() {
  require('../src/main');
  await sleep(300);
  const front = { proc: 'Claude', title: '', bundle: 'com.anthropic.claudefordesktop' };
  watcher.write(`apps ${JSON.stringify({ names: ['Claude'], bundles: [front.bundle] })}\nfg ${JSON.stringify(front)}\n`);
  // A permission card in a chat of the app: held, Approve reads what the card offers, and Reject opens its note.
  chatState('d', 'idle');
  chat('d', 3);
  await sleep(1800);
  const out = { plain: !faces[7].includes('r="16"') };
  const asks = [{ tool: 'Bash', agent: '', call: 'c1', detail: 'Allow Bash?', at: 1 }]; // as the hook keeps them
  chatState('d', 'input', { detail: 'Allow Bash?', asks });
  await sleep(1800);
  out.badge = has(8, '>APPROVE<') && has(8, 'r="16"') && !dim().includes(8);
  const before = typed.length;
  await timed(9, 720, () => cards.length);
  await sleep(600);
  await timed(8, 720, () => has(3, 'FROM NOW ON'));
  out.page = has(1, 'rm old.txt') && has(2, '>Allow once<') && has(3, 'FROM NOW ON') && has(4, 'WHOLE SESSION');
  chatState('d', 'input', { detail: 'Claude needs your permission', asks }); // the reminder about the same card
  await sleep(1800);
  out.stays = has(3, 'FROM NOW ON');
  await key(4);
  out.closed = !has(3, 'FROM NOW ON');
  // The same command asked again is another request. Nothing is allowed while the card is being read.
  await timed(8, 720, () => has(3, 'FROM NOW ON'));
  chatState('d', 'input', { detail: 'Allow Bash?', asks: [{ ...asks[0], at: 2 }] });
  await sleep(1800);
  out.another = !has(3, 'FROM NOW ON');
  cardMs = 1500;
  await timed(8, 720, () => has(2, '>Allow once<'));
  await sleep(600);
  await key(2);
  out.waits = cards.at(-1) === 'read';
  await sleep(1800);
  out.still = cards.at(-1) === 'read' && has(3, 'FROM NOW ON');
  await key(2);
  // Reject on the page turns down the card that was read, without a shortcut.
  cardMs = 0;
  await sleep(1000);
  await timed(8, 720, () => has(3, 'FROM NOW ON'));
  await sleep(600);
  await key(9);
  out.sent = cards;
  out.typed = typed.length - before;
  return out;
}
const finish = out => process.stdout.write(`RESULT ${JSON.stringify(out)}\n`, () => process.exit(0));

(async () => {
  if (process.argv[2] === 'card') return finish(await appCard());
  write('a', 'stopped');
  write('b', 'working');
  require('../src/main');
  await sleep(300);
  watcher.write(`apps ${JSON.stringify({ names: [], bundles: [] })}\n`); // Claude Desktop is closed
  const front = (proc, bundle = '', pid = 1) => watcher.write(`fg ${JSON.stringify({ proc, title: '', bundle, pid })}\n`);
  const claudeFront = () => front('Claude', 'com.anthropic.claudefordesktop');
  claudeFront();
  const a = session('a');
  session('b');
  await sleep(1800);
  const out = {};
  out.english = faces[7].includes('>APPROVE<');
  await key(10); // Ship with two sessions and none chosen: goes to neither
  out.unaimed = [...got.a, ...got.b];
  typed.length = 0;
  await key(slotKey('b'));
  out.ringOnB = faces[slotKey('b') - 1].includes(MARK);
  await key(10);
  await key(13);
  await key(14);
  pad.emit('up', 'round', 1);
  await sleep(450);
  pad.emit('knob', -1);
  await sleep(1100);
  pad.emit('up', 'round', 0); // Voice
  await sleep(450);
  out.b = [...got.b];
  // Both wait; Approve must answer b's request.
  const answers = {};
  for (const id of ['a', 'b']) {
    write(id, 'input', 'PermissionRequest');
    connect({ type: 'permission', session: id, tool: 'Bash', summary: `run ${id}` }, m => { answers[id] = m.behavior; });
  }
  await sleep(1800);
  out.approveFace = faces[7].includes('run b') && !faces[7].includes('run a');
  await key(8);
  out.answers = { ...answers };
  out.states = [state('a'), state('b')];
  // Two requests of b. The first is withdrawn: Approve must not answer the second while the key still
  // shows the first, nor with a press that began on the first.
  write('b', 'input', 'PermissionRequest');
  const said = [];
  const ask = name => connect({ type: 'permission', session: 'b', tool: 'Bash', summary: `do ${name}` }, m => said.push(`${name} ${m.behavior}`));
  const shows = name => faces[7].includes(`do ${name}`);
  const one = ask('one');
  await sleep(100);
  ask('two');
  await sleep(1000);
  const put = Deck.prototype.setKeyImage;
  out.request = { first: shows('one') };
  Deck.prototype.setKeyImage = async () => false; // the pad does not get the new face
  one.destroy();
  await sleep(700);
  await key(8);
  out.request.unseen = [...said];
  Deck.prototype.setKeyImage = put;
  await sleep(1800);
  out.request.next = shows('two');
  const three = ask('three');
  await sleep(700);
  await key(8);
  out.request.seen = [...said];
  await sleep(1000);
  ask('four');
  await sleep(1000);
  pad.emit('down', 'key', 7); // on three, which goes before you let go
  three.destroy();
  await sleep(700);
  pad.emit('up', 'key', 7);
  await sleep(450);
  out.request.held = [...said];
  await key(8);
  out.request.last = [...said];
  await key(slotKey('a'));
  await sleep(500);
  await key(9);
  out.answersAfter = { ...answers };
  // Approve held on a request of the session the keys drive: its other choices, and one press sends one.
  const allowed = [];
  write('a', 'input', 'PermissionRequest');
  connect({ type: 'permission', session: 'a', tool: 'Bash', summary: 'rm made.txt', choices: [{ id: 'always', scope: 'acceptEdits', detail: '' }, { id: 'auto', scope: 'session', detail: '' }] }, m => allowed.push(m));
  await sleep(1300);
  const shown = await timed(8, 720, () => faces[2].includes('ACCEPT EDITS'));
  out.allow = { page: faces[0].includes('rm made.txt') && faces[1].includes('>Allow once<') && faces[3].includes('WHOLE SESSION') && faces[7].includes('>APPROVE<'), lit: [1, 2, 3, 4, 8, 9].every(n => !dim().includes(n)) };
  await sleep(700);
  const closed = await timed(4, 30, () => !faces[2].includes('ACCEPT EDITS'));
  await sleep(100);
  out.allow.sent = allowed;
  out.allow.ms = [Math.round(shown), Math.round(closed)];
  // Reject held: the window for a note, and using it rejects.
  write('a', 'input', 'PermissionRequest');
  connect({ type: 'permission', session: 'a', tool: 'Bash', summary: 'rm it', choices: [] }, m => allowed.push(m));
  await sleep(1300);
  await timed(9, 720, () => windows.length === 1);
  windows[0].stdout.end(JSON.stringify({ text: 'Use the Trash' }));
  await sleep(50);
  windows[0].emit('close', 0);
  await sleep(1300); // and the last press's flash is over
  // A question to the session the keys drive: nothing but Approve and Reject changes until Answer.
  const wait = async () => { await sleep(800); };
  const before = faces.slice(0, 6);
  const effortsBefore = got.a.length;
  const questions = [{ question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'Lint', description: '' }, { label: 'Types', description: '' }] }];
  const answered = [];
  write('a', 'input', 'PermissionRequest');
  connect({ type: 'permission', session: 'a', tool: 'AskUserQuestion', summary: 'Which checks?', questions }, m => answered.push(m));
  await wait();
  // The session keys, but for the glow of a working one and the key of the one that asks.
  const still = svg => svg.replace(/stop-opacity="[^"]*"|opacity="[^"]*"/g, '');
  out.question = {
    answer: has(8, '>Answer<') && !has(8, '#16a34a'), skip: has(9, '>SKIP<') && !has(9, '#dc2626'), says: has(slotKey('a'), '>question<'),
    sessionsStay: before.every((f, i) => i === slotKey('a') - 1 || still(f) === still(faces[i])),
  };
  await key(8);
  await wait();
  out.question.page = has(1, 'Which checks?') && has(2, '>Lint<') && has(3, '>Types<') && has(4, '>Other<');
  await key(2);
  pad.emit('knob', 1);
  await key(4);
  front('osascript', '', windows[1].pid); // the window comes up, over the app that was in front
  windows[1].stdout.end(JSON.stringify({ text: 'A smoke test' }));
  await sleep(50);
  windows[1].emit('close', 0);
  claudeFront(); // the system brings it back
  await sleep(100);
  out.question.send = has(8, '>SEND 2<') && has(8, '#16a34a');
  await key(8);
  await wait();
  out.question.answered = answered;
  out.question.closed = has(8, '>APPROVE<') && !has(2, '>Lint<');
  out.question.nothingElseSent = got.a.length === effortsBefore;
  pad.emit('knob', -1); // still waiting to apply when its session ends
  a.destroy(); // a ends; b is the only one left, and Claude Desktop is closed
  await sleep(300);
  await key(10);
  await sleep(500);
  out.effortsOnB = got.b.filter(c => c.startsWith('/effort')).length;
  out.aOnly = got.a;
  out.bLast = got.b.at(-1);
  // Nothing to stop, and no dictation in an rc session: the screen above the round button says so.
  write('b', 'stopped');
  await sleep(1800);
  out.refused = [];
  idle = true;
  for (const i of [0, 1]) {
    pad.emit('down', 'round', i); await sleep(30); pad.emit('up', 'round', i);
    for (const end = Date.now() + 1000; !/fill="#ef4444" opacity="0.28"/.test(strips[i]) && Date.now() < end;) await sleep(5);
    out.refused.push(/fill="#ef4444" opacity="0.28"/.test(strips[i]));
    await sleep(700);
  }
  idle = false;
  // A request makes way for another that looks the same: no answer until the pad has shown a change.
  write('b', 'input', 'PermissionRequest');
  const first = ask('same');
  await sleep(1200);
  const had = said.length;
  const looked = faces[7];
  out.same = { shown: shows('same') };
  const putAll = Deck.prototype.setKeyImage;
  Deck.prototype.setKeyImage = async () => false;
  first.destroy();
  ask('same');
  await sleep(1200);
  await key(8);
  out.same.unseen = said.slice(had);
  const seen = new Set();
  Deck.prototype.setKeyImage = function (i, svg) { if (i === 7) seen.add(svg); return putAll.call(this, i, svg); };
  await sleep(1500);
  out.same.changed = seen.size > 1 && faces[7] === looked;
  await key(8);
  out.same.answered = said.slice(had);
  // Three in a row: the third comes while the key still says that the second one is new.
  write('b', 'input', 'PermissionRequest');
  const x = ask('again');
  await sleep(1200);
  const before3 = said.length;
  x.destroy();
  const y = ask('again');
  for (const end = Date.now() + 1000; !faces[7].includes('opacity="0.28"') && Date.now() < end;) await sleep(5);
  Deck.prototype.setKeyImage = async () => false;
  y.destroy();
  ask('again');
  await sleep(1200);
  await key(8);
  out.same.third = said.slice(before3);
  Deck.prototype.setKeyImage = putAll;
  await sleep(1500);
  await key(8);
  out.same.thirdAfter = said.slice(before3);
  Deck.prototype.setKeyImage = putAll;
  watcher.write(`apps ${JSON.stringify({ names: ['Claude'], bundles: ['com.anthropic.claudefordesktop'] })}\n`);
  await sleep(300);
  out.typedWhileAimed = typed.length;
  const n = got.b.length;
  await key(10); // Claude Desktop is open again: Ship is typed there, as before
  out.desktop = { typed: typed.length > 0, b: got.b.length - n };
  // b runs under a claude.ai session id, so the app can show it. The app has not said yet what it
  // shows: b, just chosen, keeps the keys when the app comes to the front for it.
  const live = path.join(CLAUDE_HOME, 'sessions');
  const showsInApp = (on, id = 'b') => {
    const file = path.join(live, `${id === 'b' ? 1 : 2}.json`);
    fs.mkdirSync(live, { recursive: true });
    if (on) fs.writeFileSync(file, JSON.stringify({
      pid: process.pid, sessionId: id, bridgeSessionId: `session_01${id.toUpperCase()}`, entrypoint: 'sdk-cli', name: `Task ${id}`, cwd: `/w/${id}`, startedAt: 1, status: 'idle',
    })); else fs.rmSync(file);
  };
  const appFront = async name => { watcher.write(`fg ${JSON.stringify({ proc: name, path: `/Applications/${name}.app` })}\n`); await sleep(100); };
  showsInApp(true);
  write('b', 'idle');
  await appFront('Finder');
  await sleep(1800);
  await key(slotKey('b'));
  await appFront('Claude');
  const sentTo = got.b.length;
  await key(10);
  out.unknownChat = got.b.length > sentTo ? 'b' : 'app';
  // a is not connected, so its key could only ask the app to show it. The app does not say what it
  // shows, so there would be no telling whether the keys act on a or on the chat that was there.
  showsInApp(true, 'a');
  write('a', 'idle');
  await sleep(1800);
  typed.length = 0;
  const bBefore = got.b.length;
  pad.emit('down', 'key', slotKey('a') - 1); await sleep(30); pad.emit('up', 'key', slotKey('a') - 1);
  await sleep(100);
  out.unreached = { no: faces[slotKey('a') - 1].includes('opacity="0.28"') };
  await sleep(400);
  await key(8);
  await key(10);
  out.unreached.typed = typed.map(c => c.url || c.op);
  out.unreached.b = got.b.length - bBefore; // Ship: b still has the keys
  showsInApp(false, 'a');
  showsInApp(false);
  await sleep(1800);
  // Aimed at b with Claude Desktop in front: a chat opened there takes the keys back; the log line of
  // a chat this pad opened just before does not.
  const opened = async id => { fs.appendFileSync(logs, `2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`); await sleep(700); };
  const ship = async () => { const m = got.b.length; await key(10); return got.b.length > m ? 'b' : 'app'; };
  fs.writeFileSync(path.join(STATE, 'local_c.json'), JSON.stringify({
    agent: 'claude', key: 'local_c', hostSessionId: 'local_c', cliSessionId: 'c', cwd: '/w/c', entrypoint: 'claude-desktop', state: 'stopped', firstPrompt: 'Task c', at: Date.now(),
  }));
  await sleep(1800);
  out.follow = [];
  await key(slotKey('b'));
  out.follow.push(await ship());
  await opened('local_d');
  out.follow.push(await ship());
  await key(slotKey('c'));
  await key(slotKey('b'));
  await opened('local_c');
  out.follow.push(await ship());
  out.markStays = { keys: marked(), b: slotKey('b') };
  await opened('session_01X'); // a chat that runs elsewhere is a chat on screen too
  out.markElsewhere = marked();
  out.follow.push(await ship());
  // c has a card and is on screen; you open another chat and press before the deck has looked again.
  fs.writeFileSync(path.join(STATE, 'local_c.json'), JSON.stringify({
    agent: 'claude', key: 'local_c', hostSessionId: 'local_c', cliSessionId: 'c', cwd: '/w/c', entrypoint: 'claude-desktop', state: 'input', firstPrompt: 'Task c', at: Date.now(),
  }));
  await opened('local_c');
  await sleep(1600);
  out.markOnC = { keys: marked(), c: slotKey('c') };
  // A request of c makes way for another that looks the same: no Approve until the pad has shown a change.
  const asksC = () => fs.writeFileSync(path.join(STATE, 'local_c.json'), JSON.stringify({
    agent: 'claude', key: 'local_c', hostSessionId: 'local_c', cliSessionId: 'c', cwd: '/w/c', entrypoint: 'claude-desktop', state: 'input', event: 'PermissionRequest', detail: 'Allow Bash?', firstPrompt: 'Task c', at: Date.now(),
  }));
  asksC();
  await sleep(1800);
  const keysOn = Deck.prototype.setKeyImage;
  const stripsOn = Deck.prototype.setStripImage;
  let typedC = typed.length;
  Deck.prototype.setKeyImage = async () => false;
  asksC();
  await sleep(1800);
  await key(8);
  out.local = { unseen: typed.length - typedC };
  Deck.prototype.setKeyImage = keysOn;
  await sleep(1500);
  await key(8);
  out.local.seen = typed.length > typedC;
  asksC();
  await sleep(1800);
  // The layout turns a round button into another: it waits for its name on the strip.
  const cfg8 = path.join(DECK_DIR, 'config.json');
  const had8 = fs.existsSync(cfg8) ? fs.readFileSync(cfg8, 'utf8') : '{}';
  const press1 = async () => { const m = typed.length; pad.emit('down', 'round', 0); await sleep(30); pad.emit('up', 'round', 0); await sleep(600); return typed.length > m; };
  Deck.prototype.setStripImage = async () => false;
  fs.writeFileSync(cfg8, JSON.stringify({ ...JSON.parse(had8), layout: { version: 1, controls: { round1: { single: 'ship' } } } }));
  await sleep(1800);
  out.round = { unseen: await press1() };
  Deck.prototype.setStripImage = stripsOn;
  await sleep(1500);
  out.round.seen = await press1();
  // Approve on a turn of the knob answers only the request its strip stands for.
  fs.writeFileSync(cfg8, JSON.stringify({ ...JSON.parse(had8), layout: { version: 1, controls: { knob: { right: 'approve' } } } }));
  await sleep(1800);
  const turn = async () => { const m = typed.length; pad.emit('knob', 1); await sleep(300); return typed.length > m; };
  Deck.prototype.setStripImage = async () => false;
  asksC();
  await sleep(1800);
  out.turn = { unseen: await turn() };
  Deck.prototype.setStripImage = stripsOn;
  await sleep(1500);
  out.turn.seen = await turn();
  asksC();
  fs.writeFileSync(cfg8, had8);
  await sleep(1800);
  const press8 = () => { const m = typed.length; pad.emit('down', 'key', 7); pad.emit('up', 'key', 7); return typed.length - m; };
  let m = typed.length;
  press8(); await sleep(50);
  out.onScreen = typed.length > m;
  await sleep(400);
  // Voice held down, let go while the deck stands still: what was said is not sent.
  const words = typed.length;
  const logged = () => fs.readFileSync(path.join(DECK_DIR, 'deck.log'), 'utf8');
  const was = logged().length;
  pad.emit('down', 'round', 0);
  await sleep(300);
  for (const end = Date.now() + 1500; Date.now() < end;);
  pad.emit('up', 'round', 0);
  await sleep(1400);
  out.frozenVoice = { sent: typed.slice(words).some(t => t.enter || /ENTER/.test(t.keys)), log: logged().slice(was).split('\n').map(l => l.slice(27)).filter(l => /^voice/.test(l)) };
  await sleep(400);
  m = typed.length;
  log8('local_d'); press8(); await sleep(50);
  out.justLeft = typed.length > m;
  // The same with the keys on b: the press goes neither to b nor to the chat that took over.
  await sleep(1800);
  await key(slotKey('b'));
  const sent = got.b.length;
  m = typed.length;
  log8('local_e'); pad.emit('down', 'key', 9); pad.emit('up', 'key', 9); await sleep(250);
  out.afterLeavingB = { b: got.b.length - sent, app: typed.length - m };
  // No chat open and no rc session chosen: what acts on a chat is dim, the rest is not.
  await opened('null');
  await sleep(1200);
  out.nothingOpen = { dim: dim(), marked: marked() };
  // A question in a chat of the Claude app: on the keys while that chat is the one on screen.
  chat('c', 2); chat('d', 1);
  chatState('d', 'input');
  const inApp = [];
  connect({ type: 'permission', session: 'd', chat: 'local_d', tool: 'AskUserQuestion', summary: 'Which?', questions: [
    { question: 'Which?', header: 'Which', multiSelect: false, options: [{ label: 'This', description: '' }, { label: 'That', description: '' }] }] }, m => inApp.push(m));
  await sleep(1800);
  const typedBefore = typed.length;
  const chatKey = id => faces.find(f => f && f.includes(`>Chat ${id}<`)) || '';
  out.app = { elsewhere: !has(8, '>Answer<') && !has(9, '>SKIP<'), says: chatKey('d').includes('>question<') };
  chat('d', 3);
  await sleep(1800);
  const answerLit = ![8, 9].some(n => dim().includes(n));
  out.app.answer = has(8, '>Answer<') && has(8, '>Chat d<') && has(9, '>SKIP<');
  await key(8);
  await wait();
  await key(3); // That
  out.app.lit = answerLit && [1, 2, 3, 4, 8, 9].every(n => !dim().includes(n));
  out.app.page = has(2, '>This<') && has(3, '>That<') && has(8, '>SEND<');
  chat('c', 4); // you go to another chat in the app, and come back
  await sleep(1800);
  out.app.left = !has(8, '>SEND<') && !has(3, '>That<') && !has(8, '>Answer<');
  chat('d', 5);
  await sleep(1800);
  // The pad opens c, and the app is not there yet: d's question is not for the keys any more.
  await key(faces.findIndex(f => f && f.includes('>Chat c<')) + 1);
  await wait();
  out.app.leaving = !has(8, '>Answer<') && !has(9, '>SKIP<');
  await sleep(4500); // it never came: d is still the chat on screen
  out.app.stayed = has(8, '>Answer<');
  typed.length = typedBefore; // the link that opens c
  await key(8);
  await wait();
  // You go to another chat and Send is pressed before the deck has looked again.
  log8('local_c'); pad.emit('down', 'key', 7); pad.emit('up', 'key', 7);
  await sleep(600);
  out.app.switched = inApp.length;
  chat('d', 6);
  await sleep(1800);
  await key(8);
  await wait();
  await key(8);
  await wait();
  out.app.answered = inApp;
  out.app.closed = has(8, '>APPROVE<');
  out.app.typed = typed.length - typedBefore;
  // Set to keep them off the pad, a chat's question shows on no key.
  const config = path.join(DECK_DIR, 'config.json');
  const settings = fs.existsSync(config) ? JSON.parse(fs.readFileSync(config, 'utf8')) : {};
  const set = desktopQuestions => fs.writeFileSync(config, JSON.stringify({ ...settings, desktopQuestions }));
  set(false);
  chatState('d', 'input');
  let hungUp = false;
  const again2 = []; // what its question was answered with
  const again = () => connect({ type: 'permission', session: 'd', chat: 'local_d', tool: 'AskUserQuestion', summary: 'Which?', questions }, m => again2.push(m));
  again().on('close', () => { hungUp = true; });
  await sleep(1800);
  out.app.hungUp = hungUp;
  out.app.off = !has(8, '>Answer<') && !has(9, '>SKIP<') && !!chatKey('d') && !chatKey('d').includes('>question<');
  set(true);
  const asked = again();
  await sleep(1800);
  out.app.onAgain = has(8, '>Answer<') && chatKey('d').includes('>question<');
  // The app's log contradicts itself, so there is no telling which chat is open: the question waits.
  fs.appendFileSync(logs, '2026-12-31 22:00:00 [info] [CCD] LocalSessions.sendMessage: sessionId=local_zz\n');
  await sleep(1800);
  out.app.noTelling = !has(8, '>Answer<') && !has(9, '>SKIP<') && chatKey('d').includes('>question<');
  log8('local_d');
  await sleep(1800);
  out.app.toldAgain = has(8, '>Answer<');
  // The log goes away with the choices open and one ticked: Send, in the same moment, goes nowhere.
  await key(8);
  await wait();
  await key(3);
  const given = again2.length;
  fs.renameSync(logs, `${logs}.away`);
  pad.emit('down', 'key', 7); pad.emit('up', 'key', 7);
  await sleep(600);
  out.app.noLog = again2.length - given;
  out.app.noLogFace = !has(8, '>SEND<') && !has(8, '>Answer<');
  fs.renameSync(`${logs}.away`, logs);
  await sleep(1800);
  // The log is written anew with another chat named in its middle, which the quick look does not see: Send
  // goes nowhere, and the keys leave the question.
  const other = '2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=local_c\n';
  const end = `2026-12-31 22:00:00 [info] ${'the same '.repeat(40)}\n`;
  const upTo = fs.readFileSync(logs, 'utf8');
  fs.appendFileSync(logs, `${'x'.repeat(other.length - 1)}\n${end}`);
  await sleep(700);
  await key(8); // the choice made before is still ticked
  await wait();
  out.app.beforeRewrite = has(8, '>SEND 1<');
  fs.writeFileSync(logs, upTo + other + end);
  await key(8);
  await wait();
  out.app.rewritten = again2.length - given;
  await sleep(600);
  out.app.rewrittenFace = !has(8, '>SEND 1<') && !has(8, '>Answer<');
  log8('local_d');
  await sleep(1800);
  // Answered in the app just before the press: what was Answer is Approve now, and must not type that.
  chatState('d', 'input');
  await sleep(1200);
  asked.destroy();
  await sleep(100);
  const lately = typed.length;
  out.app.turned = has(8, '>APPROVE<');
  press8();
  await sleep(600);
  out.app.late = typed.length - lately;
  press8();
  await sleep(600);
  out.app.later = typed.length > lately;
  // b runs under a claude.ai session id, so the app can show it: its key also opens it there, and the
  // keys stay on b when the app comes to the front with it.
  await opened('local_c');
  showsInApp(true);
  write('b', 'idle');
  await appFront('Finder');
  await sleep(1800);
  typed.length = 0;
  await key(slotKey('b'));
  out.inApp = { sent: typed.map(c => c.url || c.op) };
  await appFront('Claude');
  out.inApp.onTheWay = await ship();
  await opened('session_01B');
  out.inApp.there = await ship();
  await appFront('Finder');
  await appFront('Claude'); // back in the app, which still shows b
  out.inApp.back = await ship();
  await opened('local_d');
  out.inApp.left = await ship();
  await opened('session_01B'); // opened in the app, not from the pad
  out.inApp.byHand = await ship();
  await opened('null'); // to a page with no chat, such as a project's
  out.inApp.gone = await ship();
  await key(slotKey('c')); // two keys in a row: the app shows both, and the last one counts
  await key(slotKey('b'));
  await opened('local_c');
  await opened('session_01B');
  out.inApp.second = await ship();
  await key(slotKey('b')); // the other way round: b comes up first, then the chat pressed after it
  await key(slotKey('c'));
  await opened('session_01B');
  await opened('local_c');
  out.inApp.chatLast = await ship();
  await key(slotKey('c')); // and the wrong way round: c comes up after b, which was pressed last
  await key(slotKey('b'));
  await opened('session_01B');
  await opened('local_c');
  out.inApp.late = await ship();
  await opened('local_d');
  await key(slotKey('c')); // here c was there for a moment only, and then you go back to it yourself
  await key(slotKey('b'));
  const at = id => `2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`;
  fs.appendFileSync(logs, at('local_c') + at('session_01B'));
  await sleep(700);
  await opened('local_c');
  out.inApp.missed = await ship();
  await opened('local_d');
  await key(slotKey('c')); // c comes, and b, pressed last, never does
  await key(slotKey('b'));
  await opened('local_c');
  await sleep(3600);
  out.inApp.never = await ship();
  const hadTyped = typed.length;
  connect({ type: 'permission', session: 'b', tool: 'Bash', summary: 'ls' }, m => { out.inApp.neverApprove = m.behavior === 'allow' && typed.length === hadTyped ? 'b' : 'app'; });
  await sleep(1000);
  await key(8);
  await opened('local_d');
  await key(slotKey('c')); // c never comes, and b is where you went instead
  await opened('session_01B');
  await sleep(3000);
  out.inApp.instead = await ship();
  // a is not connected, so its key only asks the app to show it, and this time the app does not go.
  // Nothing may reach the chat still there, which has a request, until you choose one yourself.
  const local = path.join(STATE, 'local_c.json');
  const asks = () => fs.writeFileSync(local, JSON.stringify({
    agent: 'claude', key: 'local_c', hostSessionId: 'local_c', cliSessionId: 'c', cwd: '/w/c', entrypoint: 'claude-desktop', state: 'input', event: 'PermissionRequest', detail: 'Allow Bash?', firstPrompt: 'Task c', at: Date.now(),
  }));
  showsInApp(true, 'a');
  write('a', 'idle');
  asks();
  await opened('local_c');
  await sleep(1800);
  await key(slotKey('b'));
  await opened('session_01B');
  await opened('local_c');
  typed.length = 0;
  const toB = got.b.length;
  await key(slotKey('a'));
  await appFront('Claude');
  for (const ms of [3200, 0]) { // at once, and when the app has had its time
    for (const n of [8, 9, 10, 13, 14]) await key(n);
    pad.emit('knob', 1);
    await sleep(1200);
    pad.emit('up', 'round', 0);
    await sleep(ms);
  }
  out.ignored = { typed: typed.map(c => c.url || c.op), b: got.b.length - toB, dim: dim() };
  typed.length = 0;
  await opened('local_d');
  await opened('local_c'); // you go there yourself
  asks();
  await sleep(1800);
  await key(8);
  out.ignored.yours = typed.length > 0;
  // c was asked for just before a and comes late: that is the pad's doing, not you choosing c.
  await opened('local_d');
  asks();
  await sleep(1800);
  await key(slotKey('c'));
  await key(slotKey('a'));
  await opened('local_c');
  await sleep(3600);
  typed.length = 0;
  await key(8);
  await key(10);
  out.ignored.late = typed.map(c => c.url || c.op);
  showsInApp(false, 'a');
  await sleep(1800);
  // With the app closed the key only turns the keys to b: it must not start the app.
  watcher.write(`apps ${JSON.stringify({ names: [], bundles: [] })}\n`);
  await sleep(300);
  typed.length = 0;
  await key(slotKey('b'));
  out.inApp.closed = typed.map(c => c.url || c.op);
  finish(out);
})();
