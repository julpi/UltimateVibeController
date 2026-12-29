// The physical pad, and nothing else: what the VSD N1 has, where it sits, how the device
// reports it. What each control does is the layout's business (layout.js).
//
//   key1 ... key15   the LCD keys, 3 columns x 5 rows, top-left first, left to right
//   round1, round2   the two round buttons above the keys (the x and division marks)
//   knob             press (single, double, triple, long), and left / right turns
//   strip1 ... 3     the three small screens on the top strip: display only. strip1 sits above
//                    round1, strip2 above round2, strip3 above the knob.
const COLS = 3;
const ROWS = 5;

// A press held longer than this is a long press.
const HOLD_MS = 700;

const KEYS = Array.from({ length: COLS * ROWS }, (_, index) => ({
  id: `key${index + 1}`, kind: 'key', index, row: Math.floor(index / COLS), col: index % COLS,
}));
const ROUNDS = [0, 1].map(index => ({ id: `round${index + 1}`, kind: 'round', index }));
const KNOB = { id: 'knob', kind: 'knob', index: 0 };
// `below`: the control under each strip screen. A widget that names what that control does also
// shows its hold mark and greying.
const STRIPS = [
  { id: 'strip1', kind: 'strip', index: 0, below: 'round1' },
  { id: 'strip2', kind: 'strip', index: 1, below: 'round2' },
  { id: 'strip3', kind: 'strip', index: 2, below: 'knob' },
];

const PRESSABLE = [...KEYS, ...ROUNDS, KNOB];
const ALL = [...PRESSABLE, ...STRIPS];
const BY_ID = Object.fromEntries(ALL.map(c => [c.id, c]));

const GESTURES = ['single', 'double', 'triple', 'long'];
const TURNS = ['left', 'right'];

// The control a device event names: ('key', 0) -> key1, ('round', 1) -> round2.
function control(kind, index) {
  if (kind === 'key') return KEYS[index] || null;
  if (kind === 'round') return ROUNDS[index] || null;
  if (kind === 'knob') return KNOB;
  return null;
}

// What a control accepts in the layout: every pressable one takes the four gestures, the knob
// also its two turns, a strip screen only a face.
function fieldsFor(id) {
  const c = BY_ID[id];
  if (!c) return null;
  if (c.kind === 'strip') return [];
  return c.kind === 'knob' ? [...GESTURES, ...TURNS] : GESTURES;
}

// How many screens a strip widget may cover: from its own screen to the right end of the strip.
const spansFor = c => (c.kind === 'strip' ? STRIPS.slice(c.index).map((_, i) => i + 1) : []);

module.exports = { spansFor, COLS, ROWS, HOLD_MS, KEYS, ROUNDS, KNOB, STRIPS, PRESSABLE, ALL, BY_ID, GESTURES, TURNS, control, fieldsFor };
