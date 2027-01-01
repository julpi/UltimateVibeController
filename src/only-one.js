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
const { execFileSync } = require('node:child_process');

const LABELS = ['com.vibecontroller.deck', 'com.vibecontroller.deck-trial']; // install.sh, tools/trial.sh
const PATIENCE_MS = 10000; // the deck puts the pad to sleep before it ends
const DECK = /(^|[\s/])src\/main\.js(\s|$)/;
const WINDOW = /(^|\/)node (.*\/)?tools\/sim\/browser\.js (.* )?--window( |$)/;
const SHELL = /^\S*sh -/; // one that was told to start it

// What reaches the computer; tests put their own in place.
const SYS = {
  pid: process.pid,
  uid: process.getuid ? process.getuid() : 0,
  platform: process.platform,
  log: () => {},
  run: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: { ...process.env, LC_ALL: 'C' } }),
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
  if (!DECK.test(ps('command='))) return null;
  // The deck writes the file once it runs, so a process that began later is not the one meant.
  let written;
  try { written = fs.statSync(file).mtimeMs; } catch { return null; }
  return Date.parse(ps('lstart=')) > written + 2000 ? null : pid;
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
function claim(file, sys) {
  const s = { ...SYS, ...sys };
  for (let i = 0; i < 20; i++) {
    let other;
    try { other = deckIn(file, s); } catch (e) { s.log(`cannot tell whether another deck runs (${e.message}); exiting`); return false; }
    if (other && s.platform === 'win32') { s.log(`another deck is already running as pid ${other}; exiting`); return false; }
    if (other) {
      s.log(`taking over from the deck that runs as pid ${other}`);
      unload(other, s);
      if (alive(other, s) && !end(other, s)) { s.log(`the deck with pid ${other} does not end; exiting`); return false; }
      if (Number(read(file)) !== other) continue; // another one got in meanwhile
    }
    // Made anew and only if it is not there, so that of two started together the later one sees the other.
    fs.rmSync(file, { force: true });
    try { fs.writeFileSync(file, String(s.pid), { flag: 'wx' }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  s.log('other decks keep starting; exiting');
  return false;
}

// Closes the simulator's windows, of any version. The simulator puts its own things away.
function closeWindows(sys) {
  const s = { ...SYS, ...sys };
  let list;
  try { list = s.run('/bin/ps', ['-x', '-ww', '-U', String(s.uid), '-o', 'pid=,command=']); } catch (e) { s.log(`simulator windows not looked for: ${e.message}`); return; }
  for (const [, pid, command] of list.matchAll(/^\s*(\d+) (.*)$/gm)) {
    if (Number(pid) === s.pid || !WINDOW.test(command) || SHELL.test(command)) continue;
    s.log(`closing the simulator window of pid ${pid}`);
    end(Number(pid), s);
  }
}

module.exports = { claim, deckIn, closeWindows };
