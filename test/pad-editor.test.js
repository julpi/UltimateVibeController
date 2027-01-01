// Edit mode, the deck's side: what the window asks for and what it is told.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../src/locale');
const { createEditor } = require('../src/virtual-pad/editor');

function setup(t, config = {}, more = {}) {
  L.apply({ language: 'en' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-edit-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, 'config.json');
  const write = c => fs.writeFileSync(file, typeof c === 'string' ? c : JSON.stringify(c));
  write(config);
  const told = [];
  let ended = 0;
  const editor = createEditor({ file, send: m => told.push(m), faces: d => ({ key10: d.controls.key10.face }), saved: () => { ended++; }, log: () => {}, ...more });
  const say = m => { editor.receive({ op: 'edit', ...m }); return told.at(-1); };
  // The steps with a file take a moment: the answer once it is there.
  const wait = async m => {
    const before = told.length;
    say(m);
    return until(x => !x.busy, before);
  };
  const until = async (is, from = told.length) => {
    const found = () => told.slice(from).find(x => 'on' in x && is(x));
    while (!found()) await new Promise(done => setTimeout(done, 5));
    return found();
  };
  return { editor, say, wait, until, told, write, dir, read: () => JSON.parse(fs.readFileSync(file, 'utf8')), ended: () => ended };
}
const face = (s, id) => s.controls[id].name;

test('nothing is written before Save, and Cancel forgets it', t => {
  const { say, read, editor } = setup(t);
  assert.equal(say({ do: 'start' }).dirty, false);
  const s = say({ do: 'move', from: 'key10', to: 'key8' });
  assert.equal(s.dirty, true);
  assert.deepEqual([face(s, 'key8'), face(s, 'key10')], ['Ship', 'Approve']);
  assert.deepEqual(read(), {});
  assert.deepEqual(say({ do: 'cancel' }), { op: 'edit', on: false });
  assert.equal(editor.on(), false);
  assert.deepEqual(read(), {});
  assert.equal(face(say({ do: 'start' }), 'key8'), 'Approve');
});

test('Save writes the layout and ends', t => {
  const { say, read, ended } = setup(t, { brightness: 5 });
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  assert.deepEqual(say({ do: 'save' }), { op: 'edit', on: false });
  assert.equal(ended(), 1);
  assert.equal(read().layout.controls.key8.single, 'ship');
  assert.equal(read().brightness, 5);
});

test('a step that cannot be done says why, and changes nothing', t => {
  const { say } = setup(t);
  const { refused } = say({ do: 'start' });
  assert.equal(refused.needsKey, 'Only a key can show this');
  const s = say({ do: 'move', from: 'key2', to: 'round1' });
  assert.equal(s.said, refused.needsKey);
  assert.equal(s.dirty, false);
  assert.equal(s.targets.move.key2.round1, 'needsKey');
});

test('a save that fails keeps the draft and says why', t => {
  const { say, write, read, editor, ended } = setup(t);
  say({ do: 'start' });
  say({ do: 'remove', id: 'key10' });
  write({ layout: { controls: { key7: null } } });
  assert.match(say({ do: 'save' }).said, /changed in config\.json/);
  assert.ok(editor.on());
  assert.deepEqual(read(), { layout: { controls: { key7: null } } });
  write('{ "a": ');
  assert.match(say({ do: 'save' }).said, /^Not saved/);
  assert.equal(ended(), 0);
});

test('a file that cannot be read cannot be edited', t => {
  const { say, editor } = setup(t, '{ "a": ');
  const s = say({ do: 'start' });
  assert.equal(s.on, false);
  assert.match(s.said, /cannot be read/);
  assert.equal(editor.on(), false);
});

test('the menu of the selected button, in words', t => {
  const { say } = setup(t);
  say({ do: 'start' });
  let { selected } = say({ do: 'select', id: 'key14' });
  assert.equal(selected.name, 'Plan');
  const hold = selected.options.find(o => o.field === 'long');
  assert.deepEqual([hold.label, hold.value], ['Hold', 'code-review']);
  assert.deepEqual(hold.values[0], { value: null, label: 'Nothing' });
  assert.ok(hold.values.some(v => v.value === 'ship' && v.label === 'Ship'));
  ({ selected } = say({ do: 'set', id: 'key14', field: 'long', value: 'ship' }));
  assert.equal(selected.options.find(o => o.field === 'long').value, 'ship');
  // Moving it takes the selection along; taking it off ends it.
  assert.equal(say({ do: 'move', from: 'key14', to: 'key10' }).selected.id, 'key10');
  assert.equal(say({ do: 'remove', id: 'key10' }).selected, null);
  assert.equal(say({ do: 'select', id: 'knob' }).selected.options.length, 6);
  assert.equal(say({ do: 'select', id: null }).selected, null);
});

test('profiles wait for Save too, each with its own edits', t => {
  const { say, read } = setup(t, { layout: { version: 1, name: 'Everyday' } });
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  let s = say({ do: 'create' });
  assert.deepEqual(s.profiles, [{ id: '', name: 'Everyday', on: false }, { id: 'Everyday 2', name: 'Everyday 2', on: true }]);
  assert.equal(face(s, 'key8'), 'Ship');
  s = say({ do: 'rename', name: 'Reviews' });
  assert.equal(s.profiles[1].name, 'Reviews');
  assert.match(say({ do: 'rename', name: 'everyday' }).said, /taken/);
  say({ do: 'remove', id: 'key8' });
  s = say({ do: 'profile', id: '' });
  assert.equal(face(s, 'key8'), 'Ship');
  s = say({ do: 'profile', id: 'Reviews' });
  assert.equal(face(s, 'key8'), 'Empty');
  assert.deepEqual(read(), { layout: { version: 1, name: 'Everyday' } });
  say({ do: 'save' });
  assert.equal(read().profile, 'Reviews');
  assert.equal(read().layout.controls.key8.single, 'ship');
  assert.equal(read().profiles.Reviews.controls.key8, null);
  say({ do: 'start' });
  s = say({ do: 'delete' });
  assert.deepEqual(s.profiles.map(p => p.name), ['Everyday']);
  say({ do: 'save' });
  assert.deepEqual([read().profile, read().profiles], ['', {}]);
});

test('undoing by hand leaves nothing to save', t => {
  const { say, read } = setup(t);
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  assert.equal(say({ do: 'move', from: 'key10', to: 'key8' }).dirty, false);
  say({ do: 'save' });
  assert.deepEqual(read(), {});
});

test('faces are sent when they change, and an app with buttons of its own is told', t => {
  const { say, told, editor } = setup(t, { layout: { apps: { codex: { controls: { key7: null } } } } });
  const s = say({ do: 'start' });
  assert.match(s.note, /^Codex has/);
  const faces = () => told.filter(m => m.faces).map(m => m.faces);
  assert.deepEqual(faces(), [{ key10: 'ship' }]);
  editor.refresh();
  assert.equal(faces().length, 1);
  say({ do: 'remove', id: 'key10' });
  assert.deepEqual(faces().at(-1), { key10: 'blank' });
});

test('what makes no sense is ignored', t => {
  const { say, told, editor } = setup(t);
  say({ do: 'save' });
  assert.equal(told.length, 0);
  say({ do: 'start' });
  for (const m of [{ do: 'nope' }, { do: 'constructor' }, { do: 'move' }, { do: 'set', id: 'key7', field: 'constructor', value: {} }, { do: 'place', item: null, to: 'key7' }, { do: 'profile', id: 'x' }, { do: 'pages', pages: 'a' }, { do: 'select', id: 'toString' }]) {
    assert.equal(say(m).dirty, false, JSON.stringify(m));
  }
  assert.ok(editor.on());
});

test('with several pads, editing changes the one it is for', t => {
  const ship = { version: 1, controls: { key7: { single: 'ship' } } };
  const first = { pads: { 'n1-a': { name: 'Desk', layout: ship } } };
  const { say, read } = setup(t, first, { pad: () => 'virtual', pads: () => [{ id: 'n1-a', name: 'Desk' }, { id: 'virtual', name: 'Virtual Pad' }] });
  const s = say({ do: 'start' });
  assert.equal(s.pad.name, 'Virtual Pad');
  assert.deepEqual(s.pad.others, [{ id: 'n1-a', name: 'Desk' }]);
  assert.equal(s.pad.undo, false);
  say({ do: 'move', from: 'key10', to: 'key8' });
  say({ do: 'save' });
  assert.deepEqual(read().pads['n1-a'], first.pads['n1-a']);
  assert.equal(read().layout, undefined);
  assert.equal(read().pads.virtual.layout.controls.key8.single, 'ship');
});

test('copying another pad is part of the draft, and can be undone after Save too', t => {
  const at = single => ({ version: 1, controls: { key8: { face: single, single } } });
  const { say, read } = setup(t, { pads: { a: { layout: at('ship') }, b: { layout: at('stop') } } }, { pad: () => 'b', pads: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
  const was = read();
  assert.equal(face(say({ do: 'start' }), 'key8'), 'Stop');
  let s = say({ do: 'copyFrom', id: 'a' });
  assert.deepEqual([face(s, 'key8'), s.dirty, s.pad.undo], ['Ship', true, true]);
  assert.deepEqual(read(), was);
  say({ do: 'save' });
  assert.equal(read().pads.b.layout.controls.key8.single, 'ship');
  say({ do: 'start' });
  s = say({ do: 'undoCopy' });
  assert.equal(face(s, 'key8'), 'Stop');
  say({ do: 'save' });
  assert.equal(read().pads.b.layout.controls.key8.single, 'stop');
  say({ do: 'start' });
  assert.equal(say({ do: 'copyFrom', id: 'nope' }).dirty, false);
  assert.equal(say({ do: 'copyFrom', id: 'b' }).dirty, false);
});

test('with one pad there is nothing to copy', t => {
  const { say } = setup(t);
  assert.deepEqual(say({ do: 'start' }).pad, { name: '', others: [], undo: false });
});

test('saving to a file and loading it, as part of the draft', async t => {
  const { say, wait, read, dir } = setup(t);
  const out = path.join(dir, 'mine.json');
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  let s = await wait({ do: 'saveFile', path: out });
  assert.deepEqual([s.said, s.fine], ['Saved to mine.json.', true]);
  say({ do: 'cancel' });
  assert.deepEqual(read(), {});
  assert.equal(face(say({ do: 'start' }), 'key8'), 'Approve');
  s = await wait({ do: 'loadFile', path: out });
  assert.deepEqual([face(s, 'key8'), s.dirty, s.pad.undo, s.fine], ['Ship', true, true, true]);
  assert.deepEqual(read(), {});
  say({ do: 'save' });
  assert.equal(read().layout.controls.key8.single, 'ship');
  say({ do: 'start' });
  assert.equal(face(say({ do: 'undoCopy' }), 'key8'), 'Approve');
});

test('a file with a mistake changes nothing and says which', async t => {
  const { say, wait, dir } = setup(t);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{"format":"vibe-controller-pad","version":1,"layout":{"version":1,"controls":{"key7":{"single":"launch"}}}}');
  say({ do: 'start' });
  const s = await wait({ do: 'loadFile', path: bad });
  assert.match(s.said, /^bad\.json was not loaded: .*key7/);
  assert.deepEqual([s.fine, s.dirty], [undefined, false]);
  assert.match((await wait({ do: 'loadFile', path: path.join(dir, 'none.json') })).said, /^none\.json was not loaded/);
  assert.match((await wait({ do: 'saveFile', path: path.join(dir, 'no/such/x.json') })).said, /^Not saved/);
  assert.match((await wait({ do: 'loadFile' })).said, /was not loaded/);
});

test('pictures of a loaded file go again when it is not kept', async t => {
  const { say, wait, dir, editor } = setup(t, { layout: { version: 1, controls: { key7: { single: 'new', image: 'a.svg' } } } });
  const files = () => (fs.existsSync(path.join(dir, 'pictures')) ? fs.readdirSync(path.join(dir, 'pictures')).length : 0);
  fs.writeFileSync(path.join(dir, 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
  const out = path.join(dir, 'mine.json');
  say({ do: 'start' });
  await wait({ do: 'saveFile', path: out });
  await wait({ do: 'loadFile', path: out });
  assert.equal(files(), 1);
  say({ do: 'cancel' });
  assert.equal(files(), 0);
  say({ do: 'start' });
  await wait({ do: 'loadFile', path: out });
  editor.closed();
  assert.equal(files(), 0);
  say({ do: 'start' });
  await wait({ do: 'loadFile', path: out });
  say({ do: 'save' });
  assert.equal(files(), 1);
});

test('while a file is loaded only Cancel works: Save never keeps what the window has not shown', async t => {
  const { say, wait, until, read, dir, editor, told } = setup(t);
  const out = path.join(dir, 'mine.json');
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  await wait({ do: 'saveFile', path: out });
  say({ do: 'cancel' });
  say({ do: 'start' });
  say({ do: 'set', id: 'key9', field: 'label', value: 'Mine' }); // something to save
  const s = say({ do: 'loadFile', path: out });
  assert.deepEqual([s.busy, s.fine, s.said], [true, undefined, 'Loading mine.json…']);
  for (const m of [{ do: 'save' }, { do: 'move', from: 'key7', to: 'key9' }, { do: 'undoCopy' }, { do: 'loadFile', path: out }]) assert.equal(say(m).busy, true, m.do);
  editor.retell();
  assert.equal(told.at(-1).busy, true);
  const loaded = await until(m => !m.busy);
  assert.deepEqual([loaded.on, loaded.fine, loaded.dirty, face(loaded, 'key8'), face(loaded, 'key7')], [true, true, true, 'Ship', 'New']);
  assert.deepEqual(read(), {}, 'nothing is saved by a Save from before');
  assert.equal(say({ do: 'save' }).on, false);
  assert.equal(read().layout.controls.key8.single, 'ship');
  // Loaded again, but cancelled before it is there.
  say({ do: 'start' });
  say({ do: 'undoCopy' });
  say({ do: 'loadFile', path: out });
  assert.deepEqual(say({ do: 'cancel' }), { op: 'edit', on: false });
  assert.equal(say({ do: 'start' }).busy, undefined);
  const after = await wait({ do: 'saveFile', path: out });
  assert.equal(after.dirty, false, 'the cancelled one came into nothing');
});

test('a file that cannot be loaded leaves the draft, and Save works again', async t => {
  const { say, wait, read, dir } = setup(t);
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  const s = await wait({ do: 'loadFile', path: path.join(dir, 'none.json') });
  assert.deepEqual([s.busy, s.dirty, face(s, 'key8')], [undefined, true, 'Ship']);
  assert.match(s.said, /was not loaded/);
  say({ do: 'save' });
  assert.equal(read().layout.controls.key8.single, 'ship');
});

test('what is asked while a file is written waits for it, but a Save after a load that waited does not count', async t => {
  const { say, until, read, dir, told } = setup(t);
  const out = path.join(dir, 'mine.json');
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  say({ do: 'saveFile', path: out });
  say({ do: 'loadFile', path: out });
  say({ do: 'save' });
  await until(m => m.busy);
  const s = await until(m => !m.busy && /is loaded/.test(m.said));
  assert.equal(s.on, true);
  assert.ok(!told.some(m => m.on === false));
  assert.deepEqual(read(), {});
});

test('a big file holds up nothing else', async t => {
  const { say, wait, dir } = setup(t);
  const picture = i => Buffer.concat([Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><!--${i}-->`), Buffer.alloc(2e6, 32), Buffer.from('</svg>')]);
  for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(dir, `p${i}.svg`), picture(i));
  const section = { version: 1, controls: Object.fromEntries([7, 8, 9, 10, 11, 12, 13, 14].map((k, i) => [`key${k}`, { face: 'blank', image: `p${i}.svg` }])) };
  const profiles = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`P${i}`, section]));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ layout: section, profiles }));
  say({ do: 'start' });
  const out = path.join(dir, 'big.json');
  for (const m of [{ do: 'saveFile', path: out }, { do: 'loadFile', path: out }]) {
    let last = performance.now();
    let gap = 0;
    const look = () => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; };
    const timer = setInterval(look, 5);
    const s = await wait(m);
    look();
    clearInterval(timer);
    assert.equal(s.fine, true, s.said);
    assert.ok(gap < 150, `${m.do}: nothing else for ${Math.round(gap)} ms`);
  }
  assert.ok(fs.statSync(out).size > 20e6);
});

test('a file that gave a key that approves another look: it is loaded without, and the window says so', async t => {
  const { say, wait, dir } = setup(t, { layout: { version: 1, controls: { key8: { single: 'approve', label: 'Yes' } } } });
  const out = path.join(dir, 'mine.json');
  say({ do: 'start' });
  await wait({ do: 'saveFile', path: out });
  const s = await wait({ do: 'loadFile', path: out });
  assert.match(s.said, /^mine\.json is loaded.*approve/);
  assert.equal(say({ do: 'select', id: 'key8' }).selected.options.find(o => o.field === 'label').value, null);
});

test('a configuration is never saved over config.json, by any name it goes by', async t => {
  const { say, wait, read, dir } = setup(t, { brightness: 5, remotes: { x: 1 } });
  const config = path.join(dir, 'config.json');
  fs.symlinkSync(config, path.join(dir, 'link.json'));
  fs.linkSync(config, path.join(dir, 'twin.json'));
  fs.symlinkSync(dir, path.join(dir, 'folder'));
  say({ do: 'start' });
  say({ do: 'move', from: 'key10', to: 'key8' });
  const refused = async name => {
    const s = await wait({ do: 'saveFile', path: path.join(dir, name) });
    assert.match(s.said, /^Not saved: .*another name/, name);
    assert.equal(s.fine, undefined);
  };
  for (const name of ['config.json', 'Config.JSON', 'folder/config.json', 'link.json', 'twin.json', 'folder/../config.json']) await refused(name);
  assert.deepEqual(read(), { brightness: 5, remotes: { x: 1 } });
  // Nor put there when there is none.
  fs.rmSync(config);
  for (const name of ['config.json', 'link.json']) await refused(name);
  assert.equal(fs.existsSync(config), false);
  assert.equal((await wait({ do: 'saveFile', path: path.join(dir, 'mine.json') })).fine, true);
});
