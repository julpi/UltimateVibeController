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
// A long press of voice.hold is push-to-talk on a control whose single press is something else, such
// as a voice call. There a press may still be a tap, so dictation starts only once the button has
// been down for voiceHoldStartMs; let go before the hold time, it is stopped unsent and the press
// is a tap after all. Held while dictation is already on, letting go sends that.
//
// Kept apart from main.js so it can be tested without a pad: everything it touches comes in.
const { HOLD_MS } = require('./controls');

const applies = b => b.single === 'voice.toggle' && (!b.long || b.long === 'voice.send-slow' || b.long === 'voice.hold');
const holds = b => b.long === 'voice.hold' && !applies(b);

// deps:
//   gestures          createGestures()'s counting(id), pause(id), forget(id) and release(k, held, opts)
//   voice.listening() whether the app on screen is taking dictation
//   voice.current()   what finish needs for a dictation already on
//   voice.start(k)    starts it; returns what finish and cancel need, or null if it could not
//   voice.finish(s)   stops it and sends the message
//   voice.cancel(s)   stops it without sending
//   startMs()         how long a voice.hold button is down before dictation starts
function createPushToTalk({ gestures, voice, startMs = () => 250, log = () => {} }) {
  const down = new Map(); // control id -> the talk its current press belongs to
  const last = new Map(); // control id -> the talk its run of taps belongs to

  const waits = new Map(); // control id -> a voice.hold press: { timer, session, joined }

  // A control went down. True: this press is push-to-talk's, and its release must come here.
  function press(k, b) {
    if (holds(b)) {
      const w = { timer: null, session: null, joined: false };
      w.timer = setTimeout(() => {
        w.joined = voice.listening();
        w.session = w.joined ? voice.current() : voice.start(k);
      }, Math.min(startMs(), HOLD_MS));
      if (gestures.counting(k.id)) gestures.pause(k.id);
      waits.set(k.id, w);
      return true;
    }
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

  // What the controls do has just changed (another app, or a page over the layout), and the runs of
  // taps are about to be dropped. A second press still down belonged to such a run: it ends without
  // sending, as the double press it was becoming would have. `same(id)`: as in gestures.js reset().
  function reset(same = () => false) {
    for (const [id, t] of down) if (t.taps && !same(id)) end(t, 'cancel');
  }

  // A control was let go after `held` ms. True: handled here. `stale`: the control does something else
  // now than when it was pressed, so only the dictation is ended and no tap counts. `unsent`: what was
  // said is not sent, as another chat is on screen than when it was pressed, or the deck stood still.
  function release(k, b, held, stale = false, unsent = false) {
    const done = unsent ? 'cancel' : 'finish';
    const w = waits.get(k.id);
    if (w) {
      waits.delete(k.id);
      clearTimeout(w.timer);
      if (held > HOLD_MS) {
        log(`push-to-talk: ${k.id} released after ${held}ms`);
        gestures.forget(k.id);
        if (w.session) voice[done](w.session);
      } else {
        if (w.session && !w.joined) voice.cancel(w.session);
        if (stale) gestures.forget(k.id);
        else gestures.release(k, held, { binding: b });
      }
      return true;
    }
    const t = down.get(k.id);
    if (!t) return false;
    down.delete(k.id);
    const hold = held > HOLD_MS;
    // A hold, or a tap too late to belong to the run before it: done talking.
    if (hold || (t.taps && !gestures.counting(k.id))) {
      log(`push-to-talk: ${k.id} ${hold ? `released after ${held}ms` : 'pressed again'}`);
      end(t, done);
      last.delete(k.id);
    } else {
      t.taps++;
      if (unsent || t.taps === (b.double ? 2 : b.triple ? 3 : 0)) end(t, 'cancel');
    }
    if (stale) { gestures.forget(k.id); return true; }
    // Only a double or triple press is left for the gestures to find.
    gestures.release(k, held, { binding: { double: b.double, triple: b.triple } });
    return true;
  }

  // The pad went away: a button still down will never report its release.
  function drop() {
    for (const [id, t] of down) { end(t, 'cancel'); gestures.forget(id); }
    for (const [id, w] of waits) {
      clearTimeout(w.timer);
      if (w.session && !w.joined) voice.cancel(w.session);
      gestures.forget(id);
    }
    waits.clear();
    down.clear();
    last.clear();
  }

  return { press, release, reset, drop };
}

module.exports = { createPushToTalk, applies };
