// Puts faces on the pad one at a time. Drawing and encoding one takes a few milliseconds, so all of
// them in one go would keep the next press waiting; here a press can come in after each.
// Only the newest face of a screen is drawn, and an encoded one is kept: most come back.
const KEEP = 300; // encoded faces, a few kilobytes each

// encode(target, svg) -> the picture; send(target, picture); target: a key index or "strip:0".
function createPainter({ encode, send, log = () => {}, later = setImmediate }) {
  const shown = new Map(); // target -> the face it has, or is about to have
  const todo = new Map();  // target -> face, in the order they will be drawn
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
    try { send(target, picture(target, svg)); } catch (e) { log(`render ${target}: ${e.message}`); }
    later(step);
  }
  return {
    // `urgent`: this one answers a press.
    show(target, svg, urgent = false) {
      if (shown.get(target) === svg) return;
      shown.set(target, svg);
      todo.set(target, svg);
      if (urgent) first.add(target);
      if (!running) { running = true; later(step); }
    },
    // Every screen is drawn again at the next show().
    forget() { shown.clear(); },
    // The pad is gone: nothing more to draw on.
    drop() { shown.clear(); todo.clear(); first = new Set(); },
    busy: () => running,
    // Resolves once all is drawn.
    idle: () => (running ? new Promise(r => { waiting.push(r); }) : Promise.resolve()),
  };
}

module.exports = { createPainter };
