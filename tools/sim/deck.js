// The simulator's inside, started by index.js: src/main.js as it runs on a Mac, with everything outside
// it made up. Real are the driver, the bytes, the drawing and the timing.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

// It writes made-up sessions and settings, so only ever in the folder made for it.
if (!process.env.DECK_SIM || os.homedir() !== process.env.DECK_SIM || os.homedir() === os.userInfo().homedir) {
  console.error('started by tools/sim/index.js only');
  process.exit(1);
}
const SRC = path.join(__dirname, '..', '..', 'src');
const say = m => { if (process.connected) process.send(m); };

const { Resvg } = require('@resvg/resvg-js'); // this computer's own, so before the next line
const mac = process.platform === 'darwin';
Object.defineProperty(process, 'platform', { value: 'darwin' });
const platform = require(path.join(SRC, 'platform'));
if (!mac) {
  // The nearest there is to the Mac's font, named, because going through all of them takes seconds.
  const dir = '/usr/share/fonts/truetype/liberation';
  const found = ['Regular', 'Bold'].map(w => `${dir}/LiberationSans-${w}.ttf`).filter(f => fs.existsSync(f));
  if (found.length) { platform.FONT_FILES.splice(0, Infinity, ...found); platform.FONT_FAMILY = 'Liberation Sans'; }
}

// ---------- the pad ----------
const { N1, CabledN1, fakeHid } = require('./n1');
const hid = require.resolve('node-hid');
// DECK_SIM_PAD: the module that reaches the real pad; without it there is none (index.js).
const real = process.env.DECK_SIM_PAD;
const n1 = real ? new CabledN1(require(real)) : new N1();
require.cache[hid] = { id: hid, filename: hid, loaded: true, exports: fakeHid(n1) };
const SLOT_IDS = Array.from({ length: 18 }, (_, i) => (i < 15 ? `key${i + 1}` : `strip${i - 14}`));

// Which drawing a picture on the pad was made from: the words are easier to read there.
const protocol = require(path.join(SRC, 'protocol'));
const digest = b => crypto.createHash('sha1').update(b).digest('base64');
const drawings = new Map();
const { encodeImage } = protocol;
protocol.encodeImage = (svg, px) => {
  const image = encodeImage(svg, px);
  drawings.set(digest(image), svg);
  if (drawings.size > 2000) drawings.delete(drawings.keys().next().value);
  return image;
};
if (real) {
  const { withSign } = require('./test-sign');
  const { writeStripImage } = protocol;
  const R = require(path.join(SRC, 'render'));
  protocol.writeStripImage = (dev, i, image) => {
    const svg = drawings.get(digest(image));
    if (!svg) return writeStripImage(dev, i, image);
    const size = R.keySize(); // the deck may be about to draw at another
    const signed = encodeImage(withSign(svg, i), protocol.stripPx);
    R.setKeySize(size);
    drawings.set(digest(signed), svg);
    return writeStripImage(dev, i, signed);
  };
}
const drawingOn = slot => { const b = n1.screen(slot); return b ? drawings.get(digest(b)) || 'spoiled' : ''; };
n1.on('screens', slots => slots.forEach(s => say({ face: SLOT_IDS[s - 1], svg: drawingOn(s) })));

// ---------- everything the deck starts ----------
const started = {}; // the helper of each kind: { stdout, lines }
function line(kind, text) { if (started[kind]) started[kind].stdout.write(`${text}\n`); }
let typing = Promise.resolve();
let looking = Promise.resolve();
let asking = null; // the window for your own words (ask-text.js), while it is open: { shut(text) }
function wordsWindow() {
  const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1 });
  const me = { shut(text) {
    if (asking !== me) return;
    asking = null;
    say({ asking: null });
    p.stdout.write(JSON.stringify({ text }));
    setImmediate(() => p.emit('close', 0));
  } };
  p.kill = () => me.shut(null);
  let told = '';
  p.stdin.on('data', d => { told += d; });
  p.stdin.on('end', () => { asking = me; say({ asking: JSON.parse(told) }); });
  return p;
}
const TAKES = {
  keys(l) {
    const { id, ...cmd } = JSON.parse(l);
    if (cmd.op === 'fg') return;
    // Beside the keys, as in sendkeys-mac.js. It takes a while to look at a window.
    if (cmd.op === 'card') {
      looking = looking.then(async () => {
        await new Promise(r => setTimeout(r, 300));
        say({ sent: cmd });
        const said = apps.card(cmd);
        line('keys', said.startsWith('{') ? `card ${id} ${said}` : said);
        line('keys', `done ${id} ${said.startsWith('err') ? 'err' : 'ok'}`);
      });
      return;
    }
    // One at a time, as the real one; it takes a while over a link (sendkeys-mac.js).
    typing = typing.then(async () => {
      if (cmd.op === 'after') { line('keys', `done ${id} ok`); return; }
      say({ sent: cmd });
      apps.take(cmd);
      if (cmd.op === 'open' && setup.openMs) await new Promise(r => setTimeout(r, setup.openMs));
      line('keys', `ok ${cmd.op}`);
      if (id) line('keys', `done ${id} ok`);
    });
  },
  menu(l) {
    if (l.startsWith('pad ')) say({ window: JSON.parse(l.slice(4)) });
    if (l.startsWith('menu ')) say({ menu: JSON.parse(l.slice(5)) });
  },
};
const { spawn } = cp;
cp.spawn = (cmd, args, opts) => {
  // The deck's own process for a picture (pictures.js) reaches nothing outside: the real one.
  if (String(args[0]).endsWith('pictures.js')) return spawn(cmd, args, opts);
  if (args.some(a => String(a).includes('ask-text'))) return wordsWindow();
  const kind = String(cmd).endsWith('DeckMenu') ? 'menu' : args.some(a => String(a).includes('frontmost')) ? 'front' : 'keys';
  const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, kill() {} });
  let buf = '';
  p.stdin.on('data', d => {
    buf += d;
    const lines = buf.split('\n');
    buf = lines.pop();
    if (TAKES[kind]) lines.filter(Boolean).forEach(TAKES[kind]);
  });
  started[kind] = p;
  if (kind === 'front') setImmediate(() => { apps.running(); apps.bring(setup.front); });
  return p;
};
cp.execFile = (cmd, args, opts, cb = opts) => {
  // A compiler leaves a file behind, which the deck looks for.
  if (String(cmd).endsWith('swiftc')) fs.writeFileSync(args[args.indexOf('-o') + 1], '');
  if (typeof cb === 'function') setImmediate(cb, null, '', '');
  return new EventEmitter();
};
cp.execFileSync = () => '';

// ---------- the apps ----------
const { DECK_DIR, CLAUDE_LOGS, CLAUDE_HOME, ROAMING } = platform;
const { createApps } = require('./apps');
const apps = createApps({
  dirs: { deck: DECK_DIR, state: path.join(DECK_DIR, 'state'), records: path.join(ROAMING, 'Claude', 'claude-code-sessions', 'account', 'org'), logs: CLAUDE_LOGS, live: path.join(CLAUDE_HOME, 'sessions') },
  watch: l => line('front', l),
  changed: all => say({ apps: all }),
});
const CONFIG = path.join(DECK_DIR, 'config.json');
let config = {};
let setup = { front: 'claude' };

// The log goes to the simulator too. The deck writes it with appendFileSync.
const { appendFileSync } = fs;
fs.appendFileSync = (file, data, ...rest) => {
  if (String(file).endsWith('deck.log')) say({ log: String(data).trimEnd() });
  return appendFileSync(file, data, ...rest);
};

const DO = {
  start(s) {
    setup = s;
    fs.mkdirSync(DECK_DIR, { recursive: true });
    for (const [name, data] of Object.entries(s.files)) fs.writeFileSync(path.join(DECK_DIR, name), data);
    DO.config({ language: 'en', region: 'US', ...s.config });
    apps.show(s.open);
    for (const { id, ...rest } of s.sessions) apps.set(id, rest);
    require(path.join(SRC, 'main'));
  },
  config(changes) { config = { ...config, ...changes }; fs.writeFileSync(CONFIG, JSON.stringify(config)); },
  down: id => n1.down(id),
  up: id => n1.up(id),
  turn: by => n1.turn(by),
  unplug() { n1.unplug(); SLOT_IDS.forEach(id => say({ face: id, svg: '' })); },
  plug: () => n1.plug(),
  faults: () => n1.faults,
  image: id => (n1.screen(SLOT_IDS.indexOf(id) + 1) || Buffer.alloc(0)).toString('base64'),
  picture(width) {
    const { padSvg } = require(path.join(SRC, 'virtual-pad', 'drawing'));
    const faces = {};
    SLOT_IDS.forEach((id, i) => {
      const svg = drawingOn(i + 1);
      // Drawn at the size it has in the picture, not enlarged from the pad's few pixels.
      if (svg) faces[id] = `data:image/png;base64,${drawFace(svg, Math.ceil(width * 0.18)).toString('base64')}`;
    });
    return Buffer.from(new Resvg(padSvg({ faces, width }), { font: { loadSystemFonts: false } }).render().asPng()).toString('base64');
  },
  set: (id, changes) => { apps.set(id, changes); },
  open: id => apps.show(id),
  closeNote: id => apps.closeNote(id),
  front: app => apps.bring(app),
  typeIn(text) { if (!asking) throw new Error('no window for your words is open'); asking.shut(text); },
  window: m => line('menu', `pad ${JSON.stringify(m)}`),
  choose: (key, value) => line('menu', `set ${key} ${value}`),
};
const drawFace = (svg, px) => new Resvg(svg, {
  fitTo: { mode: 'width', value: px },
  font: { fontFiles: platform.FONT_FILES, loadSystemFonts: platform.FONT_FILES.length === 0, defaultFontFamily: platform.FONT_FAMILY },
}).render().asPng();

process.on('message', ({ n, what, args }) => {
  try { say({ answer: n, value: DO[what](...args) }); } catch (e) { say({ answer: n, error: e.stack }); }
});
// The simulator is gone without a word: leave nothing behind.
process.on('disconnect', () => { fs.rmSync(process.env.DECK_SIM, { recursive: true, force: true }); process.exit(0); });
