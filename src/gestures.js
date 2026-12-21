// Gestures: every control (grid keys, round buttons, knob press) tells four gestures apart: a
// single press, a double press, a triple press, and a long press (held past the hold time, let go
// before the hold is cancelled). A single and a long press do what they always did; config.json
// "gestures" binds any of the four, per action, to another action or to "fireworks", e.g.
// { "gestures": { "knob": { "triple": "fireworks" }, "plan": { "double": "ship" } } }.
// Only a control with a double or triple binding waits to count taps, so all the others still
// act the instant they are released.
//
// Kept apart from main.js so it can be tested without a pad: everything it touches comes in.
const KM = require('./keymap');

const DEFAULT_GESTURES = { knob: { triple: 'fireworks' } };
const TAP_NAMES = { 1: 'single', 2: 'double', 3: 'triple' };

// A tap count a control has no binding for falls back to the nearest one below it that it has:
// a triple on a key with only single and double is a double; a double on a single-only key is
// one single press.
function tapGesture(b, count) {
  for (let c = Math.min(count, 3); c > 1; c--) if (b[TAP_NAMES[c]]) return TAP_NAMES[c];
  return 'single';
}

// deps:
//   loadConfig()      the current config.json
//   onPress(k, held)  runs an action's own single press (held 0) or long press (held > HOLD_MS)
//   fireworks()       sets off the fireworks
//   log(msg)
//   where()           the current target, for the log
//   timers            { setTimeout, clearTimeout }, for tests
function createGestures({ loadConfig, onPress, fireworks, log = () => {}, where = () => '', timers = globalThis }) {
  const { setTimeout, clearTimeout } = timers;
  const tapWindow = () => Number(loadConfig().tapWindowMs ?? 350);
  const holdCancelMs = () => Math.max(KM.HOLD_MS + 500, Number(loadConfig().holdCancelMs) || 5000);

  function gestureBindings(action) {
    const own = (loadConfig().gestures || {})[action] || {};
    return { ...(DEFAULT_GESTURES[action] || {}), ...own };
  }
  // Whether a control has a long press: its own hold action, or one bound in config.
  const hasHold = action => KM.HOLD_ACTIONS.has(action) || !!gestureBindings(action).long;

  function runBinding(name, k) {
    if (name === 'fireworks') return fireworks();
    if (name === 'none') return undefined;
    return onPress({ ...k, action: name }, 0);
  }
  function fire(k, gesture, held = 0) {
    const b = gestureBindings(k.action);
    log(`gesture ${gesture} on ${k.action}${b[gesture] ? ` -> ${b[gesture]}` : ''} [${where()}]`);
    if (b[gesture]) return runBinding(b[gesture], k);
    return onPress(k, held);
  }

  // Taps count while they come within tapWindowMs of each other. A control acts as soon as it
  // reaches its highest bound count (at once for a single-only key), and further taps in the same
  // run are absorbed; below that, it acts when the run ends.
  const taps = new Map(); // control -> { count, timer, fired }
  function tap(id, k) {
    const b = gestureBindings(k.action);
    const most = b.triple ? 3 : b.double ? 2 : 1;
    const t = taps.get(id) || { count: 0, timer: null, fired: false };
    clearTimeout(t.timer);
    t.count++;
    if (!t.fired && t.count >= most) {
      t.fired = true;
      fire(k, tapGesture(b, t.count));
    } else if (t.fired) {
      log(`extra tap on ${k.action} absorbed`);
    }
    t.timer = setTimeout(() => {
      taps.delete(id);
      if (!t.fired) fire(k, tapGesture(b, t.count));
    }, tapWindow());
    taps.set(id, t);
  }

  // A grid key or round button let go after `held` ms: cancelled, a long press, or one more tap.
  function release(id, k, held) {
    if (hasHold(k.action) && held > holdCancelMs()) {
      log(`hold cancelled on ${k.action} (${held}ms)`);
      return;
    }
    if (held > KM.HOLD_MS) {
      // A long press never turns into a tap: it runs the hold, or does nothing.
      clearTimeout((taps.get(id) || {}).timer);
      taps.delete(id);
      if (hasHold(k.action)) fire(k, 'long', held);
      else log(`no long press on ${k.action}`);
      return;
    }
    tap(id, k);
  }

  return { gestureBindings, hasHold, fire, tap, release, holdCancelMs, tapWindow };
}

module.exports = { createGestures, tapGesture, DEFAULT_GESTURES, TAP_NAMES };
