// Runs the whole deck (src/main.js) as on macOS, with a made-up pad and menu bar, picks a language
// and a region from the menu, and prints what the pad and the menu showed and how long it took.
// Started by test/language-deck.test.js.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

// It writes settings, so never in the folder a real deck uses.
if (path.resolve(os.homedir()) === path.resolve(os.userInfo().homedir)) {
  console.error('set HOME to a temporary folder first');
  process.exit(1);
}
require('@resvg/resvg-js'); // the drawing library is this computer's own, so before the next line
Object.defineProperty(process, 'platform', { value: 'darwin' });

let menubar;
const told = []; // lines the menu bar helper got
const system = { AppleLanguages: '(\n    "de-DE"\n)\n', AppleLocale: 'de_DE\n' };
cp.spawn = (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill() {}, exitCode: null });
  if (String(cmd).endsWith('DeckMenu')) {
    menubar = p.stdout;
    p.stdin.on('data', d => told.push(...String(d).split('\n').filter(Boolean)));
  }
  return p;
};
const read = args => system[args.at(-1)] || '';
cp.execFileSync = (cmd, args) => read(args);
cp.execFile = (cmd, args, opts, cb = opts) => {
  if (String(cmd).endsWith('swiftc')) fs.writeFileSync(args[args.indexOf('-o') + 1], ''); // the helper, built
  if (typeof cb === 'function') setImmediate(cb, null, read(args), ''); return new EventEmitter(); };

const faces = [];
const strips = [];
let drawn = []; // when each image was ready
class Deck extends EventEmitter {
  constructor() { super(); this.keyCount = 15; this.keyPx = 96; }
  async open() {}
  close() {}
  setKeyImage(i, image) { faces[i] = image.svg; drawn.push(performance.now()); }
  setStripImage(i, image) { strips[i] = image.svg; drawn.push(performance.now()); }
}
for (const m of ['setBrightness', 'clearKey', 'clearAll', 'wake', 'sleepPanel', 'shutdown']) Deck.prototype[m] = async () => {};
require('../src/device').Deck = Deck;
require('../src/device').isPresent = () => true;
// The real encoding, so the time is what the pad would have to wait for.
const protocol = require('../src/protocol');
const encode = protocol.encodeImage;
protocol.encodeImage = (svg, px) => { encode(svg, px); return { svg }; };

const { DECK_DIR } = require('../src/platform');
const CONFIG = path.join(DECK_DIR, 'config.json');
fs.mkdirSync(DECK_DIR, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const words = svg => [...String(svg).matchAll(/<text [^>]*>([^<]*)</g)].map(m => m[1]);
const menu = () => JSON.parse(told.filter(l => l.startsWith('menu ')).at(-1).slice(5));
const seen = () => ({
  approve: words(faces[7]), voice: words(strips[0]), title: menu().texts.login,
  ticked: menu().menus.map(m => m.items.filter(i => i.on).map(i => i.value).join()),
  germany: menu().menus[1].items.find(i => i.value === 'DE').title,
  example: menu().menus[1].items.find(i => i.on).example,
});

(async () => {
  fs.writeFileSync(CONFIG, '{\n  "brightness": 42\n}\n');
  require('../src/main');
  // The pad and the menu are up when each has something to show; a busy computer takes its time.
  while (!told.some(l => l.startsWith('menu ')) || !faces[7] || !strips[0]) await sleep(20);
  await sleep(700);
  const out = { start: seen(), ms: {} };
  const pick = async (key, value) => {
    drawn = [];
    const at = performance.now();
    menubar.write(`set ${key} ${value}\n`);
    await sleep(500);
    // Up to the first pause: the deck's own animation draws again within the wait.
    const pause = drawn.findIndex((x, i) => i && x - drawn[i - 1] > 150);
    const own = pause === -1 ? drawn : drawn.slice(0, pause);
    out.ms[`${key} ${value}`] = own.length ? Math.round(own.at(-1) - at) : 0;
  };
  await pick('language', 'it');
  out.italian = seen();
  await pick('region', 'US');
  out.region = seen();
  out.config = fs.readFileSync(CONFIG, 'utf8');
  // Nothing but the two settings, and only values from the menu, can be written this way.
  for (const l of ['set brightness 5', 'set language xx', 'set language', 'set region <b>']) menubar.write(`${l}\n`);
  await sleep(100);
  out.untouched = fs.readFileSync(CONFIG, 'utf8') === out.config;
  // Back to the system's, which has changed meanwhile.
  await pick('language', 'system');
  await pick('region', 'system');
  out.system = seen();
  Object.assign(system, { AppleLanguages: '(\n    "it-IT"\n)\n', AppleLocale: 'it_IT\n' });
  menubar.write('system changed\n');
  await sleep(300);
  out.systemChanged = seen();
  // Profiles: a menu once there are two, and a choice is on the pad at once.
  out.profiles = { none: menu().menus.map(m => m.key) };
  const key7 = () => words(faces[6]);
  fs.writeFileSync(CONFIG, JSON.stringify({ language: 'it', region: 'system', profiles: { 'Più veloce': { version: 1, controls: { key7: { single: 'ship' } } } } }));
  await sleep(600);
  out.profiles.menu = menu().menus[0].items.map(i => [i.title, i.on]);
  out.profiles.before = key7();
  await pick('profile', menu().menus[0].items[1].value);
  out.profiles.after = key7();
  out.profiles.ticked = menu().menus[0].items.map(i => i.on);
  out.profiles.file = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).profile;
  fs.writeFileSync(CONFIG, JSON.stringify({ language: 'it', region: 'system' }));
  await sleep(600);
  // A broken file keeps the language and says why in it; a choice made then is not written over it.
  fs.writeFileSync(CONFIG, '{ "language": "en"');
  await sleep(2200);
  menubar.write('set language en\n');
  await sleep(200);
  out.broken = { ...seen(), error: menu().error, line: told.filter(l => /^(error|ok)/.test(l)).at(-1), file: fs.readFileSync(CONFIG, 'utf8') };
  process.stdout.write(`RESULT ${JSON.stringify(out)}\n`, () => process.exit(0));
})();
