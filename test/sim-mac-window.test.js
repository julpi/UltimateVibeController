// The simulator in the Mac's own window: `npm run sim -- --window` puts the menu bar helper beside the
// simulated deck. The helper here is a stand-in, since only a Mac builds the real one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startSim } = require('../tools/sim');
const { options } = require('../tools/sim/browser');
const { openWindow } = require('../tools/sim/mac-window');

test('--window needs no value', () => {
  assert.equal(options(['--window', '--scenario', 'quiet']).window, true);
  assert.equal(options([]).window, false);
});

test('the window opens at once, shows the deck, presses its keys, and Quit ends it', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const helper = path.join(dir, 'helper.js');
  // Writes down what it is told; once it has a face it presses New, then quits.
  fs.writeFileSync(helper, `#!${process.execPath}
    const fs = require('node:fs');
    const told = ${JSON.stringify(path.join(dir, 'told'))};
    fs.writeFileSync(told + '.page', fs.readFileSync(process.argv[process.argv.indexOf('--pad') + 1]));
    let pressed = false;
    require('node:readline').createInterface({ input: process.stdin }).on('line', l => {
      fs.appendFileSync(told, l + '\\n');
      if (l === 'open pad') console.log('pad {"op":"open"}');
      if (l.includes('"screens"') && !pressed) {
        pressed = true;
        console.log('pad {"op":"down","control":"key7"}\\npad {"op":"up","control":"key7"}');
        setTimeout(() => console.log('quit'), 1500);
      }
    }).on('close', () => process.exit());`, { mode: 0o755 });
  const sim = await startSim({ sessions: [{ id: 'a', title: 'Fix the login page' }] });
  t.after(() => sim.stop());
  const window = openWindow(sim, helper);
  t.after(() => window.close());
  await window.over;
  const told = fs.readFileSync(path.join(dir, 'told'), 'utf8');
  assert.match(told, /^open pad\n/);
  assert.match(told, /Fix the/);
  assert.match(fs.readFileSync(path.join(dir, 'told.page'), 'utf8'), /<title>/);
  assert.ok(sim.log.some(l => /gesture single on key7/.test(l)), sim.log.slice(-5).join('\n'));
});
