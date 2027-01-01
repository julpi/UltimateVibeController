// The menu bar helper is built on the Mac by the deck. A build that fails must not cost the menu bar
// icon: the helper from before stays in use, and the log says why.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readyHelper } = require('../src/menubar-build');

// `built`: the source the helper there was built from, '' when that is not known.
function rig({ built = null, compile }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-'));
  const src = path.join(dir, 'DeckMenu.swift');
  const bin = path.join(dir, 'menubar', 'DeckMenu');
  fs.writeFileSync(src, 'new source');
  if (built !== null) {
    fs.mkdirSync(path.dirname(bin));
    fs.writeFileSync(bin, 'old helper');
    if (built) fs.writeFileSync(`${bin}.source`, crypto.createHash('sha256').update(built).digest('hex'));
  }
  const r = { log: [], compiled: 0, src, bin };
  const execFile = (cmd, args, opts, done) => {
    assert.equal(cmd, '/usr/bin/swiftc');
    r.compiled++;
    setImmediate(() => compile(args[args.indexOf('-o') + 1], done));
  };
  r.ready = new Promise(ok => readyHelper({ src, bin, execFile, log: m => r.log.push(m) }, ok));
  r.held = () => fs.readFileSync(bin, 'utf8');
  r.end = () => { const left = fs.readdirSync(path.dirname(bin)); fs.rmSync(dir, { recursive: true }); return left; };
  return r;
}
const works = (out, done) => { fs.writeFileSync(out, 'new helper'); done(null, '', ''); };
const breaks = (out, done) => { fs.writeFileSync(out, 'half a'); done(Object.assign(new Error('Command failed: /usr/bin/swiftc\nerror: no such module'), { code: 1 }), '', 'error: no such module\nnote: see here\n'); };

test('a helper built from this very source is used as it is, whatever the files\' dates', async () => {
  const r = rig({ built: 'new source', compile: works });
  assert.equal(await r.ready, true);
  assert.deepEqual([r.compiled, r.held()], [0, 'old helper']);
  r.end();
});

test('an old or missing one is built, and only a finished build takes its place', async () => {
  for (const built of ['old source', '', null]) {
    const r = rig({ built, compile: works });
    assert.equal(await r.ready, true);
    assert.deepEqual([r.compiled, r.held()], [1, 'new helper']);
    let again = false;
    readyHelper({ src: r.src, bin: r.bin, execFile: () => assert.fail('built twice'), log() {} }, ok => { again = ok; });
    assert.equal(again, true);
    assert.deepEqual(r.end(), ['DeckMenu', 'DeckMenu.source']);
  }
});

test('when the build fails the helper from before stays, and the log has the compiler\'s own words', async () => {
  const r = rig({ built: 'old source', compile: breaks });
  assert.equal(await r.ready, true);
  assert.equal(r.held(), 'old helper');
  assert.match(r.log.join('\n'), /no such module[\s\S]*see here/);
  assert.deepEqual(r.end(), ['DeckMenu', 'DeckMenu.source']); // still the old source's: the next start tries again
});

test('no helper at all and a failed build: there is none to start', async () => {
  const r = rig({ compile: breaks });
  assert.equal(await r.ready, false);
  assert.deepEqual(r.end(), []);
});
