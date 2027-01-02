// The simulated deck in the Mac's own window, the one the menu bar opens: the real helper beside a
// deck that is not. It adds a second icon to the menu bar until it is stopped.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawn } = require('node:child_process');
const readline = require('node:readline');
const { page } = require('../../src/virtual-pad');

const SOURCE = path.join(__dirname, '../../src/menubar/DeckMenu.swift');

// Builds the helper into the temporary folder, unless it is there and newer than its source.
function build() {
  if (process.platform !== 'darwin') throw new Error('--window needs a Mac');
  const bin = path.join(os.tmpdir(), 'vibe-sim', 'DeckMenu');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(SOURCE).mtimeMs) execFileSync('/usr/bin/swiftc', ['-O', '-o', bin, SOURCE], { stdio: 'inherit' });
  return bin;
}

// Opens the window. `over` resolves when the helper quits, by itself or from its menu. `other`: gets
// what the helper says besides.
function openWindow(sim, helper = build(), other = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-window-'));
  const file = path.join(dir, 'virtual-pad.html');
  fs.writeFileSync(file, page());
  fs.writeFileSync(path.join(dir, 'config.json'), '{}\n');
  const child = spawn(helper, ['--config', path.join(dir, 'config.json'), '--pad', file], { stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdin.on('error', () => {});
  const close = () => child.stdin.end();
  sim.onWindow = m => { if (child.stdin.writable) child.stdin.write(`pad ${JSON.stringify(m)}\n`); };
  readline.createInterface({ input: child.stdout }).on('line', l => {
    if (l === 'quit') close();
    else if (l.startsWith('pad ')) sim.window(JSON.parse(l.slice(4))).catch(e => console.error(e.message));
    else other(l);
  });
  child.stdin.write('open pad\n');
  const over = new Promise((done, fail) => { child.on('error', fail); child.on('close', done); })
    .finally(() => { sim.onWindow = () => {}; fs.rmSync(dir, { recursive: true, force: true }); });
  return { close, over };
}

module.exports = { openWindow, build, SOURCE };
