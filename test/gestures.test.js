// Gesture resolution: single, double, triple and long press, the fallback to a lower tap count,
// absorbed extra taps, and the hold cancel. No pad needed: presses are fed straight in.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createGestures, tapGesture } = require('../src/gestures');
const { HOLD_MS } = require('../src/controls');
const { resolve } = require('../src/layout');

const WINDOW = 350;
let cfg;
let ran, nothing;
let g;

// A hand-driven clock, so the tests run on any Node with node:test.
function fakeClock() {
  let now = 0;
  let seq = 0;
  const due = new Map();
  return {
    setTimeout: (fn, ms) => { due.set(++seq, { fn, at: now + ms }); return seq; },
    clearTimeout: id => { due.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...due].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        due.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
  };
}
let clock;

beforeEach(() => {
  clock = fakeClock();
  cfg = { tapWindowMs: WINDOW, holdCancelMs: 5000 };
  ran = [];
  nothing = [];
  g = createGestures({
    loadConfig: () => cfg,
    nothing: k => nothing.push(k.id),
    // Bindings from the layout, with the old per-action "gestures" setting folded in.
    bindings: id => resolve(cfg).controls[id],
    run: name => { if (name !== 'none') ran.push(name); },
    timers: clock,
  });
});

// The default layout's keys: key8 Approve, key9 Reject, key14 Plan, key1 a slot.
const ID = { approve: 'key8', reject: 'key9', plan: 'key14', knob: 'knob', slot: 'key1' };
const key = action => ({ id: ID[action], index: 0, slot: null });
const taps = (k, n, gap = 100) => {
  for (let i = 0; i < n; i++) {
    if (i) clock.tick(gap);
    g.release(k, 80);
  }
};

test('tapGesture falls back to the nearest lower bound count', () => {
  assert.equal(tapGesture({}, 1), 'single');
  assert.equal(tapGesture({}, 2), 'single');
  assert.equal(tapGesture({ double: 'x' }, 3), 'double');
  assert.equal(tapGesture({ triple: 'x' }, 2), 'single');
  assert.equal(tapGesture({ double: 'x', triple: 'y' }, 5), 'triple');
});

// The ten tap cases.
test('1. single-only key acts at once on the first tap', () => {
  taps(key('approve'), 1);
  assert.deepEqual(ran, ['approve']);
});

test('2. single-only key: a second quick tap is absorbed', () => {
  taps(key('approve'), 2);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['approve']);
});

test('3. taps further apart than the window are separate singles', () => {
  taps(key('approve'), 2, WINDOW + 1);
  assert.deepEqual(ran, ['approve', 'approve']);
});

test('4. key with a double: one tap waits for the window, then single', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps(key('plan'), 1);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['plan']);
});

test('5. key with a double: two taps run the double at once', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps(key('plan'), 2);
  assert.deepEqual(ran, ['ship']);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('6. key with a double: a third tap is absorbed', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps(key('plan'), 3);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('7. knob (triple only by default): three taps set off the fireworks', () => {
  taps(key('knob'), 3);
  assert.deepEqual(ran, ['fireworks']);
});

test('8. knob: two taps fall back to its single press, which does nothing by default', () => {
  taps(key('knob'), 2);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, []);
});

test('9. double and triple bound: two taps run the double once the window ends', () => {
  cfg.gestures = { plan: { double: 'ship', triple: 'next' } };
  taps(key('plan'), 2);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('10. triple bound: four or more taps run the triple once', () => {
  cfg.gestures = { plan: { double: 'ship', triple: 'next' } };
  taps(key('plan'), 5);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['next']);
});

test('each control counts its own taps', () => {
  cfg.gestures = { plan: { double: 'ship' }, model: { double: 'ship' } };
  g.release(key('plan'), 80);
  g.release({ id: 'key13', index: 12, slot: null }, 80);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['plan', 'model.next']);
});

test('a single binding replaces the single press', () => {
  cfg.gestures = { approve: { single: 'stop' } };
  taps(key('approve'), 1);
  assert.deepEqual(ran, ['stop']);
});

test('"none" does nothing', () => {
  cfg.gestures = { approve: { single: 'none' } };
  taps(key('approve'), 1);
  assert.deepEqual(ran, []);
});

// Long press and cancel.
test('long press on a hold action runs its own hold', () => {
  g.release(key('reject'), HOLD_MS + 1);
  assert.deepEqual(ran, ['composer.clear']);
});

test('exactly the hold time is still a tap', () => {
  g.release(key('reject'), HOLD_MS);
  assert.deepEqual(ran, ['reject']);
});

test('long press on an action without a hold does nothing but say so', () => {
  g.release(key('approve'), 1500);
  clock.tick(WINDOW);
  assert.deepEqual(ran, []);
  assert.deepEqual(nothing, ['key8']);
});

test('a long binding gives any action a hold', () => {
  cfg.gestures = { approve: { long: 'stop' } };
  assert.equal(g.hasHold('key8'), true);
  g.release(key('approve'), 1500);
  assert.deepEqual(ran, ['stop']);
});

test('a long binding replaces an action\'s own hold', () => {
  cfg.gestures = { plan: { long: 'ship' } };
  g.release(key('plan'), 1500);
  assert.deepEqual(ran, ['ship']);
});

test('held past holdCancelMs cancels the hold', () => {
  g.release(key('reject'), 5001);
  clock.tick(WINDOW);
  assert.deepEqual(ran, []);
});

test('holdCancelMs never drops below the hold time plus 500 ms', () => {
  cfg.holdCancelMs = 100;
  assert.equal(g.holdCancelMs(), HOLD_MS + 500);
  g.release(key('reject'), HOLD_MS + 400);
  assert.deepEqual(ran, ['composer.clear']);
});

test('an action without a hold is never cancelled, just ignored', () => {
  g.release(key('approve'), 9000);
  assert.deepEqual(ran, []);
});

test('a long press drops the taps still counting on that control', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  g.release(key('plan'), 80);
  clock.tick(100);
  g.release(key('plan'), 1500);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['code-review']);
});

test('tapWindowMs comes from config', () => {
  cfg.tapWindowMs = 600;
  cfg.gestures = { plan: { double: 'ship' } };
  taps(key('plan'), 2, 500);
  assert.deepEqual(ran, ['ship']);
});

test('the knob keeps its triple when config binds other knob gestures', () => {
  cfg.gestures = { knob: { double: 'stop' } };
  const b = resolve(cfg).controls.knob;
  assert.equal(b.triple, 'fireworks');
  assert.equal(b.double, 'stop');
});

test('the old hold keys report a hold; the others do not', () => {
  for (const id of ['key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key9', 'key12', 'key13', 'key14', 'key15', 'round1']) {
    assert.equal(g.hasHold(id), true, id);
  }
  for (const id of ['key7', 'key8', 'key10', 'key11', 'round2', 'knob']) assert.equal(g.hasHold(id), false, id);
});

test('the knob keeps counting taps across a long press', () => {
  cfg.gestures = { knob: { long: 'stop' } };
  const k = key('knob');
  g.release(k, 80);
  clock.tick(100);
  g.release(k, 80);
  clock.tick(100);
  g.release(k, 1500, { dropTaps: false });
  assert.deepEqual(ran, ['stop']);
  clock.tick(100);
  g.release(k, 80);
  assert.deepEqual(ran, ['stop', 'fireworks']);
});

test('a gesture with nothing bound does nothing', () => {
  g.fire(key('approve'), 'triple');
  assert.deepEqual(ran, []);
});

test('reset drops a run that has not acted, and keeps absorbing extra taps of one that has', () => {
  cfg.layout = { version: 1, controls: { key7: { single: 'new', double: 'ship' } } };
  const waiting = { id: 'key7', index: 6 };
  const acted = { id: 'key8', index: 7 };
  g.tap(waiting);
  g.tap(acted);
  assert.deepEqual(ran, ['approve']);
  g.reset();
  g.tap(acted);
  clock.tick(WINDOW * 3);
  assert.deepEqual(ran, ['approve']);
});

test('reset keeps the run of a control that still does the same', () => {
  cfg.layout = { version: 1, controls: { key7: { single: 'new', double: 'ship' }, key8: { single: 'approve', double: 'ship' } } };
  g.tap({ id: 'key7', index: 6 });
  g.tap({ id: 'key8', index: 7 });
  g.reset(id => id === 'key8');
  clock.tick(WINDOW * 2);
  assert.deepEqual(ran, ['approve']);
});

test('a long press bound to nothing is no hold', () => {
  cfg.layout = { version: 1, controls: { key7: { single: 'new', long: 'none' } } };
  assert.equal(g.hasHold('key7'), false);
});

// Voice: single starts dictation, double starts a call, and a press that must not wait does not.
const voice = { id: 'round1', index: -1, slot: null };

test('voice: one tap is dictation once the window ends, two taps are a call', () => {
  taps(voice, 1);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['voice.toggle']);
  ran.length = 0;
  taps(voice, 2);
  assert.deepEqual(ran, ['voice.call']);
});

test('instant: the first tap acts at once and a quick second one is absorbed', () => {
  let now = true;
  g = createGestures({
    loadConfig: () => cfg,
    bindings: id => resolve(cfg).controls[id],
    run: name => { ran.push(name); now = false; },
    instant: () => now,
    timers: clock,
  });
  taps(voice, 2);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['voice.toggle']);
});
