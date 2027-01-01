// The pad answers at once, whatever is running: through the real main.js, with what drawing and
// USB really cost, a full home, and logs that grow all the time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SRC = path.join(__dirname, '..', 'src');
const skip = process.platform !== 'darwin' && 'the fake home needs macOS paths';
const LIMIT = 200; // ms from letting a key go to the last picture it changes

function run(script) {
  const home = fs.realpathSync(fs.mkdtempSync('/tmp/deck-fast-'));
  try {
    const support = path.join(home, 'Library', 'Application Support');
    const records = path.join(support, 'Claude', 'claude-code-sessions', 'a', 'o');
    const transcripts = path.join(home, '.claude', 'projects', '-w-app');
    const logs = path.join(home, 'Library', 'Logs', 'Claude');
    for (const d of [records, transcripts, logs, path.join(support, 'ClaudeDeck')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(support, 'ClaudeDeck', 'config.json'), JSON.stringify({ menubar: false, dimUnavailable: 0.6 }));
    fs.writeFileSync(path.join(logs, 'main.log'), `2026-12-31 22:00:00 [info] ${'x'.repeat(120)}\n`.repeat(60000));
    const said = `${JSON.stringify({ type: 'user', message: { content: 'y'.repeat(900) } })}\n`;
    for (let i = 0; i < 60; i++) {
      const at = Date.now() - i * 60e3;
      fs.writeFileSync(path.join(records, `local_s${i}.json`), JSON.stringify({
        sessionId: `local_s${i}`, cliSessionId: `s${i}`, title: `Session number ${i}`, cwd: '/w/app', createdAt: at, lastActivityAt: at, completedTurns: 1,
        postTurnSummary: { status_category: i % 2 ? 'completed' : 'needs_input' }, remoteControlSpawn: i % 3 ? undefined : { projectThreadChild: true },
      }));
      fs.writeFileSync(path.join(transcripts, `s${i}.jsonl`), `${JSON.stringify({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['Project: "Garden" (id: `chan_G`)'] } })}\n${said.repeat(i < 8 ? 6000 : 20)}`);
    }
    const code = `
      const { performance } = require('node:perf_hooks'); const path = require('node:path'); const os = require('node:os'); const fs = require('node:fs');
      const SRC = process.argv[1];
      const P = require(path.join(SRC, 'protocol.js')); const encode = P.encodeImage;
      const { keys, strips, texts, press, wait, until } = require(path.join(SRC, '..', 'tools', 'fake-pad.js'));
      const pad = require(path.join(SRC, 'device.js')).Deck.prototype;
      const spin = ms => { const end = performance.now() + ms; while (performance.now() < end); };
      // What was drawn: when, which key, and in which turn of the event loop.
      let drawn = []; let turn = 0; const next = () => { turn++; setImmediate(next); }; next();
      P.encodeImage = (svg, px) => { encode(svg, px); drawn.push({ turn }); return svg; };
      for (const name of ['setKeyImage', 'setStripImage']) { const set = pad[name]; pad[name] = function (i, image) { spin(2); set.call(this, i, image); Object.assign(drawn.at(-1) || {}, { at: performance.now() }); sentAt.push(performance.now()); }; }
      let sentAt = [];
      const out = {};
      // Looks after every turn, also while faces are still to come.
      const until2 = async f => { for (const end = Date.now() + 5000; !f();) if (Date.now() > end) throw new Error('never: ' + f + keys.map((_, i) => texts(i))); else await new Promise(r => setImmediate(r)); };
      (async () => {
        await until(() => /Garden/.test(keys[0] || '')); await wait(1200);
        setInterval(() => {
          for (let i = 0; i < 8; i++) fs.appendFileSync(path.join(os.homedir(), '.claude/projects/-w-app', 's' + i + '.jsonl'), '{"type":"user"}\\n'.repeat(40));
          fs.appendFileSync(path.join(os.homedir(), 'Library/Logs/Claude/main.log'), 'a line\\n'.repeat(300));
        }, 200);
        ${script}
        process.stdout.write(JSON.stringify(out), () => process.exit(0));
      })().catch(e => { console.error(e); process.exit(1); });`;
    return JSON.parse(execFileSync(process.execPath, ['-e', code, SRC], { env: { ...process.env, HOME: home, DECK_TEST_HOME: home }, encoding: 'utf8', timeout: 60000 }));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('a press is answered in time, and drawing never keeps the next one waiting', { skip }, () => {
  const once = () => run(`
    out.last = []; out.most = 0;
    for (let n = 0; n < 12; n++) {
      await wait(37 * (n % 5)); drawn = []; sentAt = [];
      const t = performance.now(); await press(1, 20);
      out.last.push(Math.round(Math.max(...sentAt.filter(x => x < t + 20 + 330)) - t - 20)); // before the flash ends
      const turns = {}; for (const d of drawn) turns[d.turn] = (turns[d.turn] || 0) + 1;
      out.most = Math.max(out.most, ...Object.values(turns));
    }`);
  let out = once();
  assert.ok(out.most <= 1, `${out.most} pictures drawn in one go`);
  // Another program can take the processor for a moment, so a slow round gets a second chance.
  for (let i = 0; i < 2 && Math.max(...out.last) > LIMIT; i++) out = once();
  assert.ok(Math.max(...out.last) <= LIMIT, `last picture after ${out.last.join(', ')} ms`);
});

test('presses that waited through a freeze do nothing, and the next one works', { skip }, () => {
  const out = run(`
    const { sent } = require(path.join(SRC, '..', 'tools', 'fake-pad.js'));
    const emit = require(path.join(SRC, '..', 'tools', 'fake-pad.js')).emit;
    out.before = texts(0);
    spin(1500);
    emit('knob', 1);
    for (const n of [0, 6, 7]) { emit('down', 'key', n); emit('up', 'key', n); }
    emit('down', 'round', 1); emit('up', 'round', 1);
    const no = face => face.includes('opacity="0.28"');
    const t = performance.now();
    await until2(() => [0, 6, 7].every(n => no(keys[n])) && no(strips[1]) && no(strips[2])); // the round buttons and the knob say it on the strip
    out.ms = Math.round(performance.now() - t); out.first = no(strips[0]);
    await wait(500); out.after = texts(0); out.sent = sent.filter(m => m.op !== 'fg').length;
    await press(1); await wait(300); out.next = texts(0);`);
  assert.ok(out.ms <= LIMIT, `said after ${out.ms} ms`); // not in silence: each says that it did nothing
  assert.equal(out.first, false);
  assert.match(out.before, /Garden/);
  assert.match(out.after, /Garden/);
  assert.equal(out.sent, 0);
  assert.equal(out.next, 'BACK');
});

test('a press between a page change and the new faces opens nothing: the key still showed another session', { skip }, () => {
  const out = run(`
    const { sent, emit } = require(path.join(SRC, '..', 'tools', 'fake-pad.js'));
    const turn = keys.findIndex((_, i) => /PAGE/.test(texts(i)));
    const opened = () => sent.filter(m => m.op === 'open').length;
    out.before = texts(4); const had = opened();
    emit('down', 'key', turn); emit('up', 'key', turn);
    await until2(() => /PAGE 2/.test(texts(turn)));
    out.stillOld = texts(4) === out.before;
    emit('down', 'key', 4); await wait(20); emit('up', 'key', 4);
    await wait(900); out.opened = opened() - had; out.now = texts(4);
    await press(5); await wait(200); out.then = opened() - had;`);
  assert.equal(out.stillOld, true);
  assert.notEqual(out.now, out.before);
  assert.deepEqual([out.opened, out.then], [0, 1]);
});

test('while the pad still marks the chat you left, keys that act on a chat do nothing but say so', { skip }, () => {
  const out = run(`
    const { sent, emit } = require(path.join(SRC, '..', 'tools', 'fake-pad.js'));
    const show = id => fs.appendFileSync(path.join(os.homedir(), 'Library/Logs/Claude/main.log'), '2026-12-31 22:00:00 [info] [CCD] LocalSessions.setFocusedSession: sessionId=local_' + id + '\\n');
    const marked = () => keys.flatMap((f, i) => (/stroke="#ffffff" stroke-width="12"/.test(f) ? [texts(i)] : [])).join();
    const ship = keys.findIndex((_, i) => /SHIP/.test(texts(i)));
    const typed = () => sent.filter(m => ['keys', 'type', 'seq'].includes(m.op)).length;
    const no = i => keys[i].includes('opacity="0.28"');
    require(path.join(SRC, '..', 'tools', 'fake-pad.js')).front('Claude', '/Applications/Claude.app');
    show('s1'); await until(() => /number 1\\b/.test(marked())); await wait(600);
    const set = pad.setKeyImage; const held = []; let slow = true; let asked = 0;
    pad.setKeyImage = function (i, image) { if (!slow || i === ship) return set.call(this, i, image); asked++; return new Promise(r => held.push(() => { set.call(this, i, image); r(true); })); };
    show('s2'); await until2(() => asked); await wait(100);
    out.stillOld = /number 1\\b/.test(marked());
    emit('down', 'key', ship); await wait(20); out.said = no(ship); emit('up', 'key', ship); await wait(400);
    emit('knob', 1); await wait(900); out.typed = typed();
    slow = false; held.forEach(f => f()); await wait(600);
    out.now = /number 2\\b/.test(marked());
    // Held while the chat changes: it was for the one marked when it went down.
    emit('down', 'key', ship); await wait(20); show('s1'); await until2(() => /number 1\\b/.test(marked())); emit('up', 'key', ship);
    await wait(500); out.held = typed();
    // The app is at the other chat already, and the deck has not read the sessions since.
    await wait(600); show('s2'); emit('down', 'key', ship); await until2(() => /number 2\\b/.test(marked())); emit('up', 'key', ship);
    await wait(500); out.early = typed(); show('s1'); await until2(() => /number 1\\b/.test(marked())); await wait(600);
    // The same for what a long press does: on Plan, Reject and Voice.
    const at = word => ['key', keys.findIndex((_, i) => texts(i).includes(word))];
    let on = 1;
    for (const c of [at('PLAN'), at('REJECT'), ['round', 0]]) {
      on = 3 - on;
      emit('down', ...c); await wait(900); show('s' + on); await until2(() => marked().includes('number ' + on)); emit('up', ...c);
      await wait(1800); // long enough for what was said to be sent
    }
    // Dictation goes on and off again, and nothing is sent.
    const did = sent.filter(m => ['keys', 'type', 'seq'].includes(m.op));
    out.long = did.length - 2; out.enter = did.some(m => /ENTER/.test(m.keys) || m.enter);
    const had = typed(); show('s1'); await until2(() => marked().includes('number 1')); await wait(600);
    await press(ship + 1); out.then = typed() - had;`);
  assert.deepEqual(out, { stillOld: true, said: true, typed: 0, now: true, held: 0, early: 0, long: 0, enter: false, then: 1 });
});

test('a key whose picture did not arrive, or has none yet, does nothing but say so', { skip }, () => {
  const out = run(`
    const { sent, emit } = require(path.join(SRC, '..', 'tools', 'fake-pad.js'));
    const turn = keys.findIndex((_, i) => /PAGE/.test(texts(i)));
    const opened = () => sent.filter(m => m.op === 'open').length;
    const tap = async n => { emit('down', 'key', n); await wait(20); emit('up', 'key', n); await wait(400); };
    const set = pad.setKeyImage; let fail = true;
    pad.setKeyImage = function (i, image) { if (i === 4 && fail) return Promise.resolve(false); return set.call(this, i, image); };
    out.old = texts(4); let had = opened();
    await tap(turn); await until2(() => /PAGE 2/.test(texts(turn))); await wait(300);
    out.stillOld = texts(4) === out.old;
    await tap(4); out.failed = opened() - had;
    fail = false; await wait(2500); // drawn again by itself
    out.fresh = texts(4) !== out.old;
    had = opened(); await tap(4); out.works = opened() - had;
    pad.setKeyImage = () => new Promise(() => {}); // unplugged and back: nothing has arrived yet
    emit('disconnected'); await wait(2600);
    had = opened(); await tap(4); out.none = opened() - had;`);
  assert.deepEqual(out, { old: out.old, stillOld: true, failed: 0, fresh: true, works: 1, none: 0 });
});
