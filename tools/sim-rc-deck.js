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
let watcher;
cp.spawn = (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {}, exitCode: null });
  p.stdin.on('data', d => {
    const cmds = String(d).split('\n').filter(Boolean).map(l => JSON.parse(l));
    typed.push(...cmds.filter(c => c.op !== 'fg'));
    for (const c of cmds) if (c.id) p.stdout.write(`done ${c.id} ok\n`); // as the helper says once it has run
  });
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

const { DECK_DIR, CLAUDE_LOGS } = require('../src/platform');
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
const slotKey = id => faces.findIndex(f => f && f.includes(`>Task ${id}<`)) + 1;
const state = id => JSON.parse(fs.readFileSync(path.join(STATE, `rc_${id}.json`), 'utf8')).state;

(async () => {
  write('a', 'stopped');
  write('b', 'working');
  require('../src/main');
  await sleep(300);
  watcher.write(`apps ${JSON.stringify({ names: [], bundles: [] })}\n`); // Claude Desktop is closed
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
  // Aimed at b with Claude Desktop in front: a chat opened there takes the keys back; the log line of
  // a chat this pad opened just before does not.
  const logs = path.join(CLAUDE_LOGS, 'main.log');
  fs.mkdirSync(CLAUDE_LOGS, { recursive: true });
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
  const press8 = () => { const m = typed.length; pad.emit('down', 'key', 7); pad.emit('up', 'key', 7); return typed.length - m; };
  const log8 = id => fs.appendFileSync(logs, `2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`);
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
  const dim = () => faces.flatMap((f, i) => (f && f.includes('fill="#000" opacity="0.6"') ? [i + 1] : []));
  await opened('null');
  await sleep(1200);
  out.nothingOpen = { dim: dim(), marked: marked() };
  process.stdout.write(`RESULT ${JSON.stringify(out)}\n`, () => process.exit(0));
})();
