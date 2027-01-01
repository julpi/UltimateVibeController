// Draws key faces as SVG, then rasterises them to the raw PNG/JPEG bytes the pad wants.

let Resvg = null;
try { ({ Resvg } = require('@resvg/resvg-js')); } catch { Resvg = null; }
let jpeg = null;
try { jpeg = require('jpeg-js'); } catch { jpeg = null; }

// Every face is drawn in a fixed 144-unit square, so all the coordinates below hold
// whatever the pad's real key size turns out to be. S is only the output raster size:
// the SVG viewBox stays at U and resvg scales it on the way out.
const U = 144;
let S = 144;
const { FONT_FILES, FONT_FAMILY } = require('./platform');
const { t } = require('./locale');

const COLORS = {
  idle: '#c7c9d1',
  working: '#3b82f6',
  done: '#22c55e',
  input: '#f5b014',
  error: '#ef4444',
  seen: '#8b8f99',
  empty: '#2a2c31',
};

// The states a session slot names; idle and seen show the project instead.
const stateName = state => t(`state.${state}`);
// What the keys with a fixed face are called.
const NAMED = ['new', 'approve', 'reject', 'ship', 'plan', 'voice', 'stop'];
const faceName = face => (NAMED.includes(face) ? t(`key.${face}`) : '');
// The size a text is drawn at: `size`, or less where a language's word is too long for the screen.
// `room`: the width it may take. The letter widths are those of a bold Helvetica, a little generous.
const EM = [[/[MWm]/g, 0.92], [/[ijlI .,:'’/]/g, 0.3], [/[A-Z]/g, 0.72], [/[frt]/g, 0.39], [/./gu, 0.61]];
function fit(text, size, spacing = 0, room = U - 12) {
  let rest = String(text);
  const n = [...rest].length;
  let em = 0;
  for (const [re, w] of EM) { em += (rest.match(re) || []).length * w; rest = rest.replace(re, ''); }
  return Math.min(size, Math.floor((room - n * spacing) / Math.max(em, 0.1)));
}
const upper = key => t(key).toUpperCase();

// 24x24 stroke icons in the Codex Micro line style.
const ICONS = {
  new: '<path d="M13 2 4.5 13.5H11l-1 8.5 8.5-11.5H12z" stroke-linejoin="round"/>',
  approve: '<circle cx="12" cy="12" r="9"/><path d="M8 12.4l2.8 2.8L16.2 9.8"/>',
  reject: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  ship: '<path d="M2.5 12H10l7.5-7.5"/><path d="M12.5 4.5h5v5"/><path d="M10 12l7.5 7.5"/><path d="M17.5 14.5v5h-5"/>',
  voice: '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21.5"/>',
  next: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4z" stroke-linejoin="round"/><path d="M10 20.8a2 2 0 0 0 4 0"/>',
  plan: '<rect x="4.5" y="3.5" width="15" height="18" rx="2.5"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4"/>',
  review: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.3 15.3 20.5 20.5"/><path d="M8.6 9l-1.8 1.5 1.8 1.5M12.4 9l1.8 1.5-1.8 1.5"/>',
  page: '<rect x="3.5" y="7.5" width="12" height="12" rx="2"/><path d="M8.5 4.5h10a2 2 0 0 1 2 2v10"/>',
  stop: '<circle cx="12" cy="12" r="9"/><rect x="8.6" y="8.6" width="6.8" height="6.8" rx="1.2" fill="currentColor"/>',
  effort: '<path d="M4 16.5a8 8 0 1 1 16 0"/><path d="M12 16.5l4.2-5.2"/><circle cx="12" cy="16.5" r="1.4" fill="currentColor"/>',
  slot: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  folder: '<path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" stroke-linejoin="round"/>',
  remote: '<rect x="2.5" y="4" width="19" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 16.5v4"/>',
  plugin: '<path d="M12 2.5v19M2.5 12h19M5.3 5.3l13.4 13.4M18.7 5.3 5.3 18.7"/>',
  back: '<path d="M14.5 5 7.5 12l7 7"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.6a2.75 2.75 0 1 1 4 2.45c-.85.45-1.3.95-1.3 1.95"/><path d="M12 16.8v.1"/>',
  forward: '<circle cx="12" cy="12" r="9"/><path d="M7.8 12h8.2M12.6 8.4 16.2 12l-3.6 3.6"/>',
  assistant: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.6" fill="currentColor"/>',
  model: '<path d="M12 3 3.5 7.6v8.8L12 21l8.5-4.6V7.6z" stroke-linejoin="round"/><path d="M3.5 7.6 12 12.2l8.5-4.6M12 12.2V21"/>',
};

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function wrap(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (let w of words) {
    while (w.length > maxChars) { // hard-split long words
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(w.slice(0, maxChars)); w = w.slice(maxChars);
    }
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    if (last.length > maxChars - 1) last = last.slice(0, maxChars - 1);
    kept[maxLines - 1] = last.replace(/[\s.,;:-]+$/, '') + '…';
    return kept;
  }
  return lines;
}

function frame(inner, bg = '#0d0e10') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${U} ${U}" font-family="${FONT_FAMILY}">` +
    `<rect width="${U}" height="${U}" fill="${bg}"/>${inner}</svg>`;
}

// Light keycap: a rounded cap on the dark key, the same shape as a session slot's border.
const CAP = `x="3" y="3" width="${U - 6}" height="${U - 6}" rx="16"`;
function keycap(inner, fill) {
  return frame(`<rect ${CAP} fill="${fill}"/>${inner}`);
}

function icon(name, x, y, size, color, strokeW = 1.9) {
  const k = size / 24;
  return `<g transform="translate(${x} ${y}) scale(${k})" fill="none" stroke="${color}" color="${color}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
}

// Keys whose meaning is a yes or a no get a rounded border in a matching colour, drawn like
// the session slots' state border, so they read at a glance. A shade darker than pure green
// and red, which glare on the pad.
const KEY_BORDERS = { approve: '#16a34a', reject: '#dc2626' };
// Skip stands on Reject's key but declines nothing, so it is not red.
const SKIP_GREY = '#7c808b';
// What leads to a question or through several: only the Send that sends is green.
const QUESTION_PURPLE = '#7c3aed';

// Hold mark: a short vertical bar inside the right edge, on keys that do something else when
// held. As wide as a working dot and as long as three of them touching. Faint at rest, bright
// once the press has become a hold, faint again past the cancel time.
const HOLD_GREY = '#8a8e99';
// Opacity at rest: on a session slot's dark face, and on the light keys, where the same opacity
// reads brighter. Lit (a hold is armed): full.
const HOLD_REST = { slot: 0.4, key: 0.3 };
function holdMark(svg, color = HOLD_GREY, lit = false, rest = HOLD_REST.key) {
  const mark = `<rect x="${U - 18}" y="${U / 2 - 12.5}" width="8" height="25" rx="4" fill="${color}" opacity="${lit ? 1 : rest}"/>`;
  return svg.replace(/<\/svg>$/, `${mark}</svg>`);
}

// The white border of the session the keys act on, around its whole face. The face shrinks a little
// to make room.
const TARGET_RING = `<rect x="7" y="7" width="${U - 14}" height="${U - 14}" rx="17" fill="none" stroke="#ffffff" stroke-width="12"/>`;
function markTarget(svg) {
  const k = 0.88;
  const at = (U / 2) * (1 - k);
  return svg.replace(/(<svg [^>]*><rect [^>]*\/>)([\s\S]*)<\/svg>$/, (_, ground, face) => `${ground}<g transform="translate(${at} ${at}) scale(${k})">${face}</g>${TARGET_RING}</svg>`);
}

// Light keycap face for command keys, like the white Codex Micro keys.
function commandFace(name, label, opts = {}) {
  const { accent = null, badge = null, dim = false, inactive = false, symbol = null, own = null } = opts; // own: a border colour in place of the key's
  const bg = dim ? '#9a9ca3' : '#e9eaee';
  const border = !dim && (own || KEY_BORDERS[name]);
  // Yes/no keys, while they can act, glow in their colour from the top edge: the same gradient
  // as a session slot's state glow, on a flat cap. Inactive, they keep only the coloured border.
  const glow = border && !inactive;
  let inner = glow
    ? `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${border}" stop-opacity="0.5"/><stop offset="1" stop-color="${border}" stop-opacity="0"/></radialGradient></defs>` +
      `<rect ${CAP} fill="${bg}"/><rect ${CAP} fill="url(#g)"/>`
    : `<defs><radialGradient id="g" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${bg}"/></radialGradient></defs>` +
      `<rect ${CAP} fill="url(#g)"/>`;
  const ring = accent || border;
  if (ring) inner += `<rect ${CAP} fill="none" stroke="${ring}" stroke-width="6"/>`;
  // A key's own symbol takes the place of the drawn one, in the same box.
  if (symbol) inner += `<image x="38" y="26" width="68" height="68" preserveAspectRatio="xMidYMid meet" href="${symbol}"/>`;
  else if (ICONS[name]) inner += icon(name, 38, 26, 68, '#1c1d21', 1.7);
  if (label) inner += `<text x="72" y="124" text-anchor="middle" font-size="17" font-weight="600" fill="#5d6068" letter-spacing="1.5">${esc(keyName(label))}</text>`;
  if (badge !== null) {
    inner += `<circle cx="116" cy="28" r="20" fill="${accent || COLORS.input}"/>` +
      `<text x="116" y="36" text-anchor="middle" font-size="22" font-weight="700" fill="#111">${esc(badge)}</text>`;
  }
  return frame(inner);
}

// The bell: how many wait on you. `failed`: red instead of amber.
function nextFace(n, failed) {
  return commandFace('next', n ? t('key.needsYou') : t('key.allClear'), n ? { accent: failed ? COLORS.error : COLORS.input, badge: String(n) } : {});
}

// Approve and Reject while a `claude rc` session waits on a permission: which session, which tool
// and what it wants to do, since that session is on no screen here.
// `tap`: the choice a tap runs, in a circle at the top right; how many more wait then moves to the foot.
function askFace(name, { title, tool, text, more = 0, own = null, tap = null }) {
  const c = own || KEY_BORDERS[name];
  const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
  let inner = `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${c}" stop-opacity="0.5"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect ${CAP} fill="#e9eaee"/><rect ${CAP} fill="url(#g)"/><rect ${CAP} fill="none" stroke="${c}" stroke-width="6"/>`;
  inner += icon(name, 12, 12, 30, '#1c1d21', 2.2);
  inner += `<text x="48" y="33" font-size="17" font-weight="700" fill="#1c1d21">${esc(cut(String(tool).split('__').pop(), more || tap ? 6 : 9))}</text>`;
  if (more) inner += `<text x="132" y="${tap ? 133 : 33}" text-anchor="end" font-size="15" font-weight="700" fill="#5d6068">+${more}</text>`;
  wrap(text, 14, 4).forEach((ln, i) => {
    inner += `<text x="13" y="${60 + i * 17}" font-size="15" font-weight="600" fill="#1c1d21">${esc(ln)}</text>`;
  });
  inner += `<text x="${tap && more ? 60 : 72}" y="133" text-anchor="middle" font-size="13" font-weight="700" fill="#4a4d55">${esc(cut(title, tap && more ? 12 : 16))}</text>`;
  return tapBadge(frame(inner), tap);
}

// ---------- a question with choices ----------
// The faces of question-page.js. `v`: what that page says the key shows (its show()).
const PEN = '<path d="M4 20l1-4.5L16.5 4 20 7.5 8.5 19z M14 6.5l3.5 3.5"/>';
const STAR = 'M12 1.5l3.2 6.8 7.3.9-5.4 5.1 1.4 7.3L12 18l-6.5 3.6 1.4-7.3L1.5 9.2l7.3-.9z';
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const textAt = (x, y, s, size, color, weight = 600, anchor = 'start') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(s)}</text>`;

// Round for pick one, square for pick many: its letter, or a check once chosen.
function choiceMark({ letter = '', many, on }) {
  const paint = on ? 'fill="#1c1d21" stroke="#1c1d21"' : 'fill="none" stroke="#8a8e99"';
  return (many ? `<rect x="13" y="13" width="30" height="30" rx="7" ${paint} stroke-width="3"/>` : `<circle cx="28" cy="28" r="15.5" ${paint} stroke-width="3"/>`) +
    (on ? '<path d="M20.5 28.5l5.5 5.5 10-11" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' : textAt(28, 34.5, letter, 18, '#e9eaee', 700, 'middle'));
}
const choiceCap = (on, border = '#3a3d46', width = 3, more = '') => (on
  ? `<rect ${CAP} fill="#e9eaee"/>` : `<rect ${CAP} fill="#1a1c21" stroke="${border}" stroke-width="${width}"${more}/>`);

// What the key with a pen on it is called.
const penName = s => textAt(14, 68, s, fit(s, 19, 0, 120), '#fff', 700);

function questionFace(b, v) {
  const amber = COLORS.input;
  switch (b.face) {
    case 'question.answer': {
      const svg = askFace('question', { title: v.title, tool: t('question.answer'), text: v.text, own: QUESTION_PURPLE });
      return v.count > 1 ? svg.replace(/<\/svg>$/, `${textAt(132, 33, v.count, 17, '#5d6068', 700, 'end')}</svg>`) : svg;
    }
    case 'question.skip': return commandFace('reject', t('question.skip'), { own: SKIP_GREY });
    case 'question.send': return commandFace(v.next ? 'forward' : 'approve', v.label, { inactive: v.inactive, own: v.next ? QUESTION_PURPLE : null });
    case 'question.card': {
      let inner = `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${amber}" stop-opacity="0.35"/><stop offset="1" stop-color="${amber}" stop-opacity="0"/></radialGradient></defs><rect width="${U}" height="${U}" fill="url(#g)"/>` +
        `<rect ${CAP} fill="none" stroke="${amber}" stroke-width="5"/>` + textAt(14, 32, cut(v.label, v.count ? 11 : 13), 16, amber, 700);
      if (v.count) inner += textAt(132, 32, v.count, 15, '#c7c9d1', 700, 'end');
      v.lines.forEach((l, i) => { inner += textAt(14, 54 + i * 17, l, 15, '#fff'); });
      if (v.more) inner += '<path d="M117 125l5 5 5-5" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>';
      // Where a press leads: a chip, as on the page key. It makes room for the mark of more text.
      const w = v.more ? 98 : 124;
      const mid = 10 + w / 2;
      inner += `<rect x="10" y="116" width="${w}" height="22" rx="11" fill="#5d6068"/>` + icon('back', mid - 46, 119, 16, '#fff', 3) +
        `<text x="${mid + 7}" y="132" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" letter-spacing="1">${esc(v.back.toUpperCase())}</text>`;
      return frame(inner);
    }
    case 'question.option': {
      let inner = choiceCap(v.on, v.reading ? '#fff' : undefined, v.reading ? 4 : 3) + choiceMark(v);
      if (v.on && v.reading) inner += `<rect ${CAP} fill="none" stroke="#8a8e99" stroke-width="4"/>`;
      if (v.star) inner += `<path transform="translate(110 17) scale(.92)" d="${STAR}" fill="${v.on ? '#8a5a00' : amber}"/>`;
      const name = wrap(v.label, 12, 2);
      name.forEach((l, i) => { inner += textAt(14, 68 + i * 21, l, 19, v.on ? '#1c1d21' : '#fff', 700); });
      const below = name.length > 1 ? 109 : 89;
      wrap(v.description, 17, name.length > 1 ? 2 : 3).forEach((l, i) => { inner += textAt(14, below + i * 16, l, 13.5, v.on ? '#4a4d55' : '#9ea2ad'); });
      return frame(inner);
    }
    case 'question.other': {
      const on = !!v.text && !v.waiting;
      let inner = v.waiting ? choiceCap(false, amber, 5) : choiceCap(on, undefined, 3, ' stroke-dasharray="7 6"');
      if (on) {
        inner += choiceMark({ many: v.many, on }) + textAt(52, 34, t('question.other'), 16, '#5d6068', 700);
        wrap(`"${v.text}"`, 14, 4).forEach((l, i) => { inner += textAt(14, 66 + i * 19, l, 16, '#1c1d21'); });
      } else {
        inner += `<g transform="translate(12 12) scale(1.35)" fill="none" stroke="${v.waiting ? amber : '#e9eaee'}" stroke-width="1.9" stroke-linejoin="round">${PEN}</g>` +
          penName(v.waiting ? t('question.onMac') : t('question.other'));
        wrap(v.waiting ? t('question.typing') : t('question.otherHint'), 17, 3).forEach((l, i) => { inner += textAt(14, 89 + i * 16, l, 13.5, '#9ea2ad'); });
      }
      return frame(inner);
    }
    default: return null;
  }
}

// ---------- the other choices of a permission request ----------
// The faces of allow-page.js. Amber: it reaches further than this one request, and the chip says how far.
// Each choice has its own icon, and none is Approve's or Reject's: one step, a double check, fast forward.
const CHOICE_ICONS = {
  once: '<path d="M5 5l10 7-10 7zM19 5v14"/>',
  always: '<path d="M2.5 12.5l4 4 8-9M10.5 15l1.5 1.5 8.5-9"/>',
  auto: '<path d="M4 5l7 7-7 7zM12.5 5l7 7-7 7z"/>',
};
// The circle on Approve with the icon of the choice its tap runs.
const tapBadge = (svg, id) => (id ? svg.replace(/<\/svg>$/, `<circle cx="119" cy="25" r="16" fill="${KEY_BORDERS.approve}"/>` +
  `<g transform="translate(108.5 14.5) scale(0.875)" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">${CHOICE_ICONS[id]}</g></svg>`) : svg);
const chipAt = (text, fill, ink) => `<rect x="10" y="116" width="124" height="22" rx="11" fill="${fill}"/>` +
  `<text x="72" y="131.5" text-anchor="middle" font-size="${fit(text, 12, 0.8, 116)}" font-weight="700" fill="${ink}" letter-spacing="0.8">${esc(text)}</text>`;
const mark = (path, color) => `<g transform="translate(12 10) scale(1.35)" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${path}</g>`;

function allowFace(b, v) {
  const amber = COLORS.input;
  switch (b.face) {
    case 'allow.once': return tapBadge(commandFace('approve', t('key.approve'), { inactive: !!(v && v.off) }), 'once');
    case 'allow.reject': return commandFace('reject', t('key.reject'), { inactive: !!(v && v.off) });
    case 'allow.card': return questionFace({ face: 'question.card' }, v);
    case 'allow.choice': {
      const color = v.id === 'once' ? KEY_BORDERS.approve : amber;
      let inner = choiceCap(false, color, 5) + mark(CHOICE_ICONS[v.id], v.id === 'once' ? '#4ade80' : amber);
      if (v.reading) inner += '<rect x="8" y="8" width="128" height="128" rx="12" fill="none" stroke="#fff" stroke-width="3"/>';
      const name = wrap(v.label, 11, 2);
      name.forEach((l, i) => { inner += textAt(14, 64 + i * 21, l, 19, '#fff', 700); });
      if (v.detail) inner += textAt(14, 106, cut(v.detail, 16), 13, '#9ea2ad');
      inner += chipAt(v.chip, color, v.id === 'once' ? '#fff' : '#1c1d21');
      return frame(v.off ? `${inner}<rect ${CAP} fill="#000" opacity="0.6"/>` : inner);
    }
    default: return null;
  }
}

// The knob's screen while it reads: what it is on, and how far along that is.
function readFace({ label, at, of }, bar) {
  return frame(`${bar}${captionText(72, 40, t('question.read'))}${textAt(72, 92, label, 44, '#fff', 700, 'middle')}` +
    Array.from({ length: of }, (_, i) => `<circle cx="${72 - (of - 1) * 8 + i * 16}" cy="120" r="5" fill="${i === at ? '#fff' : '#3a3d46'}"/>`).join(''));
}

// A key's name as its face shows it: capitals, cut to what fits across a key.
function keyName(label) {
  const s = String(label).toUpperCase();
  return s.length > 11 ? `${s.slice(0, 10)}…` : s;
}

// ---------- your own pictures ----------
const CLIP = `<clipPath id="pic"><rect ${CAP}/></clipPath>`;
const fill = uri => `<g clip-path="url(#pic)"><image width="${U}" height="${U}" preserveAspectRatio="xMidYMid slice" href="${uri}"/></g>`;

// A key that shows nothing live, filled with its picture, its name on a see-through dark band. The
// yes and no keys keep their coloured border, and their glow while they can act.
function pictureFace(uri, label, { name = '', inactive = false } = {}) {
  const border = KEY_BORDERS[name];
  let inner = `<defs>${CLIP}` + (border ? `<radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${border}" stop-opacity="0.5"/><stop offset="1" stop-color="${border}" stop-opacity="0"/></radialGradient>` : '') + `</defs>${fill(uri)}`;
  if (label) {
    inner += `<g clip-path="url(#pic)"><rect y="96" width="${U}" height="48" fill="#0d0e10" opacity="0.72"/></g>` +
      `<text x="72" y="126" text-anchor="middle" font-size="17" font-weight="700" fill="#fff" letter-spacing="1.5">${esc(keyName(label))}</text>`;
  }
  if (border && !inactive) inner += `<rect ${CAP} fill="url(#g)"/>`;
  if (border) inner += `<rect ${CAP} fill="none" stroke="${border}" stroke-width="6"/>`;
  return frame(inner);
}

// A live face with a picture behind it: faint enough that state, text and glow read as before. On
// the dark faces the picture is darkened; on the light caps it shows through the cap.
function behindFace(svg, uri) {
  const ground = `<rect width="${U}" height="${U}" fill="#0d0e10"/>`;
  const light = svg.includes(`<rect ${CAP} fill="#`) || svg.includes(`<rect ${CAP} fill="url(#g)"`);
  const veil = light ? '' : `<rect ${CAP} fill="#0d0e10" opacity="0.62"/>`;
  const out = svg.replace(ground, () => `${ground}<defs>${CLIP}</defs>${fill(uri)}${veil}`);
  return light ? out.replace(`<rect ${CAP} fill=`, () => `<rect ${CAP} fill-opacity="0.78" fill=`) : out;
}

// A picture file, as a data URI, redrawn at the size of a key: a whole picture fills the square, a
// symbol fits inside it and keeps its transparency.
function shrinkPicture(uri, kind) {
  if (!Resvg) throw new Error('@resvg/resvg-js is not installed');
  const img = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${U}" height="${U}"><image width="${U}" height="${U}" preserveAspectRatio="xMidYMid ${kind === 'icon' ? 'meet' : 'slice'}" href="${uri}"/></svg>`).render();
  // A damaged file draws nothing at all rather than failing.
  const px = img.pixels;
  let seen = false;
  for (let i = 3; i < px.length && !seen; i += 4) seen = px[i] !== 0;
  if (!seen) throw new Error('cannot be read as a picture');
  return `data:image/png;base64,${Buffer.from(img.asPng()).toString('base64')}`;
}

function glyph(state, cx, cy, r, tick) {
  const c = COLORS[state];
  if (state === 'done' || state === 'seen') {
    const fill = state === 'done' ? c : 'none';
    const stroke = state === 'done' ? '#0d0e10' : c;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${c}" stroke-width="3"/>` +
      `<path d="M${cx - r * 0.45} ${cy + r * 0.02}l${r * 0.3} ${r * 0.32} ${r * 0.6}-${r * 0.62}" fill="none" stroke="${stroke}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (state === 'input') {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/>` +
      `<path d="M${cx} ${cy - r * 0.5}v${r * 0.55}" stroke="#0d0e10" stroke-width="4.5" stroke-linecap="round"/>` +
      `<circle cx="${cx}" cy="${cy + r * 0.45}" r="2.6" fill="#0d0e10"/>`;
  }
  if (state === 'error') {
    const d = r * 0.4;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/>` +
      `<path d="M${cx - d} ${cy - d}l${2 * d} ${2 * d}M${cx + d} ${cy - d}l-${2 * d} ${2 * d}" stroke="#0d0e10" stroke-width="4" stroke-linecap="round"/>`;
  }
  if (state === 'working') {
    // Three dots, one lit per tick.
    let out = '';
    for (let i = 0; i < 3; i++) {
      out += `<circle cx="${cx - r * 0.75 + i * r * 0.75}" cy="${cy}" r="${r * 0.28}" fill="${c}" opacity="${i === tick % 3 ? 1 : 0.3}"/>`;
    }
    return out;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r * 0.7}" fill="none" stroke="${c}" stroke-width="3"/>`;
}

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t('ago.now');
  const m = Math.round(s / 60);
  if (m < 60) return t('ago.minutes', { n: m });
  const h = Math.round(m / 60);
  return h < 48 ? t('ago.hours', { n: h }) : t('ago.days', { n: Math.round(h / 24) });
}

// Roughly how wide a bold text is, in font sizes.
const lettersWide = text => [...text].reduce((w, c) => w + (/[MW@%]/.test(c) ? 0.95 : /[A-Z]/.test(c) ? 0.7 : 0.57), 0);
// The key of a Claude project: a session key's box and glow, with a second edge behind it, the name,
// how many sessions there are and the most urgent of their states.
const LIT = ['input', 'error', 'working', 'done'];
function groupFace(g, tick) {
  const st = LIT.includes(g.state) ? g.state : 'idle';
  const c = COLORS[st];
  const lit = st !== 'idle';
  const pulse = st === 'working' ? (tick % 2 ? 0.5 : 0.26) : lit ? 0.5 : 0.12;
  const box = 'x="3" y="9" width="138" height="132" rx="16"';
  let inner = `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${c}" stop-opacity="${pulse}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect x="9" y="3" width="126" height="20" rx="10" fill="none" stroke="${c}" stroke-opacity="0.5" stroke-width="3"/>` +
    `<rect ${box} fill="#0d0e10"/><rect ${box} fill="url(#g)" stroke="${c}" stroke-opacity="${lit ? 0.95 : 0.35}" stroke-width="5"/>`;
  inner += icon('folder', 12, 20, 38, '#fff', 1.9);
  const needs = g.waiting + g.failed;
  if (needs) inner += `<circle cx="116" cy="38" r="18" fill="${c}"/><text x="116" y="45" text-anchor="middle" font-size="${needs > 9 ? 17 : 21}" font-weight="700" fill="#111">${needs > 99 ? '99+' : needs}</text>`;
  // At most 13 letters, and no wider than the key at the smallest size.
  let name = g.title;
  if (name.length > 13 || lettersWide(name) * 15 > 116) {
    let kept = name.slice(0, 12);
    while (lettersWide(`${kept}\u2026`) * 15 > 116) kept = kept.slice(0, -1);
    name = `${kept.trimEnd()}\u2026`;
  }
  const size = Math.max(15, Math.min(24, Math.floor(116 / lettersWide(name))));
  inner += `<text x="14" y="84" font-size="${size}" font-weight="700" fill="#fff">${esc(name)}</text>`;
  inner += `<text x="14" y="106" font-size="16" font-weight="600" fill="#b9bcc5">${t('group.count', { n: g.count })}</text>`;
  inner += `<text x="14" y="131" font-size="16" font-weight="600" fill="${lit ? c : '#8b8f99'}">${lit ? stateName(st) : t('group.quiet')}</text>`;
  return frame(inner);
}

// One agent slot: dark face with a state-colored glow, title and age.
function slotFace(slot, tick) {
  if (slot && slot.group) return groupFace(slot, tick);
  if (!slot) {
    return frame(`<rect x="10" y="10" width="${U - 20}" height="${U - 20}" rx="18" fill="none" stroke="${COLORS.empty}" stroke-width="3" stroke-dasharray="7 7"/>`);
  }
  const st = slot.state;
  const c = COLORS[st];
  const pulse = st === 'working' ? (tick % 2 ? 0.5 : 0.26) : st === 'input' || st === 'error' ? 0.5 : st === 'done' ? 0.42 : 0.12;
  let inner = `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${c}" stop-opacity="${pulse}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${U}" height="${U}" fill="url(#g)"/>` +
    `<rect x="3" y="3" width="${U - 6}" height="${U - 6}" rx="16" fill="none" stroke="${c}" stroke-opacity="${st === 'seen' || st === 'idle' ? 0.35 : 0.95}" stroke-width="5"/>`;
  inner += glyph(st, 30, 30, 15, tick);
  inner += `<text x="${U - 14}" y="37" text-anchor="end" font-size="19" font-weight="600" fill="#9ea2ad">${esc(ago(Date.now() - slot.since))}</text>`;
  // 11 characters a line leaves room for the hold mark on the right.
  const lines = wrap(slot.title, 11, 3);
  const titleColor = st === 'seen' || st === 'idle' ? '#b9bcc5' : '#ffffff';
  lines.forEach((ln, i) => {
    inner += `<text x="14" y="${70 + i * 22}" font-size="19" font-weight="600" fill="${titleColor}">${esc(ln)}</text>`;
  });
  // A `claude rc` session: tagged, in white while the action keys drive it.
  // Only an outline: it runs without the deck-link plugin, so the keys cannot reach it.
  if (slot.linked) {
    inner += `<rect x="52" y="19" width="34" height="22" rx="11" ${slot.connected === false ? 'fill="none" stroke="#6f7380" stroke-width="1.5"' : `fill="${slot.aimed ? '#ffffff' : '#3a3d46'}"`}/>` +
      `<text x="69" y="35" text-anchor="middle" font-size="14" font-weight="700" fill="${slot.aimed ? '#0d0e10' : '#d5d7de'}">RC</text>`;
  }
  const asks = st === 'input' && slot.questions ? (slot.questions > 1 ? t('question.count', { n: slot.questions }) : t('question.one')) : '';
  const foot = asks || (st === 'idle' || st === 'seen' ? slot.project : stateName(st));
  inner += `<text x="14" y="${U - 12}" font-size="16" font-weight="600" fill="${st === 'idle' || st === 'seen' ? '#6f7380' : c}">${esc(String(foot || '').slice(0, 16))}</text>`;
  if (slot.index !== undefined) {
    inner += `<text x="${U - 14}" y="${U - 12}" text-anchor="end" font-size="16" font-weight="600" fill="#b9bcc5">${slot.index + 1}</text>`;
  }
  return frame(inner);
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// One colour scale for effort in every app: grey, green, then hotter up to red. A level keeps its
// colour whichever app it is in, except the top one a model offers, which is always purple. That is
// the default; config.json can change it (layout.js, effortColors), and `scale` is what it resolved to.
const EFFORT_SCALE = { colors: require('./default-layout.json').effortColors, named: [] };
const EFFORT_RAMP = ['low', 'medium', 'high', 'xhigh'];

function effortColor(level, efforts = EFFORTS, { colors, named } = EFFORT_SCALE) {
  const i = efforts.indexOf(level);
  if (i > 0 && i === efforts.length - 1 && !named.includes(level)) return colors.top;
  if (Object.hasOwn(colors, level)) return colors[level];
  // Not a level at all: the knob's steps ("+2") or "+/-", when the level in force is not known.
  if (i < 0) return '#ffffff';
  // A level name we don't know yet: coloured by where it sits in the list.
  return colors[EFFORT_RAMP[Math.round((i / Math.max(1, efforts.length - 1)) * (EFFORT_RAMP.length - 1))]];
}

// Bars on a common baseline, growing to the right, each in its own level's colour up to the
// current one. A pick not applied yet is drawn hollow, so its colours still show while turning.
function effortBars(list, level, pending, scale, { baseline, w, gap }) {
  const n = list.length;
  const idx = list.indexOf(level); // no bar lit when the level is not known
  const step = w + gap;
  const start = Math.round((U - (n * step - gap)) / 2);
  const grow = n > 5 ? 5 : 6;
  return list.map((l, i) => {
    const h = 10 + i * grow;
    const x = start + i * step;
    const y = baseline - h;
    const c = effortColor(l, list, scale);
    if (i <= idx && pending) {
      return `<rect x="${x + 1.5}" y="${y + 1.5}" width="${w - 3}" height="${h - 3}" rx="2" fill="${c}" fill-opacity="0.25" stroke="${c}" stroke-width="3"/>`;
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${i <= idx ? c : '#2c2e35'}"/>`;
  }).join('');
}

function effortFace(level, pending, tick, efforts = EFFORTS, scale = EFFORT_SCALE) {
  const list = Array.isArray(efforts) && efforts.length ? efforts : EFFORTS;
  let inner = `<text x="72" y="30" text-anchor="middle" font-size="${fit(t('effort.reasoning'), 15, 2)}" font-weight="600" fill="#8a8e99" letter-spacing="2">${t('effort.reasoning')}</text>`;
  inner += `<text x="72" y="76" text-anchor="middle" font-size="${String(level || '').length > 5 ? 30 : 34}" font-weight="700" fill="${effortColor(level, list, scale)}">${esc(level || '?')}</text>`;
  inner += effortBars(list, level, pending, scale, { baseline: 112, w: list.length > 5 ? 12 : 14, gap: 6 });
  if (pending) {
    inner += `<text x="72" y="134" text-anchor="middle" font-size="14" font-weight="600" fill="${COLORS.input}" opacity="${tick % 2 ? 1 : 0.45}">${t('effort.pending')}</text>`;
  } else {
    inner += `<text x="72" y="134" text-anchor="middle" font-size="14" font-weight="600" fill="#5d6068">${t('effort.hint')}</text>`;
  }
  return frame(inner);
}

// source: { label: 'THIS PC' | host, remote: bool, forced: bool, online: bool,
//           providerLabel?: 'CLAUDE' | 'CODEX', providerAccent?: '#...', providerForced?: bool }
function pageFace(page, pages, overflow, source, perPage = 6) {
  const range = perPage ? `${page * perPage + 1}–${(page + 1) * perPage}` : '–';
  const remote = source && source.remote;
  const bg = remote ? '#dfe9ff' : '#e9eaee';
  const hasProv = !!(source && source.providerLabel);
  let inner = '';
  if (hasProv) {
    // While the deck follows the app in front, the chip starts with a white "A" badge; pinned to
    // one app, it shows the name alone.
    const ptag = String(source.providerLabel).toUpperCase().slice(0, 11);
    const pcol = source.providerAccent || '#5d6068';
    const auto = !source.providerForced;
    const psize = ptag.length > 8 ? 11 : 13;
    const tx = auto ? 81 : 72;   // name centred in the room the badge leaves
    inner += `<rect x="12" y="6" width="120" height="22" rx="11" fill="${pcol}"/>`;
    if (auto) {
      inner += `<circle cx="23" cy="17" r="8" fill="#fff"/>` +
        `<text x="23" y="21.2" text-anchor="middle" font-size="11.5" font-weight="800" fill="${pcol}">A</text>`;
    }
    inner += `<text x="${tx}" y="21" text-anchor="middle" font-size="${psize}" font-weight="700" fill="#fff" letter-spacing="${ptag.length > 8 ? 0.6 : 1.2}">${esc(ptag)}</text>`;
    inner += icon(remote ? 'remote' : 'page', 54, 32, 36, '#1c1d21', 1.8);
    inner += `<text x="72" y="90" text-anchor="middle" font-size="22" font-weight="700" fill="#1c1d21">${range}</text>`;
    inner += `<text x="72" y="109" text-anchor="middle" font-size="13" font-weight="600" fill="#5d6068">${pages > 1 ? t('page.position', { page: page + 1, pages }) : t('page.slots')}${overflow ? ` +${overflow}` : ''}</text>`;
  } else {
    inner += icon(remote ? 'remote' : 'page', 50, 10, 44, '#1c1d21', 1.8);
    inner += `<text x="72" y="84" text-anchor="middle" font-size="22" font-weight="700" fill="#1c1d21">${range}</text>`;
    inner += `<text x="72" y="105" text-anchor="middle" font-size="14" font-weight="600" fill="#5d6068">${pages > 1 ? t('page.position', { page: page + 1, pages }) : t('page.slots')}${overflow ? ` +${overflow}` : ''}</text>`;
  }
  if (source) {
    const tag = String(source.label || '').toUpperCase().slice(0, 12);
    const color = source.online === false ? COLORS.error : remote ? '#2563eb' : '#5d6068';
    inner += `<rect x="10" y="116" width="124" height="22" rx="11" fill="${color}"/>` +
      `<text x="72" y="132" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" letter-spacing="1">${esc(tag)}${source.forced ? ' •' : ''}</text>`;
  }
  return keycap(inner, bg);
}

// Project filter key. name '' = all projects.
function projectFace(name, index, total, needsHere, needsElsewhere, caption = t('project.position', { n: index + 1, total })) {
  const all = !name;
  let inner = icon('folder', 46, 10, 52, '#1c1d21', 1.8);
  const label = all ? t('project.all') : name;
  const size = label.length > 11 ? 16 : label.length > 8 ? 19 : 23;
  inner += `<text x="72" y="90" text-anchor="middle" font-size="${size}" font-weight="700" fill="#1c1d21">${esc(label.slice(0, 15))}</text>`;
  inner += `<text x="72" y="114" text-anchor="middle" font-size="14" font-weight="600" fill="#5d6068" letter-spacing="1">${all ? t('project.plural') : caption}</text>`;
  if (needsHere) {
    inner += `<circle cx="118" cy="26" r="17" fill="${COLORS.input}"/><text x="118" y="33" text-anchor="middle" font-size="19" font-weight="700" fill="#111">${needsHere}</text>`;
  }
  if (needsElsewhere && !all) {
    inner += `<rect x="12" y="122" width="120" height="17" rx="8.5" fill="${COLORS.input}" opacity="0.9"/>` +
      `<text x="72" y="135" text-anchor="middle" font-size="12" font-weight="700" fill="#111">${t('project.elsewhere', { n: needsElsewhere })}</text>`;
  }
  return keycap(inner, all ? '#e9eaee' : '#eef7ea');
}

// Model key. `pending` is a pick made on the deck that the session has not been told about yet.
const MODELS = ['opus', 'sonnet', 'haiku', 'fable'];
const MODEL_TINT = { opus: '#a78bfa', sonnet: '#38bdf8', haiku: '#34d399', fable: '#fb923c' };

// The session record stores a full id like "claude-opus-5" or "claude-sonnet-5-5".
const modelFamily = id => MODELS.find(m => String(id || '').toLowerCase().includes(m)) || '';

// "claude-opus-5" -> "opus 5", "claude-sonnet-5-5" -> "sonnet 5.5". Shows the version,
// because "opus" alone does not tell you which Opus you are on.
function modelLabel(id) {
  const s = String(id || '').toLowerCase();
  const fam = modelFamily(s);
  if (!fam) return s ? s.replace(/^claude-/, '').slice(0, 12) : '?';
  const ver = (s.split(fam)[1] || '').replace(/^[-_]/, '').replace(/[-_]/g, '.');
  return ver ? `${fam} ${ver}` : fam;
}

function modelFace(model, pending, provider = null) {
  const famFn = (provider && provider.modelFamily) || modelFamily;
  const lblFn = (provider && provider.modelLabel) || modelLabel;
  const list = (provider && provider.modelsList ? provider.modelsList() : (provider && provider.models)) || MODELS;
  const tints = (provider && provider.modelTint) || MODEL_TINT;
  const fam = famFn(model);
  const name = lblFn(model);
  const c = (typeof tints === 'function' ? tints(model, list) : tints[fam]) || (provider && provider.accent) || '#8a8e99';
  let inner = `<text x="72" y="28" text-anchor="middle" font-size="15" font-weight="600" fill="#8a8e99" letter-spacing="2">${t('model.title')}</text>`;
  inner += icon('model', 54, 36, 36, c, 1.8);
  const size = name.length > 9 ? 22 : name.length > 6 ? 26 : 31;
  inner += `<text x="72" y="104" text-anchor="middle" font-size="${size}" font-weight="700" fill="#fff">${esc(name)}</text>`;
  const pickerOnly = !!(provider && provider.modelPickerOnly);
  const n = list.length;
  if (n > 0) {
    let i = list.findIndex(m => String(m).toLowerCase() === String(model || '').toLowerCase());
    if (i === -1) i = list.findIndex(m => famFn(m) === fam);
    const step = n > 5 ? 10 : 12;
    const start = 72 - ((n - 1) * step) / 2;
    for (let k = 0; k < n; k++) {
      inner += `<circle cx="${start + k * step}" cy="120" r="${k === i ? 4.5 : 3}" fill="${k === i ? c : '#34363d'}"/>`;
    }
  }
  inner += pending
    ? `<text x="72" y="140" text-anchor="middle" font-size="13" font-weight="700" fill="${COLORS.input}">${pending === 'next' ? t('model.next') : pending === 'saved' ? t('model.saved') : t('model.sending')}</text>`
    : `<text x="72" y="140" text-anchor="middle" font-size="13" font-weight="600" fill="#5d6068">${pickerOnly ? t('model.pick') : t('model.change')}</text>`;
  return frame(inner);
}

// The three small screens on the top strip. They are a fraction of a key's size, so these
// are deliberately plain: one big glyph, or for the knob a level readout you can read at a
// glance. Anything with body text is unreadable at that size.
function stripFace(action, data = {}) {
  const bar = data.providerAccent ? `<rect x="0" y="0" width="${U}" height="6" fill="${data.providerAccent}"/>` : '';
  if (action === 'effort') {
    const list = Array.isArray(data.efforts) && data.efforts.length ? data.efforts : EFFORTS;
    const level = data.level || 'high';
    let inner = bar;
    inner += `<text x="72" y="38" text-anchor="middle" font-size="19" font-weight="600" fill="#8a8e99" letter-spacing="1">${t('effort.title')}</text>`;
    inner += `<text x="72" y="86" text-anchor="middle" font-size="${level.length > 5 ? 32 : 38}" font-weight="700" fill="${effortColor(level, list, data.effortColors)}">${esc(level)}</text>`;
    const many = list.length > 5;
    inner += effortBars(list, level, data.pending, data.effortColors, { baseline: 128, w: many ? 14 : 16, gap: many ? 4 : 6 });
    return frame(inner);
  }
  // Voice goes red and says so while dictation is running, so the state is visible
  // rather than something you have to remember.
  const live = action === 'voice' && data.listening;
  // While Voice is opening a closed app, before dictation can start.
  const opening = action === 'voice' && !live && data.opening;
  const tint = live ? '#ef4444' : opening ? COLORS.input : ({ voice: '#38bdf8', stop: '#ef4444' }[action] || '#c7c9d1');
  const label = live ? t('voice.listening') : opening ? t('voice.opening') : action === 'voice' && data.question ? upper('question.other') : faceName(action).toUpperCase();
  let inner = bar;
  if (live) inner += `<rect width="144" height="144" fill="${tint}" opacity="${data.tick % 2 ? 0.22 : 0.1}"/>`;
  inner += icon(action, 36, 18, 72, tint, 2.1);
  if (label) {
    inner += `<text x="72" y="128" text-anchor="middle" font-size="${label.length > 6 ? 17 : 20}" font-weight="700" fill="${tint}" letter-spacing="${label.length > 6 ? 1 : 2}">${label}</text>`;
  }
  return frame(inner);
}

// ---------- strip widgets ----------
// A widget covers one, two or three of the strip's screens. The screens are separate, with the
// case between them, so a wide widget is drawn as one picture as wide as the screens and the gaps
// together, and cut up; whatever has to be read stays on one screen. The gap follows fireworks.js: 54 units of the key grid, at the strip's scale.
const STRIP_GAP = 65;
const cellX = i => i * (U + STRIP_GAP);
const levelsOf = d => (Array.isArray(d.efforts) && d.efforts.length ? d.efforts : EFFORTS);

// What a widget says, whatever its width: a caption, a value, the colour of both, and for the
// widest a line of detail.
function readout(face, d) {
  const accent = d.providerAccent || '#c7c9d1';
  switch (face) {
    case 'effort': return { caption: t('effort.title'), value: d.level || '?', color: effortColor(d.level, levelsOf(d), d.effortColors) };
    case 'voice': return { caption: d.question ? upper('question.other') : upper('key.voice'), value: d.listening ? t('voice.listening') : d.opening ? t('voice.opening') : t('widget.voiceReady'), color: d.listening ? COLORS.error : d.opening ? COLORS.input : '#38bdf8' };
    case 'stop': return { caption: upper('key.stop'), value: d.working ? t('widget.working', { n: d.working }) : t('widget.idle'), color: COLORS.error };
    case 'model': return { caption: t('model.title'), value: d.model || '?', color: d.modelPending ? COLORS.input : accent };
    case 'next': return { caption: upper('key.needsYou'), value: d.waiting ? String(d.waiting) : t('widget.noneWaiting'), color: d.waiting ? (d.waitingError ? COLORS.error : COLORS.input) : '#8a8e99', detail: d.waitingTitle };
    case 'project': return { caption: t('project.title'), value: d.project || t('widget.allProjects'), color: accent };
    case 'page': return { caption: t('page.title'), value: `${(d.page || 0) + 1}/${d.pages || 1}`, color: accent, detail: (d.pageOverflow ?? d.overflow) ? t('widget.more', { n: d.pageOverflow ?? d.overflow }) : '' };
    default: return { caption: '', value: '', color: accent };
  }
}
const WIDGET_ICONS = { effort: 'effort', voice: 'voice', stop: 'stop', model: 'model', next: 'next', project: 'folder', page: 'page' };

const captionText = (x, y, text, color = '#8a8e99') => `<text x="${x}" y="${y}" text-anchor="middle" font-size="19" font-weight="600" fill="${color}" letter-spacing="1">${esc(text)}</text>`;
// The largest size at which a word fits one screen; a long name goes on two lines.
function valueText(x, y, text, color = '#fff') {
  const lines = wrap(text, 9, 2);
  const longest = Math.max(1, ...lines.map(l => l.length));
  const size = Math.min(44, Math.floor(214 / longest), ...lines.map(l => fit(l, 44, 0, U - 4)));
  const top = y - ((lines.length - 1) * (size + 2)) / 2;
  return lines.map((l, i) => `<text x="${x}" y="${top + i * (size + 2)}" text-anchor="middle" font-size="${size}" font-weight="700" fill="${color}">${esc(l)}</text>`).join('');
}

// One dot per session on one screen, in its state's colour. `fill-opacity`, not `opacity`: resvg
// aborts the process on an element with opacity far outside the picture, which a dot on another
// screen of the widget is.
function sessionDots(x, states, tick, hidden) {
  const cols = 4;
  const rows = Math.max(1, Math.ceil(states.length / cols));
  let out = '';
  states.forEach((s, i) => {
    const cx = x + 27 + (i % cols) * 30;
    const cy = 76 - ((rows - 1) * 32) / 2 + Math.floor(i / cols) * 32;
    const dim = s === 'working' && tick % 2 ? 0.45 : 1;
    out += s ? `<circle cx="${cx}" cy="${cy}" r="11" fill="${COLORS[s]}" fill-opacity="${dim}"/>` : `<circle cx="${cx}" cy="${cy}" r="9" fill="none" stroke="${COLORS.empty}" stroke-width="3"/>`;
  });
  if (hidden) out += captionText(x + 72, 136, `+${hidden}`);
  return out;
}

// The widget as one picture per screen it covers.
function stripWidget(face, data = {}, span = 1) {
  if (face === 'blank' || !face) return Array.from({ length: span }, () => frame(''));
  // While a question's choices are open, the knob reads and Voice is Other.
  if (data.question && (face === 'effort' || (face === 'voice' && !data.question.other))) {
    const bar = data.providerAccent ? `<rect width="${U}" height="6" fill="${data.providerAccent}"/>` : '';
    return Array.from({ length: span }, (_, i) => (face === 'effort' && i === span - 1 ? readFace(data.question, bar) : frame(bar)));
  }
  if (span === 1 && ['voice', 'stop', 'effort'].includes(face)) return [stripFace(face, data)];
  const width = cellX(span - 1) + U;
  let inner = data.providerAccent ? `<rect width="${width}" height="6" fill="${data.providerAccent}"/>` : '';
  if (face === 'sessions') {
    const states = data.sessions || [];
    const each = 12;
    const shown = states.slice(0, each * span);
    // Filled screen by screen in whole rows, spread evenly when there is room.
    const per = Math.min(each, Math.max(4, Math.ceil(shown.length / span / 4) * 4));
    for (let i = 0; i < span; i++) inner += sessionDots(cellX(i), shown.slice(i * per, (i + 1) * per), data.tick || 0, i === span - 1 ? states.length - shown.length + (data.overflow || 0) : 0);
  } else {
    const r = readout(face, data);
    const mid = i => cellX(i) + U / 2;
    if (face === 'voice' && data.listening) inner += `<rect width="${width}" height="${U}" fill="${r.color}" opacity="${data.tick % 2 ? 0.22 : 0.1}"/>`;
    if (span === 1) {
      inner += captionText(72, 40, r.caption) + valueText(72, 96, r.value, r.color);
    } else {
      inner += icon(WIDGET_ICONS[face], cellX(0) + 40, 22, 64, r.color, 2.1) + captionText(mid(0), 112, r.caption);
      inner += valueText(mid(1), face === 'effort' && span === 2 ? 70 : 82, r.value, face === 'effort' ? r.color : '#fff');
      if (span === 3 && face !== 'effort') {
        inner += r.detail
          ? wrap(r.detail, 11, 3).map((l, i, all) => `<text x="${mid(2)}" y="${78 + (i - (all.length - 1) / 2) * 24}" text-anchor="middle" font-size="20" font-weight="600" fill="#c7c9d1">${esc(l)}</text>`).join('')
          : captionText(mid(2), 80, data.providerLabel || '', data.providerAccent);
      }
      if (face === 'effort') {
        // The level bars of the small screen, all on the last one: spread along the widget, the
        // current level could fall into a gap.
        const list = levelsOf(data);
        const many = list.length > 5;
        inner += `<g transform="translate(${cellX(span - 1)} 0)">${effortBars(list, data.level, data.pending, data.effortColors, { baseline: span === 3 ? 92 : 128, w: many ? 14 : 16, gap: many ? 4 : 6 })}</g>`;
      }
    }
  }
  return Array.from({ length: span }, (_, i) => frame(i ? `<g transform="translate(${-cellX(i)} 0)">${inner}</g>` : inner));
}

function offlineFace(label) {
  return frame(`<rect x="10" y="10" width="${U - 20}" height="${U - 20}" rx="18" fill="none" stroke="${COLORS.error}" stroke-opacity="0.6" stroke-width="3" stroke-dasharray="7 7"/>` +
    `<text x="72" y="68" text-anchor="middle" font-size="17" font-weight="700" fill="${COLORS.error}">${t('offline')}</text>` +
    `<text x="72" y="92" text-anchor="middle" font-size="14" font-weight="600" fill="#8a8e99">${esc(String(label || '').slice(0, 14))}</text>`);
}

// ---------- rasterising ----------
// Faces are drawn at the pad's native key size, so nothing is ever scaled twice.
function setKeySize(n) {
  const v = Math.max(16, Math.round(Number(n) || 0));
  if (v === S) return;
  S = v;
  cache.clear(); // every cached face was drawn at the old size
}
const keySize = () => S;

const cache = new Map();
function cached(key, make) {
  const hit = cache.get(key);
  if (hit) return hit;
  const out = make();
  if (cache.size > 300) cache.clear();
  cache.set(key, out);
  return out;
}

function render(svg) {
  if (!Resvg) throw new Error('@resvg/resvg-js is not installed, so key faces cannot be drawn');
  // Reading the fonts takes longer than drawing a face, so a face without text does without them.
  const font = svg.includes('<text')
    ? { fontFiles: FONT_FILES, loadSystemFonts: FONT_FILES.length === 0, defaultFontFamily: FONT_FAMILY }
    : { loadSystemFonts: false };
  return new Resvg(svg, { fitTo: { mode: 'width', value: S }, font }).render();
}

// Raw RGBA pixels, for device code that has to rotate, mirror or swap channels before sending.
function toRgba(svg) {
  return cached(`rgba:${S}:${svg}`, () => {
    const img = render(svg);
    return { data: Buffer.from(img.pixels), width: img.width, height: img.height };
  });
}

function toPng(svg) {
  return cached(`png:${S}:${svg}`, () => Buffer.from(render(svg).asPng()));
}

// jpeg-js wants RGBA in, and most pads in this family want baseline JPEG out.
function encodeJpeg(rgba, quality = 90) {
  if (!jpeg) throw new Error('jpeg-js is not installed, so JPEG key images cannot be built');
  return Buffer.from(jpeg.encode({ data: rgba.data, width: rgba.width, height: rgba.height }, quality).data);
}

function toJpeg(svg, quality = 90) {
  return cached(`jpeg:${S}:${quality}:${svg}`, () => encodeJpeg(toRgba(svg), quality));
}

// Only used by tools/faces.js to preview the deck in a browser.
function toDataUrl(svg) {
  return `data:image/png;base64,${toPng(svg).toString('base64')}`;
}

// The key that opens the assistant page. It lights up like a session slot: amber when a subthread
// needs you, red when one failed, blue while some work. s: assistant-page.js summary().
function assistantFace(s) {
  const c = !s.ready ? COLORS.empty : s.waiting ? COLORS.input : s.failed ? COLORS.error : s.working ? COLORS.working : COLORS.idle;
  const lit = s.ready && (s.waiting || s.failed || s.working);
  let inner = `<defs><radialGradient id="g" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${c}" stop-opacity="${lit ? 0.5 : 0.12}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${U}" height="${U}" fill="url(#g)"/><rect ${CAP} fill="none" stroke="${c}" stroke-opacity="${lit ? 0.95 : 0.6}" stroke-width="5"/>`;
  inner += icon('assistant', 14, 14, 40, s.ready ? '#fff' : '#6f7380', 1.9);
  if (s.waiting + s.failed) {
    inner += `<circle cx="114" cy="34" r="20" fill="${c}"/><text x="114" y="42" text-anchor="middle" font-size="${s.waiting + s.failed > 9 ? 19 : 23}" font-weight="700" fill="#111">${s.waiting + s.failed > 99 ? '99+' : s.waiting + s.failed}</text>`;
  }
  inner += `<text x="14" y="88" font-size="${(s.name || t('assistant.name')).length > 7 ? 20 : 28}" font-weight="700" fill="${s.ready ? '#fff' : '#6f7380'}">${esc((s.name || t('assistant.name')).slice(0, 11))}</text>`;
  const status = !s.ready ? t('assistant.absent') : s.waiting ? stateName('input') : s.failed ? t('assistant.failed') : s.working ? stateName('working') : s.known === false ? t('assistant.openChat') : t('assistant.quiet');
  inner += `<text x="14" y="110" font-size="16" font-weight="600" fill="${lit ? c : '#8b8f99'}">${status}</text>`;
  const foot = s.sample ? t('assistant.sample') : s.working ? t('assistant.active', { n: s.working }) : '';
  if (foot) inner += `<text x="14" y="131" font-size="14" font-weight="600" fill="#9ea2ad">${foot}</text>`;
  return frame(inner);
}

// The keys of the open assistant page, or null for a face that is not one of them.
function assistantPageFace(b, view, tick) {
  switch (b.face) {
    case 'assistant.thread': return slotFace(view.thread(b.thread), tick);
    case 'assistant.back': return commandFace('back', t('key.back'));
    case 'assistant.next': return commandFace('page', t('page.of', { page: view.page() + 1, pages: view.pages() }));
    case 'assistant.empty': return slotFace(null);
    case 'assistant.chat': return commandFace('assistant', t('key.chat'));
    case 'assistant.waiting': {
      const { waiting, failed } = view.summary();
      return nextFace(waiting + failed, !waiting);
    }
    default: return null;
  }
}

module.exports = {
  tapBadge, assistantFace, assistantPageFace, questionFace, allowFace, CHOICE_ICONS, faceName, nextFace,
  pictureFace, behindFace, shrinkPicture, stripWidget,
  markTarget, slotFace, commandFace, askFace, effortFace, pageFace, projectFace, modelFace, stripFace, offlineFace,
  toRgba, toPng, toJpeg, encodeJpeg, toDataUrl,
  setKeySize, keySize, icon, frame,
  EFFORTS, effortColor, MODELS, COLORS, ICONS, KEY_BORDERS, SKIP_GREY, QUESTION_PURPLE, HOLD_GREY, HOLD_REST, holdMark, modelFamily, modelLabel,
};
