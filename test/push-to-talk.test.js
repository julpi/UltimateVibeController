// Push-to-talk against the real gesture code: presses are fed in as down/up pairs and the calls
// to dictation recorded, so no pad and no app are touched.
const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createGestures } = require('../src/gestures');
const { createPushToTalk } = require('../src/push-to-talk');
const { resolve } = require('../src/layout');

const K = { id: 'round1', index: -1, slot: null };
let did;
let listening;
let opening;
let b;
let T;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  did = [];
  listening = false;
  opening = false;
  // Without the default double press (a voice call); the tests at the end bring it back.
  b = { ...resolve({}).controls.round1 };
  delete b.double;
  const G = createGestures({
    loadConfig: () => ({ tapWindowMs: 350, holdCancelMs: 5000 }),
    bindings: () => b,
    // As in main.js, for an app that has calls.
    instant: (k, bound) => bound.single === 'voice.toggle' && bound.double === 'voice.call' && !bound.triple && listening,
    // The normal path, as main.js runs it: voice.toggle and voice.send-slow flip dictation.
    run: name => {
      did.push(name);
      if (name === 'voice.toggle' || name === 'voice.send-slow') listening = !listening;
    },
  });
  T = createPushToTalk({
    gestures: G,
    voice: {
      listening: () => listening,
      current: () => ({ pid: 'current' }),
      start: () => { if (opening) return null; did.push('start'); listening = true; return { pid: 'claude' }; },
      finish: s => { did.push(`send ${s.pid}`); listening = false; },
      cancel: s => { did.push(`cancel ${s.pid}`); listening = false; },
    },
  });
  T.G = G;
});
afterEach(() => mock.timers.reset());

const wait = ms => mock.timers.tick(ms);
let mine;
const down = () => { mine = T.press(K, b); };
const up = held => { if (!T.release(K, b, held)) T.G.release(K, held, { binding: b }); };
const press = ms => { down(); wait(ms); up(ms); };

test('dictation starts when the button goes down', () => {
  down();
  assert.deepEqual(did, ['start']);
});

test('let go in another chat than it was pressed in, or during a freeze: dictation stops, and nothing is sent there', () => {
  for (const ms of [2000, 80]) {
    did = [];
    down();
    wait(ms);
    assert.equal(T.release(K, b, ms, false, true), true);
    wait(1000);
    assert.deepEqual(did, ['start', 'cancel claude']);
  }
});

test('hold: talk, then send on release', () => {
  press(2000);
  wait(1000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('a hold past holdCancelMs still sends', () => {
  press(60000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('tap: dictation stays on, and the next tap sends', () => {
  press(100);
  wait(5000);
  assert.deepEqual(did, ['start']);
  press(100);
  assert.equal(mine, false);
  assert.deepEqual(did, ['start', 'voice.toggle']);
});

test('tap, then a held press sends with extra time, as before', () => {
  press(100);
  wait(5000);
  press(1500);
  assert.deepEqual(did, ['start', 'voice.send-slow']);
});

test('a quick second tap is absorbed', () => {
  press(100);
  wait(100);
  press(100);
  wait(1000);
  assert.deepEqual(did, ['start']);
  assert.equal(listening, true);
});

test('a second press that begins in the tap window and ends after it sends', () => {
  press(100);
  wait(300);
  press(200);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('a tap followed at once by a hold is still push-to-talk', () => {
  press(100);
  wait(100);
  press(2000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('a quick tap after the one that sent does not start again', () => {
  press(100);
  wait(5000);
  press(100);
  wait(100);
  press(100);
  wait(1000);
  assert.deepEqual(did, ['start', 'voice.toggle']);
});

test('two holds in a row are two messages', () => {
  press(1000);
  wait(50);
  press(1000);
  assert.deepEqual(did, ['start', 'send claude', 'start', 'send claude']);
});

test('double bound: no delay on the start, and the double cancels dictation first', () => {
  b = { ...b, double: 'next' };
  down();
  assert.deepEqual(did, ['start']);
  wait(100); up(100);
  wait(100);
  press(100);
  assert.deepEqual(did, ['start', 'cancel claude', 'next']);
  wait(1000);
  assert.equal(listening, false);
});

test('double bound: a single tap leaves dictation on', () => {
  b = { ...b, double: 'next' };
  press(100);
  wait(1000);
  assert.deepEqual(did, ['start']);
  assert.equal(listening, true);
});

test('triple bound: two taps keep dictation, three cancel it', () => {
  b = { ...b, triple: 'next' };
  press(50); wait(50); press(50);
  assert.deepEqual(did, ['start']);
  wait(50); press(50);
  assert.deepEqual(did, ['start', 'cancel claude', 'next']);
});

test('another long press, "none" included, turns push-to-talk off', () => {
  for (const long of ['none', 'stop']) {
    b = { ...b, long };
    down();
    assert.equal(mine, false);
  }
  assert.deepEqual(did, []);
});

test('app still opening: the press does nothing on release', () => {
  opening = true;
  down();
  opening = false;
  wait(1000);
  up(1000);
  assert.deepEqual(did, []);
});

test('pad unplugged while held: dictation stops, nothing is sent', () => {
  down();
  T.drop();
  assert.deepEqual(did, ['start', 'cancel claude']);
});

// The default Voice button, whose double press is a voice call.
test('default double: dictation starts at once, stops unsent, then the call', () => {
  b = resolve({}).controls.round1;
  press(100);
  assert.deepEqual(did, ['start']);
  wait(100);
  press(100);
  assert.deepEqual(did, ['start', 'cancel claude', 'voice.call']);
  wait(1000);
  assert.deepEqual(did, ['start', 'cancel claude', 'voice.call']);
});

test('default double: a tap that ends dictation sends without waiting, and a quick extra tap is absorbed', () => {
  b = resolve({}).controls.round1;
  press(100);
  wait(3000);
  press(100);
  assert.deepEqual(did, ['start', 'voice.toggle']);
  wait(100);
  press(100);
  wait(1000);
  assert.deepEqual(did, ['start', 'voice.toggle']);
});

test('default double: a hold is still push-to-talk', () => {
  b = resolve({}).controls.round1;
  press(2000);
  wait(1000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('default double: the second tap counts by when it goes down', () => {
  b = resolve({}).controls.round1;
  press(100);
  wait(300);
  press(200); // down inside the 350 ms window, up after it
  wait(1000);
  assert.deepEqual(did, ['start', 'cancel claude', 'voice.call']);
});

test('default double: a tap then a hold sends once and starts no call', () => {
  b = resolve({}).controls.round1;
  press(100);
  wait(200);
  press(2000);
  wait(1000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('the pad going away mid-double leaves no open run behind', () => {
  b = resolve({}).controls.round1;
  press(100);
  wait(100);
  down();
  T.drop();
  assert.equal(T.G.counting('round1'), false);
  press(100);
  assert.deepEqual(did, ['start', 'cancel claude', 'start']);
});

// Click for a call, hold to dictate: { single: 'voice.call', long: 'voice.hold' }.
const CLICK_CALL = { face: 'voice', single: 'voice.call', long: 'voice.hold' };

test('click for a call: a click calls at once and never touches dictation', () => {
  b = { ...CLICK_CALL };
  press(150);
  assert.deepEqual(did, ['voice.call']);
  wait(1000);
  assert.deepEqual(did, ['voice.call']);
});

test('click for a call: a hold starts dictation after 250 ms and sends on release, with no call', () => {
  b = { ...CLICK_CALL };
  down();
  assert.equal(mine, true);
  wait(249);
  assert.deepEqual(did, []);
  wait(1);
  assert.deepEqual(did, ['start']);
  wait(60000);
  up(60250);
  wait(1000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('click for a call: a slow click stops dictation unsent, then calls', () => {
  b = { ...CLICK_CALL };
  press(500);
  assert.deepEqual(did, ['start', 'cancel claude', 'voice.call']);
});

test('click for a call: a hold while dictation is on sends it instead of starting another', () => {
  b = { ...CLICK_CALL };
  listening = true;
  press(1500);
  assert.deepEqual(did, ['send current']);
});

test('click for a call: a double for hands-free dictation makes the click wait', () => {
  b = { ...CLICK_CALL, double: 'voice.toggle' };
  press(100);
  assert.deepEqual(did, []);
  wait(350);
  assert.deepEqual(did, ['voice.call']);
  did.length = 0;
  press(100);
  wait(100);
  press(100);
  wait(1000);
  assert.deepEqual(did, ['voice.toggle']);
});

test('click for a call: pad unplugged while held, before and after dictation starts', () => {
  b = { ...CLICK_CALL };
  down();
  T.drop();
  wait(1000);
  assert.deepEqual(did, []);
  down();
  wait(300);
  T.drop();
  assert.deepEqual(did, ['start', 'cancel claude']);
});

test('click to dictate, hold for a call: both act on release', () => {
  b = { face: 'voice', single: 'voice.toggle', long: 'voice.call' };
  press(100);
  assert.deepEqual(did, ['voice.toggle']);
  wait(1000);
  press(1000);
  assert.deepEqual(did, ['voice.toggle', 'voice.call']);
});

test('voice.toggle with voice.hold is the usual push-to-talk', () => {
  b = { face: 'voice', single: 'voice.toggle', long: 'voice.hold' };
  press(2000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('the setups in the README resolve without problems', () => {
  for (const round1 of [
    { face: 'voice', single: 'voice.call', long: 'voice.hold' },
    { face: 'voice', single: 'voice.toggle', long: 'voice.call' },
    { face: 'voice', single: 'voice.call', double: 'voice.toggle', long: 'voice.hold' },
  ]) {
    const r = resolve({ layout: { version: 1, controls: { round1 } } });
    assert.deepEqual(r.controls.round1, round1);
    assert.deepEqual(r.problems || [], []);
  }
});

// Another app, or the assistant page, comes up while a press or a run of taps is still going.
test('switch: the second press of a double ends the dictation without sending or acting', () => {
  b.double = 'voice.call';
  T.press(K, b); wait(50); T.release(K, b, 50);
  wait(100);
  T.press(K, b);
  assert.deepEqual(did, ['start']);
  T.reset(); T.G.reset();
  assert.deepEqual(did, ['start', 'cancel claude']);
  T.release(K, b, 50, true);
  wait(1000);
  assert.deepEqual(did, ['start', 'cancel claude']);
});

test('switch: a held button still sends when it is let go', () => {
  T.press(K, b); wait(900);
  T.reset(); T.G.reset();
  T.release(K, b, 900, true);
  wait(1000);
  assert.deepEqual(did, ['start', 'send claude']);
});

test('switch: a short press on a voice.hold control does nothing in the new app', () => {
  b = { single: 'ship', long: 'voice.hold' };
  T.press(K, b); wait(300);
  T.reset(); T.G.reset();
  T.release(K, b, 300, true);
  wait(1000);
  assert.deepEqual(did, ['start', 'cancel claude']);
});

test('switch: a tap waiting for a second one never runs', () => {
  const plain = { single: 'voice.toggle', double: 'ship', long: 'none' };
  T.G.tap(K, plain);
  T.reset(); T.G.reset();
  wait(1000);
  assert.deepEqual(did, []);
});
