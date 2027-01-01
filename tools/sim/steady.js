// node tools/sim/steady.js            on a Mac: does the pad's window stay whole, whatever is clicked?
//
// The simulator in the Mac's own window, which clicks its own buttons for about 45 seconds and takes a
// picture of itself after each some hundred times. Exit code 1 when a part of the pad was not there for
// even one of them. It takes the keyboard for a second now and then, so leave the Mac alone meanwhile.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { startSim } = require('./index');
const { openWindow, SOURCE } = require('./mac-window');

// The helper with steady.swift in it, in a folder of its own.
function withLooks(source, looks) {
  const run = '\napp.run()\n';
  if (source.split(run).length !== 2) throw new Error('DeckMenu.swift does not end in app.run() any more');
  return source.replace(run, () => `\n${looks}${run}`);
}

// Whether the window stayed whole, as the helper saw it: at every step, each of which did what it should.
async function steady(sim, helper, say = console.log) {
  let looked = 0;
  let steps = NaN;
  let bad = 0;
  let done = false;
  const window = openWindow(sim, helper, line => {
    const said = /^steady (.*)$/.exec(line)?.[1];
    if (!said) return;
    if (said === 'done') { done = true; window.close(); return; }
    if (!said.startsWith('{')) { bad++; say(said); window.close(); return; }
    const s = JSON.parse(said);
    looked++;
    steps = s.of;
    const fine = s.looks > 0 && !s.gone && s.arrived === true;
    if (!fine) bad++;
    say(`${fine ? 'ok  ' : 'FAIL'} ${s.step}: ${s.gone} of ${s.looks} looks without all of the pad (at worst ${s.missing}% missing, alpha ${s.alpha.toFixed(2)}); ${s.width} wide${s.keys ? ', with the keyboard' : ''}${s.away ? ', after a while without it' : ''}${s.arrived ? '' : ', and the click did not do what it should'}`);
  });
  const code = await window.over;
  const all = done && code === 0 && looked === steps;
  if (!all) say(`FAIL the window ended early (${code})`);
  return all && bad === 0;
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('this needs a Mac');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steady-'));
  let sim;
  try {
    const main = path.join(dir, 'main.swift');
    fs.writeFileSync(main, withLooks(fs.readFileSync(SOURCE, 'utf8'), fs.readFileSync(path.join(__dirname, 'steady.swift'), 'utf8')));
    execFileSync('/usr/bin/swiftc', ['-O', '-o', path.join(dir, 'steady'), main], { stdio: 'inherit' });
    sim = await startSim({ sessions: [{ id: 'login', title: 'Fix the login page', project: 'web', state: 'done' }], open: 'login' });
    const fine = await steady(sim, path.join(dir, 'steady'));
    const typed = sim.sent.filter(c => c.text === 'push').length;
    if (typed !== 5) console.log(`FAIL Ship was typed ${typed} times, not 5`);
    process.exitCode = fine && typed === 5 ? 0 : 1;
  } finally {
    if (sim) await sim.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });

module.exports = { withLooks, steady };
