// Push-to-talk: the Voice action on a key or round button acts when the button goes down, not when
// it is let go, so nothing said at the start is lost.
//
//   not listening, tap     dictation starts and stays on; the next press sends it
//   not listening, hold    dictation runs while the button is down; letting go sends it
//   listening, tap / hold  gestures.js handles it as before: send, or send with extra time
//
// A double or triple press bound on the same control costs the start no delay: dictation starts on
// the first press, and is stopped without sending just before the double or triple runs.
//
// Used when the control's single press is voice.toggle and its long press is voice.send-slow or
// missing. Any other long press ("none" included) turns it off: Voice then acts on release. The
// knob always does, because some firmware never reports its release.
//
// Kept apart from main.js so it can be tested without a pad: everything it touches comes in.
const { HOLD_MS } = require('./controls');

const applies = b => b.single === 'voice.toggle' && (!b.long || b.long === 'voice.send-slow');

// deps:
//   gestures          createGestures()'s counting(id), pause(id), forget(id) and release(k, held, opts)
//   voice.listening() whether the app on screen is taking dictation
//   voice.start(k)    starts it; returns what finish and cancel need, or null if it could not
//   voice.finish(s)   stops it and sends the message
//   voice.cancel(s)   stops it without sending
function createPushToTalk({ gestures, voice, log = () => {} }) {
  const down = new Map(); // control id -> the talk its current press belongs to
  const last = new Map(); // control id -> the talk its run of taps belongs to

  // A control went down. True: this press is push-to-talk's, and its release must come here.
  function press(k, b) {
    if (!applies(b)) return false;
    let t = last.get(k.id);
    if (gestures.counting(k.id)) {
      // One more tap in a quick run. A run that began by sending is not ours.
      if (!t) return false;
      if (b.double || b.triple) gestures.pause(k.id);
    } else {
      last.delete(k.id);
      if (voice.listening()) return false;
      t = { session: voice.start(k), taps: 0, over: false };
      last.set(k.id, t);
    }
    down.set(k.id, t);
    return true;
  }

  function end(t, how) {
    if (t.over) return;
    t.over = true;
    if (t.session) voice[how](t.session);
  }

  // A control was let go after `held` ms. True: handled here.
  function release(k, b, held) {
    const t = down.get(k.id);
    if (!t) return false;
    down.delete(k.id);
    const hold = held > HOLD_MS;
    // A hold, or a tap too late to belong to the run before it: done talking.
    if (hold || (t.taps && !gestures.counting(k.id))) {
      log(`push-to-talk: ${k.id} ${hold ? `released after ${held}ms` : 'pressed again'}`);
      end(t, 'finish');
      last.delete(k.id);
    } else {
      t.taps++;
      if (t.taps === (b.double ? 2 : b.triple ? 3 : 0)) end(t, 'cancel');
    }
    // Only a double or triple press is left for the gestures to find.
    gestures.release(k, held, { binding: { double: b.double, triple: b.triple } });
    return true;
  }

  // The pad went away: a button still down will never report its release.
  function drop() {
    for (const [id, t] of down) { end(t, 'cancel'); gestures.forget(id); }
    down.clear();
    last.clear();
  }

  return { press, release, drop };
}

module.exports = { createPushToTalk, applies };
