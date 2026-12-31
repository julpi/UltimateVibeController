// The Easter egg: one of two shows at random, and the one where the screens shatter and fall.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/render');
const protocol = require('../src/protocol');
const { createShow } = require('../src/easter-egg');
const { Fireworks } = require('../src/fireworks');
const { Shatter } = require('../src/shatter');

const COLS = 3, ROWS = 5, STRIPS = 3, FRAME = 120;
// A repeatable random, so that a failure can be run again.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const plain = color => R.frame(`<rect width="144" height="144" fill="${color}"/>`);
const make = (seed = 1, strips = STRIPS) => new Shatter(COLS, ROWS, strips, { random: seeded(seed) });

// Runs the show as the deck does: a step, then every screen. frame(show, screens, ms) sees each one.
function play(show, frame, faceOf = () => plain('#fff')) {
  let ms = 0;
  for (; show.active && ms < 20000; ms += FRAME) {
    show.step(1000 + ms);
    const strips = Array.from({ length: show.stripCount }, (_, i) => show.applyStrip(faceOf(-1, i), i));
    const keys = Array.from({ length: COLS * ROWS }, (_, i) => {
      const row = Math.floor(i / COLS), col = i % COLS;
      return show.apply(faceOf(row, col), row, col);
    });
    frame(show, { strips, keys }, ms);
  }
  return ms;
}
// How much of a face is lit, 0..1, on one colour channel.
function lit(svg, channel = 0) {
  const { data } = R.toRgba(svg);
  let n = 0;
  for (let i = channel; i < data.length; i += 4) if (data[i] > 60) n++;
  return n / (data.length / 4);
}
const area = p => Math.abs(p.reduce((a, [x, y], i) => {
  const [u, v] = p[(i + 1) % p.length];
  return a + x * v - u * y;
}, 0)) / 2;

test('the Easter egg is the fireworks or the shattering, each half of the time', () => {
  const show = random => createShow({ cols: COLS, rows: ROWS, strips: STRIPS, random });
  assert.ok(show(() => 0).show instanceof Fireworks);
  assert.ok(show(() => 0.49).show instanceof Fireworks);
  assert.ok(show(() => 0.5).show instanceof Shatter);
  assert.ok(show(() => 0.99).show instanceof Shatter);
  assert.equal(createShow({ cols: COLS, rows: ROWS, strips: STRIPS, only: 'shatter', random: () => 0 }).name, 'shatter');
  assert.equal(show(() => 0).name, 'fireworks');
  assert.equal(show(() => 0.99).name, 'shatter');
});

test('the pieces make up the whole glass, strip and gaps included', () => {
  for (const strips of [STRIPS, 0]) {
    for (let seed = 1; seed <= 20; seed++) {
      const s = make(seed, strips);
      const whole = s.W * (s.H - s.top);
      const sum = s.pieces.reduce((a, p) => a + area(p.points), 0);
      assert.ok(Math.abs(sum - whole) < whole * 1e-6, `seed ${seed}: ${sum} of ${whole}`);
      assert.ok(s.pieces.length >= 30, `seed ${seed}: ${s.pieces.length} pieces`);
    }
  }
});

test('at the hit the faces are still there, whole, behind the cracks', () => {
  const s = make();
  s.step(1000);
  const out = Array.from({ length: COLS * ROWS }, (_, i) => s.apply(plain('#ff0000'), Math.floor(i / COLS), i % COLS));
  for (const o of out) assert.ok(lit(o) > 0.5);
  assert.ok(out.some(o => lit(o, 1) > 0), 'the cracks and the flash are white, so they show on green');
});

test('a face is drawn once, and again only when it changes before the glass breaks', () => {
  const s = make();
  const text = word => R.frame(`<text x="10" y="80" fill="#fff">${word}</text>`);
  s.step(1000);
  const first = s.apply(text('Ship'), 0, 0);
  assert.ok(!first.includes('<text'), 'no text to lay out again in every frame');
  s.step(1000 + FRAME);
  assert.notEqual(s.apply(text('Stop'), 0, 0), first);
  assert.equal(s.faces.get('key:0:0').svg, text('Stop'));
});

test('a piece falls faster and faster, and those near the hit go first', () => {
  const s = make();
  const seen = new Map(s.pieces.map(p => [p, []]));
  play(s, () => { for (const [p, ys] of seen) ys.push(p.dy); });
  for (const [p, ys] of seen) {
    const moving = ys.filter((y, i) => i && y !== ys[i - 1]);
    const steps = moving.slice(1).map((y, i) => y - moving[i]);
    for (let i = 1; i < steps.length; i++) assert.ok(steps[i] > steps[i - 1], 'speeds up');
    assert.ok(ys.at(-1) > 0, 'ends below where it was');
    assert.ok(p.release > 0);
  }
  const byDistance = [...s.pieces].sort((a, b) => a.distance - b.distance);
  const mean = a => a.reduce((n, p) => n + p.release, 0) / a.length;
  const third = Math.floor(byDistance.length / 3);
  assert.ok(mean(byDistance.slice(0, third)) < mean(byDistance.slice(-third)));
});

test('a piece takes its part of the picture along, over the screens below', () => {
  // Only the top row is lit, so light on the bottom row has fallen there.
  let most = 0;
  play(make(3), (s, { keys }) => { most = Math.max(most, ...keys.slice(-COLS).map(k => lit(k))); },
    row => plain(row === 0 ? '#ff0000' : '#000000'));
  assert.ok(most > 0.05, `at most ${most} of a bottom key was lit`);
});

test('it ends with every screen dark, within six seconds', () => {
  let last;
  const ms = play(make(4), (s, screens) => { last = screens; });
  assert.ok(ms > 2000 && ms < 6000, `${ms} ms`);
  for (const svg of [...last.strips, ...last.keys]) assert.equal(lit(svg), 0);
});

test('every frame can be drawn and fits what the pad takes', () => {
  // resvg aborts the whole process on some shapes outside the picture, so the frames are drawn.
  const face = (row, col) => R.commandFace(['new', 'ship', 'stop'][col], `Key ${row}`);
  for (const [seed, strips] of [[5, STRIPS], [6, STRIPS], [7, 0]]) {
    play(make(seed, strips), (s, { strips: top, keys }) => {
      for (const svg of keys) assert.ok(protocol.encodeImage(svg).length <= protocol.MAX_JPEG);
      for (const svg of top) assert.ok(protocol.encodeImage(svg, protocol.stripPx).length <= protocol.MAX_JPEG);
    }, face);
  }
});
