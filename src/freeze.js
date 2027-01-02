// Tells presses that waited through a freeze (the Mac out of memory, or asleep) from fresh ones.
// The pad's reports queue up meanwhile and all arrive at once: what they were for has moved on, and
// how long a key was held is not known any more. So they do nothing.
const FROZEN_MS = 1000;  // no beat for this long: the deck stood still
const SETTLE_MS = 100;   // what waited arrives within this long after it: it comes at once, not one by one

// beat() must be called all the time, a few times a second.
function createFreeze({ now = Date.now } = {}) {
  let last = now();
  let over = -Infinity; // when the last freeze ended
  const look = t => { if (t - last > FROZEN_MS) over = t; };
  return {
    beat() { const t = now(); look(t); last = t; },
    // Whether a press arriving now waited, or one that began at `since` lived through a freeze.
    waited(since = Infinity) {
      const t = now();
      look(t); // the press can come before the beat
      return t - over < SETTLE_MS || since < over;
    },
  };
}

module.exports = { createFreeze };
