// Only one Vibe Controller at a time. Two decks would fight over the pad, and two icons in the menu bar
// look the same. The one started last stays, whatever version or folder the other came from:
//
//   a deck starts              the deck that runs is ended, and so are the simulator's windows
//   a simulator window opens   other simulator windows are closed; beside a deck it does not open
//                              (tools/sim/browser.js)
//
// A simulator without a window (the browser, tests, QA) has no icon and a home folder of its own, so
// any number of them may run. On Windows the deck that runs stays and the new one leaves: a process
// there cannot be asked to end, only cut off.
const fs = require('node:fs');
const { execFile, execFileSync } = require('node:child_process');

const LABELS = ['com.vibecontroller.deck', 'com.vibecontroller.deck-trial']; // install.sh, tools/trial.sh
const PATIENCE_MS = 10000; // the deck puts the pad to sleep before it ends
const NODE = /(^|\/)node( |$)/; // however it was started: npm start, node ., ...
const WINDOW = /(^|\/)node (.*\/)?tools\/sim\/browser\.js (.* )?--window( |$)/;
const SHELL = /^\S*sh -/; // one that was told to start it

// Waits until no other process has this lock, and takes it. Returns what lets it go; it goes with the
// process too, however that ends. macOS has it as a flag of open(2), which Node does not name; the
// other systems do not, and the deck on Windows takes nothing over.
const O_EXLOCK = 0x20;
function lock(file) {
  if (process.platform !== 'darwin') return () => {};
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_RDWR | O_EXLOCK, 0o600);
  return () => fs.closeSync(fd);
}

// What reaches the computer; tests put their own in place.
const LOOK = { encoding: 'utf8', timeout: 15000, env: { ...process.env, LC_ALL: 'C' } };
const SYS = {
  pid: process.pid,
  uid: process.getuid ? process.getuid() : 0,
  platform: process.platform,
  log: () => {},
  lock,
  run: (cmd, args) => execFileSync(cmd, args, { ...LOOK, stdio: ['ignore', 'pipe', 'ignore'] }),
  // The same two without holding anything up.
  list: (cmd, args) => new Promise((yes, no) => execFile(cmd, args, { ...LOOK, maxBuffer: 1 << 26 }, (e, out) => (e ? no(e) : yes(out)))),
  rest: ms => new Promise(r => setTimeout(r, ms)),
  kill: (pid, signal) => process.kill(pid, signal),
  wait: ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  now: () => Date.now(),
};
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

function alive(pid, s) {
  try { s.kill(pid, 0); return true; } catch { return false; } // one of another user is no deck of ours
}

// The deck named in `file`, or null. A number left there by a deck that is gone can belong to any other
// program by now. Throws when that cannot be told.
function deckIn(file, sys) {
  const s = { ...SYS, ...sys };
  const pid = Number(read(file));
  if (!pid || pid === s.pid || !alive(pid, s)) return null;
  if (s.platform === 'win32') return pid;
  const ps = what => {
    try { return s.run('/bin/ps', ['-ww', '-o', what, '-p', String(pid)]).trim(); } catch (e) { if (e.status === 1) return ''; throw e; }
  };
  if (!NODE.test(ps('command='))) return null;
  // The deck writes the file once it runs, so a process that began later is not the one meant. ps leaves
  // out the part of a second, which makes a start earlier, never later.
  let written;
  try { written = fs.statSync(file).mtimeMs; } catch { return null; }
  return Date.parse(ps('lstart=')) > written ? null : pid;
}

// Ends a process as Quit does, and waits for it. False if it is still there.
function end(pid, s) {
  const over = () => {
    for (const until = s.now() + PATIENCE_MS; s.now() < until; s.wait(50)) if (!alive(pid, s)) return true;
    return !alive(pid, s);
  };
  const tell = signal => { try { s.kill(pid, signal); } catch {} }; // gone by itself
  tell('SIGTERM');
  if (over()) return true;
  tell('SIGKILL');
  return over();
}

// A deck that launchd keeps running is unloaded, or it would be back at once. It is loaded again at the
// next login.
function unload(pid, s) {
  if (s.platform !== 'darwin') return;
  for (const label of LABELS) {
    const at = `gui/${s.uid}/${label}`;
    try {
      if (Number((/^\s*pid = (\d+)$/m.exec(s.run('/bin/launchctl', ['print', at])) || [])[1]) !== pid) continue;
      s.log(`${label} is unloaded until the next login`);
      s.run('/bin/launchctl', ['bootout', at]);
    } catch {} // not loaded, or still on its way out
  }
}

// Makes this process the deck named in `file`, in place of any other. False if it cannot be, and has to end.
//
// Several can start together, and one is left. One takes over at a time, and the next one waits for it.
// Where there is no lock, and with older versions, which know of none, this holds: the file is moved away before it is made anew: of any
// number that move it only one gets it, and what it got says whom it took the place from. So a deck is
// never pushed out without being ended.
function claim(file, sys) {
  const s = { ...SYS, ...sys };
  const free = s.lock(`${file}.lock`);
  try { return takeOver(file, s); } finally { free(); }
}
function takeOver(file, s) {
  const taken = `${file}.${s.pid}`;
  // Whether the deck named in `at` is out of the way.
  const clear = at => {
    let other;
    try { other = deckIn(at, s); } catch (e) { s.log(`cannot tell whether another deck runs (${e.message}); exiting`); return false; }
    if (!other) return true;
    if (s.platform === 'win32') { s.log(`another deck is already running as pid ${other}; exiting`); return false; }
    s.log(`taking over from the deck that runs as pid ${other}`);
    unload(other, s);
    if (!alive(other, s) || end(other, s)) return true;
    s.log(`the deck with pid ${other} does not end; exiting`);
    return false;
  };
  for (let i = 0; i < 20; i++) {
    if (!clear(file)) return false;
    let moved = true;
    try { fs.renameSync(file, taken); } catch (e) { if (e.code !== 'ENOENT') throw e; moved = false; }
    // Another one may have put its number there since.
    if (moved && !clear(taken)) {
      try { fs.linkSync(taken, file); } catch {} // it stays the deck, unless there is a newer one
      fs.rmSync(taken, { force: true });
      return false;
    }
    // Written in full under the other name, so that the file never is there without its number.
    fs.rmSync(taken, { force: true });
    fs.writeFileSync(taken, String(s.pid));
    try { fs.linkSync(taken, file); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; } finally { fs.rmSync(taken, { force: true }); }
  }
  s.log('other decks keep starting; exiting');
  return false;
}

// Closes the simulator's windows, of any version, and resolves when they are gone. The simulator puts its
// own things away.
async function closeWindows(sys) {
  const s = { ...SYS, ...sys };
  let list;
  try { list = await s.list('/bin/ps', ['-x', '-ww', '-U', String(s.uid), '-o', 'pid=,command=']); } catch (e) { s.log(`simulator windows not looked for: ${e.message}`); return; }
  const windows = [...list.matchAll(/^\s*(\d+) (.*)$/gm)]
    .filter(([, pid, command]) => Number(pid) !== s.pid && WINDOW.test(command) && !SHELL.test(command))
    .map(([, pid]) => Number(pid));
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    const open = windows.filter(pid => alive(pid, s));
    for (const pid of open) {
      s.log(`closing the simulator window of pid ${pid}${signal === 'SIGKILL' ? ', which did not close when asked' : ''}`);
      try { s.kill(pid, signal); } catch {} // gone by itself
    }
    for (const until = s.now() + PATIENCE_MS; s.now() < until && open.some(pid => alive(pid, s));) await s.rest(50);
  }
}

module.exports = { lock, claim, deckIn, closeWindows };
