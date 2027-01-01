// Runs the real src/main.js with a pad and an app that only exist here: what the keys draw is kept
// as SVG, and what would go to the app is written to `sent`. HOME must be a temporary folder.
const EventEmitter = require('node:events');
const { PassThrough } = require('node:stream');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

if (!os.homedir().startsWith(path.resolve(process.env.DECK_TEST_HOME || '/nowhere'))) throw new Error('not a temporary home');

const sent = [];
const processes = [];
cp.spawn = (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: false, kill() {}, args });
  p.stdin.on('data', d => {
    for (const l of String(d).split('\n')) {
      if (!l) continue;
      const cmd = JSON.parse(l);
      sent.push(cmd);
      if (cmd.id) p.stdout.write(`done ${cmd.id} ok\n`); // as the helper says once it has run
    }
  });
  processes.push(p);
  return p;
};
cp.execFile = () => {};
// This computer speaks English, whatever the one the test runs on speaks.
cp.execFileSync = (cmd, args) => ({ AppleLanguages: '(\n    "en-US"\n)\n', AppleLocale: 'en_US\n' }[args.at(-1)] || '');

const src = path.join(__dirname, '..', 'src');
let pad = null;
const keys = [];
const strips = [];
class Deck extends EventEmitter {
  constructor() { super(); pad = this; this.keyPx = 96; this.keyCount = 15; this.queue = Promise.resolve(); }
  async open() {}
  setKeyImage(i, image) { keys[i] = image; }
  setStripImage(i, image) { strips[i] = image; }
  async shutdown() {}
  close() {}
}
require.cache[path.join(src, 'device.js')] = { id: 'device', filename: 'device', loaded: true, exports: { Deck, isPresent: () => true } };
require(path.join(src, 'protocol')).encodeImage = svg => svg;
// Faces are drawn one at a time: until() looks when all of them are, as you would.
const painters = [];
const painting = require(path.join(src, 'painter'));
const create = painting.createPainter;
painting.createPainter = deps => { const p = create(deps); painters.push(p); return p; };
require(path.join(src, 'main'));

const wait = ms => new Promise(r => setTimeout(r, ms));
const texts = (i, on = keys) => [...String(on[i] || '').matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join('|');
async function press(n, ms = 20) {
  pad.emit('down', 'key', n - 1);
  await wait(ms);
  pad.emit('up', 'key', n - 1);
  await wait(500); // the tap window, the refresh after it and the flash
}
// The app in front, as the watcher reports it.
const front = (proc, p) => { for (const x of processes) x.stdout.write(`fg ${JSON.stringify({ proc, title: '', path: p })}\n`); };
// Resolves at the first drawing for which `test` holds.
const until = (test, ms = 8000) => new Promise((resolve, reject) => {
  const end = Date.now() + ms;
  const look = () => {
    if (painters.every(p => !p.busy()) && test()) resolve();
    else if (Date.now() > end) reject(new Error(`never: ${test}`));
    else setImmediate(look);
  };
  look();
});
const emit = (...a) => pad.emit(...a);
module.exports = { emit, sent, keys, strips, texts, press, wait, front, until };
