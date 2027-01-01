// Pictures on keys: read, scaled and checked once, then watched; and the faces they go on.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../src/render');
const { createPictures, MAX_BYTES } = require('../src/pictures');

const svg = color => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="${color}"/></svg>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Pokes `p` while waiting, as the deck's refresh does: macOS can drop a watch event under load.
async function until(fn, p) {
  for (const end = Date.now() + 3000; Date.now() < end; await sleep(20)) { if (fn()) return true; p.poke(); }
  return false;
}
function setup(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-pics-'));
  const logs = [];
  const p = createPictures({ dir, log: m => logs.push(m), debounceMs: 20, ...opts });
  t.after(() => { p.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, logs, p };
}
// The colour in the middle of a face, as [r, g, b].
function pixel(face, x = 0.5, y = 0.5) {
  const { data, width, height } = R.toRgba(face);
  const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
  return [...data.subarray(i, i + 3)];
}

test('PNG, JPEG and SVG load; a missing, broken, foreign or oversized file is named and gives none', t => {
  const { dir, logs, p } = setup(t);
  fs.writeFileSync(path.join(dir, 'a.svg'), svg('#00ff00'));
  fs.writeFileSync(path.join(dir, 'a.png'), R.toPng(R.frame('')));
  fs.writeFileSync(path.join(dir, 'a.jpg'), R.toJpeg(R.frame('')));
  fs.writeFileSync(path.join(dir, 'text.png'), 'hello');
  fs.writeFileSync(path.join(dir, 'cut.png'), R.toPng(R.frame('')).subarray(0, 40));
  fs.writeFileSync(path.join(dir, 'big.png'), Buffer.alloc(MAX_BYTES + 1));
  // This one makes resvg abort the process that draws it.
  fs.writeFileSync(path.join(dir, 'abort.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><circle cx="-900" r="5" opacity="0.5"/></svg>');
  const names = ['a.svg', 'a.png', 'a.jpg', 'text.png', 'cut.png', 'big.png', 'none.png', 'abort.svg'];
  p.use(Object.fromEntries(names.map((image, i) => [`key${i + 1}`, { image }])), { wait: true });
  for (const n of names.slice(0, 3)) assert.match(p.get('image', n), /^data:image\/png;base64,/, n);
  for (const n of names.slice(3)) assert.equal(p.get('image', n), null, n);
  assert.equal(logs.length, 5, logs.join(' | '));
  assert.match(logs.find(l => l.includes('big.png')), /over the 2 MB limit/);
  assert.match(logs.find(l => l.includes('none.png')), /no such file/);
});

test('pictures can be read without keeping the deck waiting', async t => {
  let changes = 0;
  const { dir, logs, p } = setup(t, { changed: () => { changes++; } });
  const names = ['a.svg', 'b.svg', 'c.svg', 'none.svg'];
  for (const n of names.slice(0, 3)) fs.writeFileSync(path.join(dir, n), svg('#00ff00'));
  const at = Date.now();
  p.use(Object.fromEntries(names.map((image, i) => [`key${i + 1}`, { image }])));
  // Nor does Save, which asks for them again before they are there.
  p.use(Object.fromEntries(names.map((image, i) => [`key${i + 1}`, { image }])));
  assert.ok(Date.now() - at < 100, `${Date.now() - at} ms`);
  assert.ok(await until(() => names.slice(0, 3).every(n => p.get('image', n)), p));
  assert.ok(changes > 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /none\.svg: no such file/);
});

test('a picture that changes, or turns up in a folder made later, is read again', async t => {
  let changes = 0;
  const { dir, p } = setup(t, { changed: () => { changes++; } });
  fs.writeFileSync(path.join(dir, 'a.svg'), svg('#00ff00'));
  p.use({ key1: { image: 'a.svg' }, key2: { icon: 'icons/b.svg' } }, { wait: true });
  const before = p.get('image', 'a.svg');
  assert.equal(p.get('icon', 'icons/b.svg'), null);
  fs.writeFileSync(path.join(dir, 'a.svg'), svg('#ff0000 '.trim()) + ' ');
  assert.ok(await until(() => p.get('image', 'a.svg') !== before, p));
  fs.mkdirSync(path.join(dir, 'icons'));
  await sleep(100);
  fs.writeFileSync(path.join(dir, 'icons', 'b.svg'), svg('#0000ff'));
  assert.ok(await until(() => p.get('icon', 'icons/b.svg'), p));
  assert.ok(changes >= 2);
  // Other files in the folder, such as the deck's log, do not count.
  const n = changes;
  fs.writeFileSync(path.join(dir, 'deck.log'), 'x');
  await sleep(100);
  assert.equal(changes, n);
});

test('a full picture fills the key, with its name on a dark band', () => {
  const uri = R.shrinkPicture(`data:image/svg+xml;base64,${Buffer.from(svg('#00ff00')).toString('base64')}`, 'image');
  assert.deepEqual(pixel(R.pictureFace(uri, 'Ship')), [0, 255, 0]);
  const band = pixel(R.pictureFace(uri, 'Ship'), 0.5, 0.7);
  assert.ok(band[1] < 110, `band ${band}`);
  assert.deepEqual(pixel(R.pictureFace(uri, ''), 0.5, 0.7), [0, 255, 0], 'no name, no band');
});

test('behind a live face the picture shows, faintly, on dark and light faces', () => {
  const uri = R.shrinkPicture(`data:image/svg+xml;base64,${Buffer.from(svg('#00ff00')).toString('base64')}`, 'image');
  const slot = R.slotFace({ state: 'idle', title: '', project: '', since: Date.now(), index: 0 }, 0);
  const faces = {
    slot, empty: R.slotFace(null, 0), offline: R.offlineFace('x'),
    model: R.modelFace('claude-opus-5', false), effort: R.effortFace('high', false, 0),
    next: R.commandFace('next', 'All clear'), project: R.projectFace('', 0, 1, 0, 0), page: R.pageFace(0, 1, 0, null),
  };
  for (const [name, face] of Object.entries(faces)) {
    const behind = R.behindFace(face, uri);
    const [r0, g0, b0] = pixel(face, 0.12, 0.5);
    const [r1, g1, b1] = pixel(behind, 0.12, 0.5);
    const tint = (g1 - (r1 + b1) / 2) - (g0 - (r0 + b0) / 2);
    assert.ok(tint > 25 && tint < 160, `${name}: tint ${tint}`);
  }
});

test('every strip widget draws one picture per screen it covers', () => {
  const { STRIP_FACES } = require('../src/layout');
  const data = { tick: 1, level: 'high', model: 'opus 5', project: 'a-rather-long-name', waiting: 2, waitingTitle: 'Approve <this>', sessions: ['working', null, 'input'], page: 1, pages: 3, overflow: 4, providerLabel: 'CLAUDE', providerAccent: '#d97757' };
  for (const face of STRIP_FACES) for (const d of [data, {}]) for (const span of [1, 2, 3]) {
    const parts = R.stripWidget(face, d, span);
    assert.equal(parts.length, span, face);
    for (const part of parts) assert.ok(R.toPng(part).length > 100, `${face} ${span}`);
    assert.equal(new Set(parts).size, face === 'blank' ? 1 : span, face);
  }
});

test('the three widgets of the default layout look as they did', () => {
  for (const face of ['voice', 'stop', 'effort']) assert.deepEqual(R.stripWidget(face, { level: 'high' }), [R.stripFace(face, { level: 'high' })]);
});

test('a wide effort widget uses the effort colour scale, hollow while the pick is pending', () => {
  const wide = pending => R.stripWidget('effort', { level: 'xhigh', pending, efforts: R.EFFORTS, providerAccent: '#123456' }, 3).join('');
  const red = R.effortColor('xhigh', R.EFFORTS);
  assert.ok(wide(false).includes(`fill="${red}"`));
  assert.ok(!wide(false).includes('fill-opacity="0.25"'));
  assert.ok(wide(true).includes(`fill-opacity="0.25" stroke="${red}"`));
});
