'use strict';
// Easter egg: something hits the pad, the glass cracks, and the pieces fall off under gravity.
//
// The keys and the strip are one sheet of glass, laid out as in fireworks.js: a piece can span
// several screens, takes its part of the picture along, and crosses the screens below it on its
// way down. The faces stay live behind the cracks; once the glass breaks, what was on it is frozen.
const { U, GAP, STRIP, STRIP_GAP } = require('./fireworks');
const R = require('./render');

const CRACK = 0.25;     // seconds for the cracks to run from the hit to the edges
const HOLD = 0.8;       // seconds until the first piece comes loose
const SPREAD = 1.1;     // seconds between the pieces at the hit and the farthest ones
const DARK = 0.5;       // seconds of dark screens before the faces come back
const GRAVITY = 1100;   // canvas units per second squared; the pad is about 1000 units tall
const SPOKES = 11;      // cracks leaving the hit
const RINGS = [38, 95, 175, 290, 450, 680, 1500]; // the last one lies outside the pad
const SPLIT = 3;        // from this ring outwards there are twice as many spokes

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const n1 = v => v.toFixed(1);
const list = points => points.map(p => p.map(n1).join(',')).join(' ');

// The part of a polygon on one side of a line: where axis (0 x, 1 y) is at least / at most `at`.
function cut(points, axis, at, keepAbove) {
  const inside = p => (keepAbove ? p[axis] >= at : p[axis] <= at);
  const out = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    if (inside(p)) out.push(p);
    if (inside(p) !== inside(q)) out.push(add(p, [q[0] - p[0], q[1] - p[1]], (at - p[axis]) / (q[axis] - p[axis])));
  });
  return out;
}
const clip = (points, x0, y0, x1, y1) =>
  [[0, x0, true], [0, x1, false], [1, y0, true], [1, y1, false]].reduce((p, [axis, at, above]) => cut(p, axis, at, above), points);
function area(points) {
  return Math.abs(points.reduce((a, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return a + x * v - u * y;
  }, 0)) / 2;
}

class Shatter {
  constructor(cols, rows, stripCount = 0, { random = Math.random } = {}) {
    this.stripCount = stripCount;
    this.W = cols * U + (cols - 1) * GAP;
    this.H = rows * U + (rows - 1) * GAP;
    this.top = stripCount ? -(STRIP + STRIP_GAP) : 0;
    this.t = 0;
    this.last = null;
    this.faces = new Map(); // each screen by its place: { x, y, size, svg, uri }
    this.hit = [this.W * (0.25 + random() * 0.5), this.top + (this.H - this.top) * (0.25 + random() * 0.35)];
    this.pieces = this._break(random);
    this.end = null;
  }

  get active() { return this.end === null || this.t < this.end; }

  // Rings of points around the hit, joined into pieces that share their corners, so they fit.
  _break(random) {
    const wobble = Array.from({ length: SPOKES * 2 }, () => (random() - 0.5) * 0.5);
    const start = random() * Math.PI;
    const rings = RINGS.map((r, j) => {
      const n = j < SPLIT ? SPOKES : SPOKES * 2;
      const last = j === RINGS.length - 1;
      return Array.from({ length: n }, (_, i) => {
        const k = j < SPLIT ? i * 2 : i;
        const a = start + ((k + wobble[k] + (random() - 0.5) * 0.25) / (SPOKES * 2)) * Math.PI * 2;
        const d = r * (last ? 1 : 0.86 + random() * 0.28);
        return add(this.hit, [Math.cos(a), Math.sin(a)], d);
      });
    });
    const cells = rings[0].map((p, i) => [this.hit, p, rings[0][(i + 1) % SPOKES]]);
    for (let j = 1; j < rings.length; j++) {
      let inner = rings[j - 1];
      if (j === SPLIT) inner = inner.flatMap((p, i) => [p, mid(p, inner[(i + 1) % inner.length])]);
      const n = inner.length;
      for (let i = 0; i < n; i++) cells.push([inner[i], rings[j][i], rings[j][(i + 1) % n], inner[(i + 1) % n]]);
    }
    const far = Math.hypot(this.W, this.H - this.top);
    return cells.map(c => clip(c, 0, this.top, this.W, this.H)).filter(p => p.length > 2 && area(p) > 0).map(points => {
      const center = points.reduce((a, p) => add(a, p, 1 / points.length), [0, 0]);
      const away = [center[0] - this.hit[0], center[1] - this.hit[1]];
      const distance = Math.hypot(...away);
      // The hit throws the pieces near it aside; the far ones only lose their hold.
      const push = 90 * Math.exp(-distance / 150) / (distance || 1);
      return {
        points, center, distance,
        reach: Math.max(...points.map(p => Math.hypot(p[0] - center[0], p[1] - center[1]))),
        release: HOLD + SPREAD * (distance / far) + random() * 0.35,
        vx: away[0] * push + (random() - 0.5) * 40,
        spin: (random() - 0.5) * 150 / (1 + distance / 400), // degrees per second
        dx: 0, dy: 0, angle: 0,
      };
    });
  }

  // Advance to now. The first step is the hit.
  step(now = Date.now()) {
    if (this.last !== null) this.t += Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    let falling = false;
    for (const p of this.pieces) {
      const t = Math.max(0, this.t - p.release);
      p.dx = p.vx * t;
      p.dy = GRAVITY * t * t / 2;
      p.angle = p.spin * t;
      p.gone = p.center[1] + p.dy - p.reach > this.H;
      if (!p.gone) falling = true;
    }
    if (!falling && this.end === null) this.end = this.t + DARK;
  }

  // The cracks over a face that is still whole, as far as they have run, and the flash of the hit.
  _cracks(box) {
    const reach = this.t / CRACK * Math.hypot(this.W, this.H - this.top) + RINGS[1];
    const out = [];
    for (const p of this.pieces) {
      if (p.distance > reach || !this._over(p.points, box)) continue;
      const points = list(this._local(p.points, box));
      out.push(`<polygon points="${points}" fill="none" stroke="#000" stroke-width="4" stroke-opacity="0.7"/>`,
        `<polygon points="${points}" fill="none" stroke="#e8f4ff" stroke-width="1.6" stroke-opacity="0.9"/>`);
    }
    const flash = 1 - this.t / CRACK;
    const [[x, y]] = this._local([this.hit], box);
    const r = 130 * U / box.size;
    if (flash > 0 && x > -r && x < U + r && y > -r && y < U + r) {
      out.push(`<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r * 0.55)}" fill="#fff" fill-opacity="${(0.9 * flash).toFixed(2)}"/>`,
        `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="#fff" fill-opacity="${(0.35 * flash).toFixed(2)}"/>`);
    }
    return out.join('');
  }

  // What is left on one screen once the glass has broken: the pieces in front of it, on black.
  _broken(box) {
    const out = [`<rect width="${U}" height="${U}" fill="#000"/>`];
    const k = U / box.size;
    // The loose ones fall in front of those that still hold.
    const order = [...this.pieces].sort((a, b) => b.release - a.release);
    order.forEach((p, i) => {
      if (p.gone) return;
      const a = p.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const at = add(p.center, [p.dx, p.dy]);
      const moved = p.points.map(([x, y]) => {
        const u = x - p.center[0], v = y - p.center[1];
        return [at[0] + u * cos - v * sin, at[1] + u * sin + v * cos];
      });
      // resvg aborts the process on a clipped group that lies outside the picture, so only pieces
      // that really show on this screen are drawn.
      if (!this._over(moved, box)) return;
      const pictures = [...this.faces.values()].filter(f => this._over(p.points, f)).map(f =>
        `<image x="${n1(f.x)}" y="${n1(f.y)}" width="${f.size}" height="${f.size}" href="${f.uri}"/>`).join('');
      const edge = list(this._local(moved, box));
      out.push(`<polygon points="${edge}" fill="#050607"/>`);
      if (pictures) {
        out.push(`<defs><clipPath id="p${i}"><polygon points="${list(p.points)}"/></clipPath></defs>` +
          `<g transform="scale(${k}) translate(${n1(at[0] - box.x)} ${n1(at[1] - box.y)}) rotate(${n1(p.angle)}) translate(${n1(-p.center[0])} ${n1(-p.center[1])})">` +
          `<g clip-path="url(#p${i})">${pictures}</g></g>`);
      }
      out.push(`<polygon points="${edge}" fill="none" stroke="#e8f4ff" stroke-width="1.6" stroke-opacity="0.75" stroke-linejoin="round"/>`);
    });
    return out.join('');
  }

  _local(points, box) {
    const k = U / box.size;
    return points.map(([x, y]) => [(x - box.x) * k, (y - box.y) * k]);
  }

  _over(points, box) {
    return area(clip(points, box.x, box.y, box.x + box.size, box.y + box.size)) > 0.5;
  }

  _draw(svg, id, x, y, size) {
    let box = this.faces.get(id);
    if (!box) this.faces.set(id, box = { x, y, size });
    const whole = this.t < HOLD;
    // Each face becomes a picture once, at the hit: laying out its text in every frame is slow.
    if (!box.uri || (whole && box.svg !== svg)) Object.assign(box, { svg, uri: R.toDataUrl(svg) });
    if (whole) return R.frame(`<image width="${U}" height="${U}" href="${box.uri}"/>${this._cracks(box)}`);
    return R.frame(this._broken(box));
  }

  // A key's screen during the show.
  apply(svg, row, col) {
    return this._draw(svg, `key:${row}:${col}`, col * (U + GAP), row * (U + GAP), U);
  }

  // A strip screen (0..2, left to right above the columns) during the show.
  applyStrip(svg, i) {
    const cx = (i + 0.5) * (this.W / Math.max(1, this.stripCount));
    return this._draw(svg, `strip:${i}`, cx - STRIP / 2, this.top, STRIP);
  }
}

module.exports = { Shatter };
