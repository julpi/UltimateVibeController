'use strict';
// Easter egg: fireworks across the whole grid, drawn over the keys as they are.
//
// The 15 keys are treated as one tall display: each key face is a 144-unit square, and the
// physical gaps between keys are part of the canvas but never shown, so a spark crossing a gap
// disappears and comes out on the next key where it would really be.
const U = 144;        // one key face, in SVG units (render.js draws every face in this box)
const GAP = 30;       // the gap between two keys, in the same units (about 2 mm on the N1)
const COLORS = ['#ff4d4d', '#ffb020', '#ffe14d', '#4dff88', '#4dd2ff', '#b48cff', '#ff7ad9', '#ffffff'];

class Fireworks {
  constructor(cols, rows, durationMs = 15000) {
    this.cols = cols;
    this.rows = rows;
    this.W = cols * U + (cols - 1) * GAP;
    this.H = rows * U + (rows - 1) * GAP;
    this.start = Date.now();
    this.until = this.start + durationMs;
    this.rockets = [];
    this.sparks = [];
    this.last = this.start;
    this.nextLaunch = this.start;
  }

  get active() { return Date.now() < this.until || this.sparks.length > 0; }

  // Advance the simulation to now. Units: canvas units and seconds.
  step(now = Date.now()) {
    const dt = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    if (now < this.until && now >= this.nextLaunch) {
      this.rockets.push({
        x: this.W * (0.15 + Math.random() * 0.7),
        y: this.H,
        vx: (Math.random() - 0.5) * 60,
        vy: -(this.H * (0.85 + Math.random() * 0.35)),
        burstAt: this.H * (0.12 + Math.random() * 0.45),
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      });
      this.nextLaunch = now + 250 + Math.random() * 550;
    }
    const g = 520;
    for (const r of this.rockets) {
      r.vy += g * 0.35 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      if (r.y <= r.burstAt || r.vy >= 0) {
        r.done = true;
        const n = 44 + Math.floor(Math.random() * 20);
        const speed = 260 + Math.random() * 160;
        const second = Math.random() < 0.35 ? COLORS[Math.floor(Math.random() * COLORS.length)] : r.color;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
          const s = speed * (0.55 + Math.random() * 0.45);
          this.sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0,
            life: 1.5 + Math.random() * 0.9, color: i % 2 ? second : r.color });
        }
      }
    }
    this.rockets = this.rockets.filter(r => !r.done);
    for (const p of this.sparks) {
      p.vx *= Math.pow(0.35, dt);
      p.vy = p.vy * Math.pow(0.35, dt) + g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.age += dt;
    }
    this.sparks = this.sparks.filter(p => p.age < p.life && p.y < this.H + 20);
  }

  // The overlay for the key at (row, col), as SVG elements in that key's own 144-unit box.
  overlay(row, col) {
    const ox = col * (U + GAP);
    const oy = row * (U + GAP);
    const out = [];
    const inKey = (x, y, pad) => x > ox - pad && x < ox + U + pad && y > oy - pad && y < oy + U + pad;
    for (const r of this.rockets) {
      if (!inKey(r.x, r.y, 12)) continue;
      const x = (r.x - ox).toFixed(1), y = (r.y - oy).toFixed(1);
      out.push(`<line x1="${x}" y1="${y}" x2="${(r.x - ox - r.vx * 0.05).toFixed(1)}" y2="${(r.y - oy - r.vy * 0.05).toFixed(1)}" stroke="#ffe7a8" stroke-width="7" stroke-linecap="round" opacity="0.9"/>`);
      out.push(`<circle cx="${x}" cy="${y}" r="8" fill="#fff6d8"/>`);
    }
    for (const p of this.sparks) {
      if (!inKey(p.x, p.y, 24)) continue;
      const k = 1 - p.age / p.life;
      const x = (p.x - ox).toFixed(1), y = (p.y - oy).toFixed(1);
      out.push(`<circle cx="${x}" cy="${y}" r="${(18 * k + 4).toFixed(1)}" fill="${p.color}" opacity="${(0.3 * k).toFixed(2)}"/>`);
      out.push(`<circle cx="${x}" cy="${y}" r="${(7 * k + 2.5).toFixed(1)}" fill="${p.color}" opacity="${(0.4 + 0.6 * k).toFixed(2)}"/>`);
    }
    return out.join('');
  }

  // A key face with the fireworks in front of it; unchanged when nothing crosses that key.
  apply(svg, row, col) {
    const o = this.overlay(row, col);
    return o ? svg.replace(/<\/svg>$/, `${o}</svg>`) : svg;
  }
}

module.exports = { Fireworks, U, GAP };
