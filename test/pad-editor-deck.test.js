// Edit mode in the whole deck, on the simulator: what it costs the pad.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const F = require('../src/pad-files');
const { startSim } = require('../tools/sim');

// The longest the deck leaves something waiting while a file is loaded and saved, in ms.
async function longestWait(file) {
  const sim = await startSim();
  try {
    let told = null;
    sim.onWindow = m => { if (m.op === 'edit' && 'on' in m) told = m; };
    const edit = async (m, ok) => { told = null; await sim.window({ op: 'edit', ...m }); await sim.until(() => told && ok(told)); };
    await sim.window({ op: 'open' });
    await edit({ do: 'start' }, m => m.on);

    // How long the deck leaves something waiting, all the while.
    let longest = 0;
    let over = false;
    const asking = (async () => {
      while (!over) {
        const at = performance.now();
        await sim.faults();
        longest = Math.max(longest, performance.now() - at);
        await new Promise(done => setTimeout(done, 2));
      }
    })();
    await edit({ do: 'loadFile', path: file }, m => m.fine);
    await edit({ do: 'save' }, m => m.on === false);
    await sim.until(() => ['key7', 'key8', 'key9', 'key10'].every(id => /<image/.test(sim.svg(id))));
    await new Promise(done => setTimeout(done, 1000)); // the folder's watch, and the pictures of the other app
    over = true;
    await asking;
    return longest;
  } finally { await sim.stop(); }
}

test('a loaded file with new pictures, for this app and for another, holds up no press, Save included', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-edit-deck-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const keys = ids => Object.fromEntries(ids.map(id => {
    fs.writeFileSync(path.join(dir, `${id}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#1${id.slice(3).padStart(2, '0')}"/></svg>`);
    return [id, { face: 'blank', image: `${id}.svg` }];
  }));
  const file = path.join(dir, 'mine.json');
  const layout = { version: 1, controls: keys(['key7', 'key8', 'key9', 'key10']), apps: { codex: { controls: keys(['key11', 'key12', 'key13', 'key14']) } } };
  fs.writeFileSync(file, F.write({ layout }, undefined, dir).text);

  // A computer busy with other tests adds its own waits, but not every time.
  const waits = [];
  while (waits.length < 3 && !waits.some(ms => ms < 200)) waits.push(Math.round(await longestWait(file)));
  assert.ok(waits.some(ms => ms < 200), `${waits.join(', ')} ms`);
});
