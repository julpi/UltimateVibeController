// Puts faces on the pad one at a time. Drawing and encoding one takes a few milliseconds, so all of
// them in one go would keep the next press waiting; here a press can come in after each.
// Only the newest face of a screen is drawn, and an encoded one is kept: most come back.
const KEEP = 300; // encoded faces, a few kilobytes each

// encode(target, svg) -> the picture; send(target, picture), resolved once the pad has
// it, to false if it did not get it; target: a key index or "strip:0".
function createPainter({ encode, send, log = () => {}, later = setImmediate }) {
  const shown = new Map(); // target -> the face it has, or is about to have
  const todo = new Map();  // target -> face, in the order they will be drawn
  const means = new Map(); // target -> what the face in `shown` stands for
  const on = new Map();    // target -> what the face the pad has now stands for
  let pad = 0;             // counts pads: what an unplugged one still had to get does not count
  const kept = new Map();  // face -> picture, the least recently used first
  let first = new Set();   // targets that go before the others
  let running = false;
  let waiting = [];

  function picture(target, svg) {
    const key = `${typeof target}:${svg}`; // keys and strip screens differ in size
    const image = kept.get(key) || encode(target, svg);
    kept.delete(key);
    kept.set(key, image);
    if (kept.size > KEEP) kept.delete(kept.keys().next().value);
    return image;
  }
  function step() {
    const target = [...first].find(t => todo.has(t)) ?? todo.keys().next().value;
    if (target === undefined) {
      running = false;
      waiting.splice(0).forEach(f => f());
      return;
    }
    const svg = todo.get(target);
    todo.delete(target);
    first.delete(target);
    const now = pad;
    const what = means.get(target);
    try {
      Promise.resolve(send(target, picture(target, svg))).then(ok => {
        if (ok === false) { if (pad === now && shown.get(target) === svg) shown.delete(target); return; } // show() tries again
        // Meanwhile the same picture may have come to stand for something else (see show).
        if (pad === now) on.set(target, shown.get(target) === svg ? means.get(target) : what);
      });
    } catch (e) {
      shown.delete(target); // so the next show() tries again
      log(`render ${target}: ${e.message}`);
    }
    later(step);
  }
  return {
    // `urgent`: this one answers a press. `what`: what a press on it is for.
    show(target, svg, urgent = false, what = undefined) {
      const had = means.get(target);
      means.set(target, what);
      if (shown.get(target) === svg) {
        // The same picture for something else: if the pad has it, there is nothing to wait for.
        if (on.get(target) === had && !todo.has(target)) on.set(target, what);
        return;
      }
      shown.set(target, svg);
      todo.set(target, svg);
      if (urgent) first.add(target);
      if (!running) { running = true; later(step); }
    },
    // What the face on the pad stands for, which for a moment is not yet the newest. undefined: nothing known.
    standsFor: target => on.get(target),
    // Every screen is drawn again at the next show().
    forget() { shown.clear(); },
    // The pad is gone: nothing more to draw on.
    drop() { pad++; shown.clear(); todo.clear(); means.clear(); on.clear(); first = new Set(); },
    busy: () => running,
    // Resolves once all is drawn.
    idle: () => (running ? new Promise(r => { waiting.push(r); }) : Promise.resolve()),
  };
}

// The color a key takes when it turns to another request. `kind(target, ask)`: two in turn, so a request
// that comes while the last one is still shown as new looks different too, and the pad has to take it.
function createTints() {
  const last = new Map(); // target -> { ask, kind }
  return {
    kind(target, ask) {
      const l = last.get(target);
      if (l && l.ask === ask) return l.kind;
      const kind = l && l.kind === 'new' ? 'newer' : 'new';
      last.set(target, { ask, kind });
      return kind;
    },
  };
}

module.exports = { createPainter, createTints };
