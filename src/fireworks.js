'use strict';
// Easter egg: fireworks across the whole pad, drawn in front of the keys as they are.
//
// The 15 keys and the 3 strip screens above them are treated as one tall display. Each face is
// drawn in a 144-unit box; the physical gaps between screens are part of the canvas but never
// shown, so a spark crossing a gap disappears and comes out on the next screen where it would
// really be. While the show runs, every face is dimmed so the sparks stand out.
const U = 144;          // one key face, in SVG units (render.js draws every face in this box)
const GAP = 30;         // gap between two keys, same units
const STRIP = 120;      // a strip screen is smaller than a key: 80 px against 96 px
const STRIP_GAP = 60;   // from the strip's bottom edge to the top row of keys
const DIM = 0.3;        // how much darker the faces get during the show
const COLORS = ['#ff4d4d', '#ffb020', '#ffe14d', '#4dff88', '#4dd2ff', '#b48cff', '#ff7ad9', '#ffffff'];
const pick = a => a[Math.floor(Math.random() * a.length)];

class Fireworks {
  constructor(cols, rows, durationMs = 15000, stripCount = 0) {
    this.cols = cols;
    this.rows = rows;
    this.stripCount = stripCount;
    this.W = cols * U + (cols - 1) * GAP;
    this.H = rows * U + (rows - 1) * GAP;
    this.top = stripCount ? -(STRIP + STRIP_GAP) : 0; // the canvas starts at the strip's top edge
    this.start = Date.now();
    this.until = this.start + durationMs;
    this.rockets = [];
    this.sparks = [];
    this.last = this.start;
    this.nextLaunch = this.start;
  }

  get active() { return Date.now() < this.until || this.sparks.length > 0 || this.rockets.length > 0; }

  launch() {
    const span = this.H - this.top;
    this.rockets.push({
      x: this.W * (0.12 + Math.random() * 0.76),
      y: this.H + 10,
      vx: (Math.random() - 0.5) * 80,
      vy: -(span * (1.0 + Math.random() * 0.3)),
      burstAt: this.top + span * (0.1 + Math.random() * 0.45),
      color: pick(COLORS),
      trail: [],
    });
  }

  burst(r) {
    const kind = pick(['peony', 'peony', 'willow', 'ring', 'crossette']);
    const n = kind === 'ring' ? 36 : 48 + Math.floor(Math.random() * 18);
    const speed = (kind === 'willow' ? 200 : 300) + Math.random() * 140;
    const second = Math.random() < 0.4 ? pick(COLORS) : r.color;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (kind === 'ring' ? 0 : Math.random() * 0.25);
      const s = speed * (kind === 'ring' ? 1 : 0.5 + Math.random() * 0.5);
      this.sparks.push({
        x: r.x, y: r.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0,
        life: (kind === 'willow' ? 2.4 : 1.4) + Math.random() * 0.8,
        drag: kind === 'willow' ? 0.25 : 0.4,
        color: i % 2 ? second : r.color,
        gold: kind === 'willow',
        split: kind === 'crossette' && i % 6 === 0,
        trail: [],
      });
    }
  }

  // Advance the simulation to now. Units: canvas units and seconds.
  step(now = Date.now()) {
    const dt = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    if (now < this.until && now >= this.nextLaunch) {
      this.launch();
      if (Math.random() < 0.25) this.launch();
      this.nextLaunch = now + 300 + Math.random() * 600;
    }
    const g = 480;
    for (const r of this.rockets) {
      r.trail.unshift([r.x, r.y]);
      r.trail.length = Math.min(r.trail.length, 5);
      r.vy += g * 0.3 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      if (r.y <= r.burstAt || r.vy >= 0) { r.done = true; this.burst(r); }
    }
    this.rockets = this.rockets.filter(r => !r.done);
    const born = [];
    for (const p of this.sparks) {
      p.trail.unshift([p.x, p.y]);
      p.trail.length = Math.min(p.trail.length, p.gold ? 6 : 3);
      const d = Math.pow(p.drag, dt);
      p.vx *= d;
      p.vy = p.vy * d + g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.age += dt;
      if (p.split && p.age > p.life * 0.45) {
        p.split = false;
        for (let j = 0; j < 4; j++) {
          const a = j * Math.PI / 2 + Math.PI / 4;
          born.push({ x: p.x, y: p.y, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, age: 0, life: 0.7,
            drag: 0.4, color: '#ffffff', gold: false, split: false, trail: [] });
        }
      }
    }
    this.sparks = this.sparks.filter(p => p.age < p.life && p.y < this.H + 40).concat(born);
  }

  // The show in front of one face: everything inside the box at (ox, oy) of size `size`,
  // drawn in that face's 144-unit coordinates.
  _overlay(ox, oy, size) {
    const k = U / size;
    const pad = 30;
    const inBox = (x, y) => x > ox - pad && x < ox + size + pad && y > oy - pad && y < oy + size + pad;
    const X = x => ((x - ox) * k).toFixed(1);
    const Y = y => ((y - oy) * k).toFixed(1);
    const out = [`<rect width="100%" height="100%" fill="#000" opacity="${DIM}"/>`];
    for (const r of this.rockets) {
      if (!inBox(r.x, r.y)) continue;
      const pts = [[r.x, r.y], ...r.trail].map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
      out.push(`<polyline points="${pts}" fill="none" stroke="#ffcf6b" stroke-width="${(4 * k).toFixed(1)}" stroke-linecap="round" opacity="0.8"/>`);
      out.push(`<circle cx="${X(r.x)}" cy="${Y(r.y)}" r="${(5 * k).toFixed(1)}" fill="#fff8e0"/>`);
    }
    for (const p of this.sparks) {
      if (!inBox(p.x, p.y)) continue;
      const life = 1 - p.age / p.life;
      // Late in its life a spark crackles: it flickers instead of fading evenly.
      const flicker = life < 0.35 ? (Math.random() < 0.5 ? 0.25 : 1) : 1;
      const color = p.gold ? '#ffc04d' : p.color;
      const pts = [[p.x, p.y], ...p.trail].map(([x, y]) => `${X(x)},${Y(y)}`).join(' ');
      if (p.trail.length) {
        out.push(`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${((p.gold ? 3 : 5) * life * k + 1).toFixed(1)}" stroke-linecap="round" opacity="${(0.55 * life * flicker).toFixed(2)}"/>`);
      }
      out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${((9 * life + 3) * k).toFixed(1)}" fill="${color}" opacity="${(0.18 * life * flicker).toFixed(2)}"/>`);
      out.push(`<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="${((2.6 * life + 1.4) * k).toFixed(1)}" fill="${life > 0.6 ? '#ffffff' : color}" opacity="${((0.5 + 0.5 * life) * flicker).toFixed(2)}"/>`);
    }
    return out.join('');
  }

  // A key face with the show in front of it.
  apply(svg, row, col) {
    return svg.replace(/<\/svg>$/, `${this._overlay(col * (U + GAP), row * (U + GAP), U)}</svg>`);
  }

  // A strip screen (0..2, left to right above the columns) with the show in front of it.
  applyStrip(svg, i) {
    const cx = (i + 0.5) * (this.W / Math.max(1, this.stripCount));
    return svg.replace(/<\/svg>$/, `${this._overlay(cx - STRIP / 2, this.top, STRIP)}</svg>`);
  }
}

module.exports = { Fireworks, U, GAP, STRIP, STRIP_GAP };
