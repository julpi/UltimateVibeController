// Gesture resolution: single, double, triple and long press, the fallback to a lower tap count,
// absorbed extra taps, and the hold cancel. No pad needed: presses are fed straight in.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createGestures, tapGesture } = require('../src/gestures');
const KM = require('../src/keymap');

const WINDOW = 350;
let cfg;
let ran;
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
  g = createGestures({
    loadConfig: () => cfg,
    onPress: (k, held) => ran.push(`${k.action}${held > KM.HOLD_MS ? ':long' : ''}`),
    fireworks: () => ran.push('fireworks'),
    timers: clock,
  });
});

const key = action => ({ index: 0, action, slot: null });
const taps = (id, k, n, gap = 100) => {
  for (let i = 0; i < n; i++) {
    if (i) clock.tick(gap);
    g.release(id, k, 80);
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
  taps('key:0', key('approve'), 1);
  assert.deepEqual(ran, ['approve']);
});

test('2. single-only key: a second quick tap is absorbed', () => {
  taps('key:0', key('approve'), 2);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['approve']);
});

test('3. taps further apart than the window are separate singles', () => {
  taps('key:0', key('approve'), 2, WINDOW + 1);
  assert.deepEqual(ran, ['approve', 'approve']);
});

test('4. key with a double: one tap waits for the window, then single', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps('key:0', key('plan'), 1);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['plan']);
});

test('5. key with a double: two taps run the double at once', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps('key:0', key('plan'), 2);
  assert.deepEqual(ran, ['ship']);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('6. key with a double: a third tap is absorbed', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  taps('key:0', key('plan'), 3);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('7. knob (triple only by default): three taps set off the fireworks', () => {
  taps('knob', key('knob'), 3);
  assert.deepEqual(ran, ['fireworks']);
});

test('8. knob: two taps fall back to one single press', () => {
  taps('knob', key('knob'), 2);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['knob']);
});

test('9. double and triple bound: two taps run the double once the window ends', () => {
  cfg.gestures = { plan: { double: 'ship', triple: 'next' } };
  taps('key:0', key('plan'), 2);
  assert.deepEqual(ran, []);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['ship']);
});

test('10. triple bound: four or more taps run the triple once', () => {
  cfg.gestures = { plan: { double: 'ship', triple: 'next' } };
  taps('key:0', key('plan'), 5);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['next']);
});

test('each control counts its own taps', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  g.release('key:0', key('plan'), 80);
  g.release('key:1', key('plan'), 80);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['plan', 'plan']);
});

test('a single binding replaces the single press', () => {
  cfg.gestures = { approve: { single: 'stop' } };
  taps('key:0', key('approve'), 1);
  assert.deepEqual(ran, ['stop']);
});

test('"none" does nothing', () => {
  cfg.gestures = { approve: { single: 'none' } };
  taps('key:0', key('approve'), 1);
  assert.deepEqual(ran, []);
});

// Long press and cancel.
test('long press on a hold action runs its own hold', () => {
  g.release('key:0', key('reject'), KM.HOLD_MS + 1);
  assert.deepEqual(ran, ['reject:long']);
});

test('exactly the hold time is still a tap', () => {
  g.release('key:0', key('reject'), KM.HOLD_MS);
  assert.deepEqual(ran, ['reject']);
});

test('long press on an action without a hold does nothing', () => {
  g.release('key:0', key('approve'), 1500);
  clock.tick(WINDOW);
  assert.deepEqual(ran, []);
});

test('a long binding gives any action a hold', () => {
  cfg.gestures = { approve: { long: 'stop' } };
  assert.equal(g.hasHold('approve'), true);
  g.release('key:0', key('approve'), 1500);
  assert.deepEqual(ran, ['stop']);
});

test('a long binding replaces an action\'s own hold', () => {
  cfg.gestures = { plan: { long: 'ship' } };
  g.release('key:0', key('plan'), 1500);
  assert.deepEqual(ran, ['ship']);
});

test('held past holdCancelMs cancels the hold', () => {
  g.release('key:0', key('reject'), 5001);
  clock.tick(WINDOW);
  assert.deepEqual(ran, []);
});

test('holdCancelMs never drops below the hold time plus 500 ms', () => {
  cfg.holdCancelMs = 100;
  assert.equal(g.holdCancelMs(), KM.HOLD_MS + 500);
  g.release('key:0', key('reject'), KM.HOLD_MS + 400);
  assert.deepEqual(ran, ['reject:long']);
});

test('an action without a hold is never cancelled, just ignored', () => {
  g.release('key:0', key('approve'), 9000);
  assert.deepEqual(ran, []);
});

test('a long press drops the taps still counting on that control', () => {
  cfg.gestures = { plan: { double: 'ship' } };
  g.release('key:0', key('plan'), 80);
  clock.tick(100);
  g.release('key:0', key('plan'), 1500);
  clock.tick(WINDOW);
  assert.deepEqual(ran, ['plan:long']);
});

test('tapWindowMs comes from config', () => {
  cfg.tapWindowMs = 600;
  cfg.gestures = { plan: { double: 'ship' } };
  taps('key:0', key('plan'), 2, 500);
  assert.deepEqual(ran, ['ship']);
});

test('the knob keeps its triple when config binds other knob gestures', () => {
  cfg.gestures = { knob: { double: 'stop' } };
  assert.deepEqual(g.gestureBindings('knob'), { triple: 'fireworks', double: 'stop' });
});

test('every hold action reports a hold; others do not', () => {
  for (const a of KM.HOLD_ACTIONS) assert.equal(g.hasHold(a), true, a);
  for (const a of ['new', 'approve', 'stop', 'ship', 'next', 'effort', 'knob']) assert.equal(g.hasHold(a), false, a);
});
