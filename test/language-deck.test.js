// The whole deck with a made-up pad and menu bar: a pick in the Language or Region menu shows on
// the pad and in the menu at once, without a restart.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

test('picking a language and a region from the menu', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-'));
  const stdout = await new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, '../tools/sim-language.js')],
    { env: { ...process.env, HOME: home }, timeout: 15000 }, (e, o, err) => (e ? no(new Error(`${e.message}\n${o}\n${err}`)) : ok(o))));
  const log = fs.readFileSync(path.join(home, 'Library/Application Support/ClaudeDeck/deck.log'), 'utf8');
  fs.rmSync(home, { recursive: true, force: true });
  assert.match(stdout, /^RESULT /m, `${stdout}\n${log}`);
  const out = JSON.parse(stdout.split('\n').find(l => l.startsWith('RESULT ')).slice(7));
  t.diagnostic(`time to the last image: ${JSON.stringify(out.ms)}`);
  // German is not there: English, with German formats.
  assert.deepEqual(out.start.approve, ['APPROVE']);
  assert.deepEqual(out.start.ticked, ['system', 'system']);
  assert.match(out.start.example, /31\.12\.2026.*1\.234,56/);
  assert.deepEqual(out.italian.approve, ['APPROVA']);
  assert.deepEqual(out.italian.voice, ['VOCE']);
  assert.notEqual(out.italian.title, out.start.title);
  assert.equal(out.italian.germany, 'Germania');
  assert.deepEqual(out.italian.ticked, ['it', 'system']);
  assert.deepEqual(out.region.ticked, ['it', 'US']);
  assert.match(out.region.example, /12\/31\/2026.*1,234\.56/);
  assert.deepEqual(JSON.parse(out.config), { brightness: 42, language: 'it', region: 'US' });
  assert.equal(out.untouched, true);
  assert.deepEqual(out.system.ticked, ['system', 'system']);
  assert.deepEqual(out.system.approve, ['APPROVE']);
  assert.deepEqual(out.systemChanged.approve, ['APPROVA']);
  assert.match(out.systemChanged.example, /31\/12\/2026.*1\.234,56/);
  assert.deepEqual(out.profiles, {
    none: ['language', 'region'], menu: [['Standard', true], ['Più veloce', false]], before: ['NUOVA'], after: ['PUBBLICA'], ticked: [false, true], file: 'Più veloce',
  });
  assert.deepEqual(out.broken.approve, ['APPROVA']);
  assert.match(out.broken.line, /^error config\.json non si legge/);
  assert.equal(out.broken.file, '{ "language": "en"');
  assert.ok(!/uncaught|unhandled/.test(log), log);
});
