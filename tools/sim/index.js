// The simulator: the whole deck, src/main.js and all, in a process and a home folder of its own, with
// a made-up pad (n1.js) and made-up apps (apps.js). Nothing it does reaches a real app, a real
// session or the pad on the desk, so it can run beside the real deck. For tests, for pictures, and
// for browser.js, which opens it in a browser.
//
//   const sim = await startSim({ sessions: [{ id: 'a', title: 'Fix the login page', state: 'input' }] });
//   await sim.tap('key8');                                 // controls as in src/controls.js
//   await sim.until(() => sim.session('a').state === 'working');
//   await sim.stop();
//
// Options: sessions (see apps.js), open (the id of the chat on screen), front (the app in front),
// config (config.json), files ({ name: contents }, put beside it), openMs (how long a link takes to open),
// pad: 'real' also shows the run on the pad on the desk, with a striped band on its strip (test-sign.js).
// The apps and sessions stay made up and presses are made here. The deck must have let go of that pad.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');

const TAP_MS = 30;
const unescape = s => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n]));
const wait = ms => new Promise(r => setTimeout(r, ms));

// Whether the deck of the person at this computer is running, and so has the pad.
function deckRuns(home = os.userInfo().homedir) {
  try { process.kill(Number(fs.readFileSync(path.join(home, 'Library', 'Application Support', 'ClaudeDeck', 'deck.pid'), 'utf8')) || NaN, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// `hid`: what reaches the real pad, and `patienceMs`: how long an answer may take, for tests of this file.
async function startSim({ sessions = [], open = null, front = 'claude', config = {}, files = {}, openMs = 0, pad = 'made-up', hid = 'node-hid', patienceMs = 20000 } = {}) {
  if (pad === 'real' && hid === 'node-hid' && deckRuns()) throw new Error('the deck is running and has the pad: ask whoever uses it before stopping it');
  // Short, because the path of a socket goes in here, and those have to be.
  const home = fs.mkdtempSync('/tmp/sim-');
  const child = fork(path.join(__dirname, 'deck.js'), [], {
    env: { ...process.env, HOME: home, DECK_SIM: home, DECK_SIM_PAD: pad === 'real' ? hid : '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], execArgv: [],
  });
  const faces = {};
  const sent = [];
  const log = [];
  const watchers = new Set();
  const answers = new Map();
  let apps = { sessions: {}, open: null, front };
  let asking = null;
  let said = '';
  let over = null; // why the deck is gone
  for (const s of [child.stdout, child.stderr]) s.on('data', d => { said += d; });
  const changed = () => watchers.forEach(f => f());
  child.on('message', m => {
    if (m.face) faces[m.face] = m.svg;
    else if (m.sent) sent.push(m.sent);
    else if (m.log) log.push(m.log);
    else if (m.apps) apps = m.apps;
    else if ('asking' in m) asking = m.asking;
    else if (m.window) sim.onWindow(m.window);
    else if (m.menu) sim.menu = m.menu;
    else if (m.answer) {
      const { yes, no } = answers.get(m.answer) || { yes() {}, no() {} }; // too late: the deck was given up
      answers.delete(m.answer);
      if (m.error) no(new Error(m.error)); else yes(m.value);
    }
    changed();
  });
  // Nothing reaches the deck after this; the first reason is the one that stays.
  const end = why => {
    over = over || why;
    for (const { no } of answers.values()) no(new Error(over));
    answers.clear();
    changed();
  };
  const gone = new Promise(done => child.on('exit', code => {
    end(`the deck ended (${code})\n${said}${log.slice(-15).join('\n')}`);
    done();
  }));
  let n = 0;
  // One thing for the deck's process to do; resolves with what came of it.
  const ask = (what, ...args) => new Promise((yes, no) => {
    if (over) { no(new Error(over)); return; }
    const me = ++n;
    // A deck that is stuck must not hold up who uses it. It is ended, or what it was told would still happen later.
    const late = setTimeout(() => { child.kill('SIGKILL'); end(`the deck does not answer any more (${what})`); }, patienceMs);
    answers.set(me, { yes: v => { clearTimeout(late); yes(v); }, no: e => { clearTimeout(late); no(e); } });
    child.send({ n, what, args });
  });

  const texts = id => [...(faces[id] || '').matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => unescape(m[1]));
  const sim = {
    home, sent, log, texts, pid: child.pid,
    // ---------- the pad ----------
    svg: id => faces[id] || '',
    image: async id => Buffer.from(await ask('image', id), 'base64'),
    down: id => ask('down', id),
    up: id => ask('up', id),
    async tap(id) { await sim.down(id); await wait(TAP_MS); await sim.up(id); },
    async double(id) { await sim.tap(id); await wait(80); await sim.tap(id); },
    async hold(id, ms = 900) { await sim.down(id); await wait(ms); await sim.up(id); },
    turn: by => ask('turn', by),
    unplug: () => ask('unplug'),
    plug: () => ask('plug'),
    // What the deck did wrong on the cable.
    faults: () => ask('faults'),
    // The key showing a session, by its title, or undefined.
    keyOf: title => Object.keys(faces).find(id => {
      const shown = texts(id).join(' ');
      return shown.includes(title) || (/…/.test(shown) && title.split(' ').slice(0, 2).every(w => shown.includes(w)));
    }),
    picture: async (width = 624) => Buffer.from(await ask('picture', width), 'base64'),
    // ---------- the apps ----------
    session: id => apps.sessions[id],
    app: () => apps,
    set: (id, changes) => ask('set', id, changes),
    open: id => ask('open', id),
    closeNote: id => ask('closeNote', id),
    front: app => ask('front', app),
    config: changes => ask('config', changes),
    // The window for your own words: what it shows, { title, message, text, button }, or null; and an answer, null to cancel.
    asking: () => asking,
    typeIn: text => ask('typeIn', text),
    // ---------- the window of the virtual pad ----------
    // What the menu bar helper would pass on, both ways (src/virtual-pad.js).
    window: m => ask('window', m),
    onWindow: () => {},
    // ---------- the menu in the menu bar ----------
    menu: null, // what it shows, as the helper is told
    choose: (key, value) => ask('choose', key, value),
    // ----------
    // Calls f after everything that happens, until the function it returns is called.
    watch(f) { watchers.add(f); return () => watchers.delete(f); },
    // Resolves as soon as `test` holds.
    until: (test, ms = 5000) => new Promise((yes, no) => {
      const end = why => {
        clearTimeout(timer);
        clearInterval(again);
        watchers.delete(look);
        if (why) no(new Error(why)); else yes();
      };
      const look = () => {
        let ok;
        try { ok = test(); } catch (e) { end(e.stack); return; }
        if (ok) end(); else if (over) end(over);
      };
      const timer = setTimeout(() => end(`not within ${ms} ms: ${test}\n${log.slice(-15).join('\n')}`), ms);
      const again = setInterval(look, 50);
      watchers.add(look);
      look();
    }),
    async stop() {
      child.kill('SIGKILL'); // nothing happens if it is gone
      await gone;
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
  try {
    await ask('start', { sessions, open, front, config, files, openMs });
    // Every screen has its face, and the sessions are on the keys, as many as fit.
    await sim.until(() => Object.values(faces).filter(Boolean).length === 18, 15000);
    const shown = () => sessions.filter(s => sim.keyOf(s.title || s.id)).length;
    await sim.until(() => shown() >= Math.min(sessions.length, front === 'claude' ? 6 : 0));
  } catch (e) { await sim.stop(); throw e; }
  return sim;
}

module.exports = { startSim, deckRuns };
