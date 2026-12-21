// Draws docs/cheatsheet.png: every control on the pad, laid out as on the device, with what a
// press and a long press do in the default layout. Run after changing the defaults:
//   node tools/cheatsheet.js
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { FONT_FILES, FONT_FAMILY } = require('../src/platform');

const GREEN = '#16a34a';
const RED = '#dc2626';
const BLUE = '#3b82f6';
const AMBER = '#f59e0b';
const GREY = '#8b8f99';

// [title, accent, press lines, hold lines]
const TOP = [
  ['Voice  (round ×)', AMBER, ['Start dictation;', 'press again to send'], ['Second press held: send,', 'with time to finish']],
  ['Stop  (round ÷)', RED, ['Stop the agent'], null],
  ['Knob', GREY, ['Turn: reasoning low to max,', 'applied once the knob rests'], null],
];
const SLOT = ['Session', BLUE, ['Jump to that session'], ['Hide it until it', 'does something new']];
const GRID = [
  [['Session 1', ...SLOT.slice(1)], ['Session 2', ...SLOT.slice(1)], ['Session 3', ...SLOT.slice(1)]],
  [['Session 4', ...SLOT.slice(1)], ['Session 5', ...SLOT.slice(1)], ['Session 6', ...SLOT.slice(1)]],
  [
    ['New', GREY, ['New session in the', 'current project'], null],
    ['Approve', GREEN, ['Approve the open card'], null],
    ['Reject', RED, ['Deny the open card'], ['Clear the message box']],
  ],
  [
    ['Ship', GREY, ['Types "push"'], null],
    ['Needs you', AMBER, ['Jump to whoever waited', 'longest (if any), then scroll', 'the chat to the bottom'], null],
    ['Project', GREY, ['Next recent project'], ['Back to all projects']],
  ],
  [
    ['Model', GREY, ['Next model'], ['Back to the default model']],
    ['Plan', GREY, ['Types /plan'], ['Types /code-review']],
    ['Page', GREY, ['Sessions 1-6 / 7-12'], ['Switch app: auto, then', 'each running app']],
  ],
];

const W = 360, H = 190, GAP = 18, PAD = 40, HEAD = 120, BAND = 60, FOOT = 120;
const COLS = 3;
const width = PAD * 2 + COLS * W + (COLS - 1) * GAP;
const height = HEAD + H + BAND + GRID.length * H + (GRID.length - 1) * GAP + FOOT;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function card(x, y, [title, accent, press, hold]) {
  let s = `<rect x="${x}" y="${y}" width="${W}" height="${H}" rx="22" fill="#1b1e25" stroke="${accent}" stroke-width="3"/>`;
  s += `<rect x="${x + 22}" y="${y + 22}" width="6" height="30" rx="3" fill="${accent}"/>`;
  s += `<text x="${x + 40}" y="${y + 47}" font-size="26" font-weight="700" fill="#f2f3f5">${esc(title)}</text>`;
  let ty = y + 88;
  const block = (label, lines, colour) => {
    s += `<text x="${x + 24}" y="${ty}" font-size="15" font-weight="700" fill="${colour}" letter-spacing="1.5">${label}</text>`;
    lines.forEach((line, i) => {
      s += `<text x="${x + 110}" y="${ty + i * 24}" font-size="19" fill="#d6d8de">${esc(line)}</text>`;
    });
    ty += Math.max(1, lines.length) * 24 + 12;
  };
  block('PRESS', press, '#9aa0ab');
  if (hold) block('HOLD', hold, AMBER);
  return s;
}

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT_FAMILY}">`;
svg += `<rect width="100%" height="100%" fill="#0d0f13"/>`;
svg += `<text x="${PAD}" y="62" font-size="36" font-weight="700" fill="#f2f3f5">Deck cheat sheet</text>`;
svg += `<text x="${PAD}" y="96" font-size="19" fill="#9aa0ab">Default layout · hold = more than 0.7 s, let go before 5 s (keep holding to cancel)</text>`;
TOP.forEach((c, i) => { svg += card(PAD + i * (W + GAP), HEAD, c); });
const gridTop = HEAD + H + BAND;
svg += `<text x="${PAD}" y="${HEAD + H + 40}" font-size="17" fill="#6b707b" letter-spacing="2">KEY GRID</text>`;
GRID.forEach((row, r) => row.forEach((c, col) => {
  svg += card(PAD + col * (W + GAP), gridTop + r * (H + GAP), c);
}));
const fy = gridTop + GRID.length * H + (GRID.length - 1) * GAP + 50;
svg += `<text x="${PAD}" y="${fy}" font-size="19" fill="#9aa0ab">Double and triple press do nothing extra by default: they count as one press.</text>`;
svg += `<text x="${PAD}" y="${fy + 30}" font-size="19" fill="#9aa0ab">Any press type on any key can be rebound with "gestures" in config.json (see Tuning).</text>`;
svg += '</svg>';

const png = new Resvg(svg, {
  font: { fontFiles: FONT_FILES, loadSystemFonts: FONT_FILES.length === 0, defaultFontFamily: FONT_FAMILY },
}).render().asPng();
const out = path.join(__dirname, '..', 'docs', 'cheatsheet.png');
fs.writeFileSync(out, png);
console.log(`wrote ${out} (${width}x${height})`);
