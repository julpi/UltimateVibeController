// The simulator in your browser: the whole deck with a made-up pad and made-up Claude sessions. It
// touches no real app, session or pad, and can run beside the real deck.
//
//   npm run sim                          opens it in the browser
//   npm run sim -- --scenario empty      other sessions to begin with: busy (the default), quiet, empty
//   npm run sim -- --language it         any setting of config.json: --<name> <value>
//   npm run sim -- --window              in the window the menu bar opens instead (Mac); not beside
//                                        the real deck, whose icon looks the same
//   npm run sim -- --shot pad.png        a picture of the pad instead, and nothing opens
//   npm run sim -- --shot pad.png --press key12 --press hold:key12   ... after some presses
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { startSim } = require('./index');
const { SCENARIOS } = require('./scenarios');
const { page } = require('../../src/virtual-pad');
const OnlyOne = require('../../src/only-one');

const MOST = 1e5; // bytes in one message

// Serves the simulator's page on this computer only. The address holds a secret, so that no website
// open in the browser can press keys here. Resolves with { url, close }.
function serve(sim) {
  const secret = randomBytes(12).toString('hex');
  const streams = { pad: new Set(), bench: new Set() };
  const say = (to, m) => { for (const s of streams[to]) s.write(`data: ${JSON.stringify(m)}\n\n`); };
  sim.onWindow = m => say('pad', m);
  // At most twenty times a second, however much happens.
  let due = null;
  const told = sim.watch(() => { due ??= setTimeout(() => { due = null; say('bench', bench()); }, 50); });
  const bench = () => ({ apps: sim.app(), sent: sim.sent.slice(-60), log: sim.log.slice(-60), count: sim.sent.length });
  const DO = {
    set: m => sim.set(String(m.id), m.changes),
    open: m => sim.open(m.id),
    front: m => sim.front(m.app),
    unplug: () => sim.unplug(),
    plug: () => sim.plug(),
  };
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const [, key, what, dir] = pathname.split('/');
    const end = (code, type = 'text/plain', body = '') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (key !== secret) return end(404);
    if (req.method === 'GET' && what === '') return end(200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'bench.html')));
    if (req.method === 'GET' && what === 'pad' && dir === '') return end(200, 'text/html; charset=utf-8', page({ connect: true }));
    if (req.method === 'GET' && what === 'picture') return end(200, 'image/png', await sim.picture(1248));
    if (req.method === 'GET' && streams[what] && dir === 'from') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('\n');
      streams[what].add(res);
      req.on('close', () => { streams[what].delete(res); if (what === 'pad') sim.window({ op: 'close' }).catch(() => {}); });
      if (what === 'bench') say('bench', bench());
      return undefined;
    }
    if (req.method === 'POST' && streams[what] && dir === 'to') {
      let body = '';
      for await (const d of req) { body += d; if (body.length > MOST) return end(413); }
      try {
        const m = JSON.parse(body);
        // The Mac's dialogs for a file: here it is always the same one.
        // And the page sends one message after the other, so none waits until the deck has done what it says.
        if (what === 'pad') sim.window(m.op === 'file' ? { op: 'edit', do: m.do, path: path.join(sim.home, 'pad.json') } : m).catch(() => {});
        else if (Object.hasOwn(DO, m.do)) await DO[m.do](m);
        return end(204);
      } catch (e) { return end(400, 'text/plain', e.message); }
    }
    return end(404);
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => done({
    url: `http://127.0.0.1:${server.address().port}/${secret}/`,
    close: () => new Promise(r => { told(); clearTimeout(due); for (const s of [...streams.pad, ...streams.bench]) s.end(); server.close(r); server.closeAllConnections(); }),
  })));
}

function options(argv) {
  const o = { scenario: 'busy', config: {}, press: [], shot: null, window: false };
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--window') { o.window = true; i--; continue; }
    const [name, value] = [argv[i].replace(/^--/, ''), argv[i + 1]];
    if (!argv[i].startsWith('--') || value === undefined) throw new Error(`${argv[i]}: each option needs a name and a value`);
    if (name === 'press') o.press.push(value);
    else if (name in o && name !== 'config') o[name] = value;
    else { try { o.config[name] = JSON.parse(value); } catch { o.config[name] = value; } }
  }
  if (!Object.hasOwn(SCENARIOS, o.scenario)) throw new Error(`no scenario called ${o.scenario}: ${Object.keys(SCENARIOS).join(', ')}`);
  return o;
}

// The window has the deck's icon in the menu bar, so there is never one beside the other (src/only-one.js).
async function alone({ deckIn, closeWindows } = OnlyOne) {
  const pid = deckIn(path.join(os.homedir(), 'Library', 'Application Support', 'ClaudeDeck', 'deck.pid'));
  if (pid) throw new Error(`Vibe Controller is running (pid ${pid}), and only one can be in the menu bar. \`npm run sim\` without --window opens the simulator in the browser instead.`);
  await closeWindows({ log: m => console.log(m) });
}

// Calls `stop` once the process that started this one is gone: a terminal closed, an npm that was killed.
function endWith(stop, parent = () => process.ppid, ms = 1000, first = parent()) {
  const timer = setInterval(() => { if (parent() !== first) { clearInterval(timer); stop(); } }, ms);
  timer.unref();
  return timer;
}

async function main() {
  const o = options(process.argv.slice(2));
  const starter = process.ppid;
  if (o.window) await alone();
  const sim = await startSim({ ...SCENARIOS[o.scenario], config: o.config });
  const stop = async () => { await sim.stop(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (o.shot) {
    for (const p of o.press) {
      const [how, id] = p.includes(':') ? p.split(':') : ['tap', p];
      if (!['tap', 'hold', 'double', 'turn'].includes(how)) throw new Error(`${p}: tap, hold, double or turn`);
      await sim[how](how === 'turn' ? Number(id) : id);
      await new Promise(r => setTimeout(r, 900)); // a double press waits that long, and the flash fades
    }
    fs.writeFileSync(o.shot, await sim.picture(1248));
    await sim.stop();
    console.log(o.shot);
    return;
  }
  if (o.window) {
    const { openWindow, build } = require('./mac-window');
    let window;
    try {
      const helper = build();
      await alone(); // building takes a while, and a deck may have started since
      window = openWindow(sim, helper);
    } catch (e) { await sim.stop(); throw e; }
    const { over } = window;
    endWith(stop, undefined, undefined, starter); // also when it went during the start
    console.log('The simulator is in its window, with a menu bar icon of its own. Ctrl+C or Quit in its menu stops it.');
    await over;
    return stop();
  }
  const { url } = await serve(sim);
  console.log(`The simulator: ${url}\nCtrl+C stops it.`);
  const open = { darwin: 'open', win32: 'explorer' }[process.platform];
  if (open) spawn(open, [url], { stdio: 'ignore' }).on('error', () => {});
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });

module.exports = { serve, options, alone, endWith };
