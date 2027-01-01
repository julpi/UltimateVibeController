// Gestures: every control (grid keys, round buttons, knob press) tells four gestures apart: a
// single press, a double press, a triple press, and a long press (held past the hold time, let go
// before the hold is cancelled). What each one runs is the control's binding in the layout
// (layout.js). Only a control with a double or triple bound waits to count taps, so all the
// others still act the instant they are released.
//
// Kept apart from main.js so it can be tested without a pad: everything it touches comes in.
const { HOLD_MS } = require('./controls');

const TAP_NAMES = { 1: 'single', 2: 'double', 3: 'triple' };

// A tap count a control has no binding for falls back to the nearest one below it that it has:
// a triple on a key with only single and double is a double; a double on a single-only key is
// one single press.
function tapGesture(b, count) {
  for (let c = Math.min(count, 3); c > 1; c--) if (b[TAP_NAMES[c]]) return TAP_NAMES[c];
  return 'single';
}

// deps:
//   loadConfig()      the current config.json (tapWindowMs, holdCancelMs)
//   bindings(id)      the control's binding: { single, double, triple, long, ... } action names
//   run(name, k)      runs an action for the pressed control k ({ id, index, slot })
//   nothing(k)        a long press let go on a control that has none
//   log(msg)
//   where()           the current target, for the log
//   instant(k, b)     true when this press cannot wait to see whether another follows: the first tap
//                     then acts at once, as on a single-only key
//   timers            { setTimeout, clearTimeout }, for tests
function createGestures({ loadConfig, bindings, run, nothing = () => {}, log = () => {}, where = () => '', instant = () => false, timers = globalThis }) {
  const { setTimeout, clearTimeout } = timers;
  const tapWindow = () => Number(loadConfig().tapWindowMs ?? 350);
  const holdCancelMs = () => Math.max(HOLD_MS + 500, Number(loadConfig().holdCancelMs) || 5000);
  const bound = id => bindings(id) || {};

  // Whether a control has a long press.
  const hasHold = id => !!bound(id).long && bound(id).long !== 'none';

  // `b`: the binding to use, when it must be the one the press started with.
  function fire(k, gesture, b = bound(k.id)) {
    const name = b[gesture];
    log(`gesture ${gesture} on ${k.id}${name ? ` -> ${name}` : ': nothing bound'} [${where()}]`);
    if (name) run(name, k);
  }

  // Taps count while they come within tapWindowMs of each other. A control acts as soon as it
  // reaches its highest bound count (at once for a single-only key), and further taps in the same
  // run are absorbed; below that, it acts when the run ends.
  // A run of taps keeps the binding (and the control as pressed) it started with, so a layout
  // change in the middle of a double press cannot mix two layouts.
  const taps = new Map(); // control id -> { count, timer, fired, b, k }
  const newRun = (k, b) => ({ count: 0, timer: null, fired: false, b, k, most: instant(k, b) ? 1 : b.triple ? 3 : b.double ? 2 : 1 });
  function tap(k, binding) {
    const t = taps.get(k.id) || newRun(k, binding || bound(k.id));
    const { b, most } = t;
    clearTimeout(t.timer);
    t.count++;
    if (!t.fired && t.count >= most) {
      t.fired = true;
      fire(t.k, tapGesture(b, t.count), b);
    } else if (t.fired) {
      log(`extra tap on ${k.id} absorbed`);
    }
    t.timer = setTimeout(() => {
      taps.delete(k.id);
      if (!t.fired) fire(t.k, tapGesture(b, t.count), b);
    }, tapWindow());
    taps.set(k.id, t);
  }

  // A control let go after `held` ms: cancelled, a long press, or one more tap. `dropTaps`: a long
  // press also ends a run of taps still counting (grid keys and round buttons; the knob keeps them).
  // `binding`: the control's binding when the press began, so a layout change during a hold
  // does not change what the hold does.
  function release(k, held, { dropTaps = true, binding } = {}) {
    const b = binding || bound(k.id);
    if (b.long && held > holdCancelMs()) {
      log(`hold cancelled on ${k.id} (${held}ms)`);
      return;
    }
    if (held > HOLD_MS) {
      // A long press never turns into a tap: it runs the hold, or does nothing.
      if (dropTaps) {
        clearTimeout((taps.get(k.id) || {}).timer);
        taps.delete(k.id);
      }
      if (b.long) fire(k, 'long', b);
      else { log(`no long press on ${k.id}`); nothing(k); }
      return;
    }
    tap(k, b);
  }

  // Forgets the runs of taps that have not acted yet: what the controls do has just changed. A run
  // that has acted stays, so its extra taps are still absorbed. `same(id)`: this control still does
  // what it did, so its run goes on. `acted`: runs that have acted are forgotten too.
  function reset(same = () => false, acted = false) {
    for (const [id, t] of taps) if ((acted || !t.fired) && !same(id)) { clearTimeout(t.timer); taps.delete(id); }
  }

  // Whether a control's run of taps is still open: one more tap now would join it.
  const counting = id => taps.has(id);

  // A button went down again while its run is open: the run waits for that press to end, so a second
  // tap counts by when it began, not by when it was let go. release() or forget() must follow.
  const pause = id => { clearTimeout((taps.get(id) || {}).timer); };
  // Drops a run without running anything.
  const forget = id => { pause(id); taps.delete(id); };

  return { reset, hasHold, counting, pause, forget, fire, tap, release, holdCancelMs, tapWindow };
}

module.exports = { createGestures, tapGesture, TAP_NAMES };
