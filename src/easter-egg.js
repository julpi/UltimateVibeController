'use strict';
// The Easter egg: one of two shows, picked at random each time.
// "easterEgg": "shatter" or "fireworks" in config.json always gives that one.
const { Fireworks } = require('./fireworks');
const { Shatter } = require('./shatter');

function createShow({ cols, rows, strips, only, random = Math.random }) {
  const fireworks = only === 'fireworks' || (only !== 'shatter' && random() < 0.5);
  return fireworks
    ? { name: 'fireworks', show: new Fireworks(cols, rows, 15000, strips) }
    : { name: 'shatter', show: new Shatter(cols, rows, strips, { random }) };
}

module.exports = { createShow };
