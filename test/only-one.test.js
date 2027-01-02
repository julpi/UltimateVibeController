// Only one Vibe Controller at a time (src/only-one.js): the one started last stays. The processes here
// are made up, apart from the last tests, which run real ones in a folder of their own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { claim, deckIn, closeWindows, lock } = require('../src/only-one');

const ME = 100;
const DECK = '/Users/x/Library/Application Support/UVC-node/node /Users/x/some checkout/src/main.js';
const WINDOW = '/opt/homebrew/bin/node tools/sim/browser.js --window';
const LABEL = 'com.vibecontroller.deck';

// A computer with `procs`: { pid: { command, started, deaf, agent } }. started: ms before now; deaf: does
// not end when asked; agent: the login item it belongs to, which brings it back unless it is unloaded.
function computer(t, procs = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'only-one-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const c = { file: path.join(dir, 'deck.pid'), procs, done: [], log: [], locks: [], time: Date.now() };
  const gone = () => Object.assign(new Error('no such process'), { code: 'ESRCH' });
  c.sys = {
    lock: file => { c.locks.push(`lock ${path.basename(file)}`); return () => c.locks.push('free'); },
    pid: ME, uid: 501, platform: 'darwin', log: m => c.log.push(m), wait: ms => { c.time += ms; }, now: () => c.time,
    kill(pid, signal) {
      if (!procs[pid]) throw gone();
      if (!signal) return;
      c.done.push(`${signal} ${pid}`);
      if (signal === 'SIGKILL' || !procs[pid].deaf) delete procs[pid];
    },
    run(cmd, args) {
      if (cmd === '/bin/ps') {
        if (c.noPs) throw Object.assign(new Error('spawn'), { code: 'ENOENT' });
        if (args.includes('-p')) {
          const p = procs[args[args.indexOf('-p') + 1]];
          if (!p) throw Object.assign(new Error('failed'), { status: 1 });
          return args.includes('lstart=') ? `${new Date(Date.now() - (p.started ?? 1000)).toString().slice(0, 24)}\n` : `${p.command}\n`;
        }
        return Object.entries(procs).map(([pid, p]) => `${pid.padStart(6)} ${p.command}\n`).join('');
      }
      const label = args[1].split('/').pop();
      const pid = Object.keys(procs).find(id => procs[id].agent === label);
      if (!pid) throw Object.assign(new Error('failed'), { status: 113 });
      if (args[0] === 'print') return `\tstate = running\n\tpid = ${pid}\n\tforks = 1\n`;
      c.done.push(`${args[0]} ${args[1]}`);
      delete procs[pid];
      return '';
    },
  };
  Object.assign(c.sys, { list: async (...a) => c.sys.run(...a), rest: async ms => { c.time += ms; } });
  c.claim = () => claim(c.file, c.sys);
  c.holds = pid => fs.writeFileSync(c.file, String(pid));
  c.holder = () => fs.readFileSync(c.file, 'utf8');
  return c;
}

test('the first deck starts', t => {
  const c = computer(t);
  assert.equal(c.claim(), true);
  assert.equal(c.holder(), '100');
  assert.deepEqual(c.done, []);
});

test('a second deck takes over from the one that runs, whatever folder that came from', t => {
  const c = computer(t, { 42: { command: DECK } });
  c.holds(42);
  assert.equal(c.claim(), true);
  assert.deepEqual(c.done, ['SIGTERM 42']);
  assert.equal(c.holder(), '100');
  assert.match(c.log.join('\n'), /42/);
});

test('npm start from a folder is a deck too', t => {
  const c = computer(t, { 42: { command: 'node src/main.js' } });
  c.holds(42);
  c.claim();
  assert.deepEqual(c.done, ['SIGTERM 42']);
});

for (const label of [LABEL, `${LABEL}-trial`]) {
  test(`the one of ${label} is unloaded, or it would come back at once`, t => {
    const c = computer(t, { 42: { command: DECK, agent: label } });
    c.holds(42);
    assert.equal(c.claim(), true);
    assert.deepEqual(c.done, [`bootout gui/501/${label}`]);
  });
}

test('a deck started in any other way counts too', t => {
  for (const command of ['node .', '/opt/homebrew/bin/node --inspect src/main']) {
    const c = computer(t, { 42: { command } });
    c.holds(42);
    assert.equal(c.claim(), true);
    assert.deepEqual(c.done, ['SIGTERM 42'], command);
  }
});

test('a login item that runs another process is left alone', t => {
  const c = computer(t, { 42: { command: DECK }, 43: { command: DECK, agent: LABEL } });
  c.holds(42);
  c.claim();
  assert.deepEqual(c.done, ['SIGTERM 42']);
});

test('a deck that does not end when asked is ended', t => {
  const c = computer(t, { 42: { command: DECK, deaf: true } });
  c.holds(42);
  assert.equal(c.claim(), true);
  assert.deepEqual(c.done, ['SIGTERM 42', 'SIGKILL 42']);
});

test('a number left behind that another program has now ends nothing', t => {
  for (const other of [{ command: '/usr/sbin/cupsd -l' }, { command: 'node src/main.js', started: -60000 }]) {
    const c = computer(t, { 42: other });
    c.holds(42);
    assert.equal(c.claim(), true);
    assert.deepEqual(c.done, []);
    assert.equal(c.holder(), '100');
  }
});

test('when it cannot be told what runs, nothing is ended and this one leaves', t => {
  const c = computer(t, { 42: { command: DECK } });
  c.noPs = true;
  c.holds(42);
  assert.equal(c.claim(), false);
  assert.deepEqual(c.done, []);
  assert.equal(c.holder(), '42');
});

test('on Windows the one that runs stays, because it cannot be asked to end', t => {
  const c = computer(t, { 42: { command: DECK } });
  c.sys.platform = 'win32';
  c.holds(42);
  assert.equal(c.claim(), false);
  c.holds(43);
  assert.equal(c.claim(), true);
});

test('of several started together one is left', t => {
  const c = computer(t, { 42: { command: DECK } });
  c.holds(42);
  const { kill } = c.sys;
  c.sys.kill = (pid, signal) => {
    kill(pid, signal);
    if (signal && pid === 42) { c.procs[77] = { command: DECK }; c.holds(77); } // in between, another got in
  };
  assert.equal(c.claim(), true);
  assert.deepEqual(c.done, ['SIGTERM 42', 'SIGTERM 77']);
  assert.equal(c.holder(), '100');
});

// Another one claims at each step of this one: whatever the moment, one of the two is left.
test('another that claims at any moment of it: one is left', t => {
  for (const before of [null, 42]) for (let step = 0; step < 16; step++) {
    const c = computer(t, { 77: { command: DECK }, [ME]: { command: DECK } });
    if (before) c.holds(before); // gone, or not there
    const { rmSync, renameSync, linkSync, readFileSync, statSync, openSync, writeSync, closeSync } = fs;
    const real = { rmSync, renameSync, linkSync, readFileSync, statSync, openSync, writeSync, closeSync };
    // Made first and filled then, as it is in truth, so that the other can come in between.
    const { writeFileSync } = fs;
    fs.writeFileSync = (name, text, { flag = 'w' } = {}) => { const fd = fs.openSync(name, flag); fs.writeSync(fd, text); fs.closeSync(fd); };
    let n = 0;
    let other = null;
    const cut = f => (...a) => {
      if (n++ === step) {
        Object.assign(fs, real);
        other = claim(c.file, { ...c.sys, pid: 77 });
      }
      return f(...a);
    };
    let mine;
    try {
      for (const [k, f] of Object.entries(real)) fs[k] = cut(f);
      mine = c.claim();
    } finally { Object.assign(fs, real, { writeFileSync }); }
    const left = [mine && c.procs[ME] && ME, (other ?? false) && c.procs[77] && 77].filter(Boolean);
    assert.equal(left.length, 1, `step ${step}: ${left} run; ${c.done}`);
    assert.equal(c.holder(), String(left[0]));
  }
});

test('one takeover at a time: nothing is looked at before the lock, and it is let go in the end', t => {
  for (const deaf of [false, true]) {
    const c = computer(t, { 42: { command: DECK, deaf } });
    c.holds(42);
    const { kill, run } = c.sys;
    const held = () => assert.deepEqual(c.locks, ['lock deck.pid.lock']);
    c.sys.run = (...a) => { held(); return run(...a); };
    c.sys.kill = (pid, signal) => { held(); if (deaf && signal === 'SIGKILL') return; kill(pid, signal); };
    assert.equal(c.claim(), !deaf);
    assert.deepEqual(c.locks, ['lock deck.pid.lock', 'free']);
  }
});

test('whether the deck runs', t => {
  const c = computer(t, { 42: { command: DECK }, 43: { command: 'vim' } });
  assert.equal(deckIn(c.file, c.sys), null);
  c.holds(42);
  assert.equal(deckIn(c.file, c.sys), 42);
  c.holds(43);
  assert.equal(deckIn(c.file, c.sys), null);
});

test('the simulator windows are closed, and nothing else', async t => {
  const c = computer(t, {
    [ME]: { command: WINDOW },
    50: { command: WINDOW },
    51: { command: '/Users/x/Library/Application Support/UVC-node/node /Users/x/old one/tools/sim/browser.js --scenario quiet --window' },
    52: { command: 'node tools/sim/browser.js' },
    53: { command: `sh -c ${WINDOW}` },
    54: { command: 'npm run sim --window' },
    55: { command: DECK },
    56: { command: '/usr/bin/vim tools/sim/browser.js --window' },
  });
  await closeWindows(c.sys);
  assert.deepEqual(c.done, ['SIGTERM 50', 'SIGTERM 51']);
});

test('a window that does not close holds up nothing else', async t => {
  const c = computer(t, { 50: { command: WINDOW, deaf: true }, 51: { command: WINDOW } });
  const closing = closeWindows(c.sys);
  assert.ok(closing instanceof Promise);
  await closing;
  assert.deepEqual(c.done, ['SIGTERM 50', 'SIGTERM 51', 'SIGKILL 50']);
});

test('the deck has the pad before it looks for windows, and its icon after', () => {
  const main = fs.readFileSync(require.resolve('../src/main'), 'utf8');
  assert.match(main, /\nconnect\(\);\n[\s\S]*closeWindows\(\{ log \}\)[\s\S]*\.then\(startMenubar\)/);
});

test('without a list of what runs, no window is closed and the deck starts all the same', async t => {
  const c = computer(t, { 50: { command: WINDOW } });
  c.noPs = true;
  await closeWindows(c.sys);
  assert.deepEqual(c.done, []);
});

// ---------- with real processes ----------
const posix = { skip: process.platform === 'win32' && 'no signals' };

test('real processes: the second one ends the first, which closes what it has open', posix, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'only one-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src'));
  const main = path.join(dir, 'src', 'main.js');
  fs.writeFileSync(main, `
    const { claim } = require(${JSON.stringify(require.resolve('../src/only-one'))});
    if (!claim(process.argv[2], { log: console.log })) process.exit(3);
    process.on('SIGTERM', () => { console.log('closed'); process.exit(0); });
    console.log('ready');
    setInterval(() => {}, 1000);`);
  const start = () => {
    const p = spawn(process.execPath, [main, path.join(dir, 'deck.pid')]);
    t.after(() => p.kill('SIGKILL'));
    p.said = '';
    p.stdout.on('data', d => { p.said += d; });
    p.over = new Promise(done => p.on('exit', done));
    p.ready = new Promise((yes, no) => { p.stdout.on('data', () => p.said.includes('ready') && yes()); p.on('exit', c => no(new Error(`ended ${c}: ${p.said}`))); });
    return p;
  };
  const first = start();
  await first.ready;
  const second = start();
  await second.ready;
  assert.equal(await first.over, 0);
  assert.match(first.said, /closed/);
  assert.equal(fs.readFileSync(path.join(dir, 'deck.pid'), 'utf8'), String(second.pid));
});

test('real processes: the lock holds others up, and goes with the process that has it', { skip: process.platform !== 'darwin' && 'the lock is a Mac one' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'only-one-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const start = () => {
    const p = spawn(process.execPath, ['-e', `require(${JSON.stringify(require.resolve('../src/only-one'))}).lock(process.argv[1]); console.log('has it'); setInterval(() => {}, 1000)`, path.join(dir, 'x.lock')]);
    t.after(() => p.kill('SIGKILL'));
    p.has = new Promise(done => p.stdout.once('data', () => { p.got = true; done(); }));
    return p;
  };
  const first = start();
  await first.has;
  const second = start();
  await new Promise(r => setTimeout(r, 700));
  assert.ok(!second.got, 'both have it');
  first.kill('SIGKILL');
  await second.has;
});

test('real processes: a simulator window is found in the list', { skip: process.platform === 'win32' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'only one-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'tools/sim'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tools/sim/browser.js'), "console.log('ready'); setInterval(() => {}, 1000);");
  const p = spawn(process.execPath, [path.join(dir, 'tools/sim/browser.js'), '--window']);
  t.after(() => p.kill('SIGKILL'));
  await new Promise(done => p.stdout.once('data', done));
  // Looks for it without ending any that may be open on this computer.
  const found = [];
  await closeWindows({ kill: (pid, signal) => { if (signal) found.push(pid); else if (found.includes(pid)) throw Object.assign(new Error('gone'), { code: 'ESRCH' }); } });
  assert.ok(found.includes(p.pid), `${p.pid} not in ${found}`);
});
