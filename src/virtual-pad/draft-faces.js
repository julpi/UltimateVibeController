// The faces of edit mode: every control of a draft, and everything in the palette. They are the pad's
// own faces, alive, but for a session key with no session and the assistant's: those show an example,
// as an empty key would not say what it is.
const C = require('../controls');
const B = require('../buttons');
const R = require('../render');

const holdMarked = (svg, b) => (b.long ? R.holdMark(svg, R.KEY_BORDERS[b.face] || R.HOLD_GREY) : svg);
const example = n => ({ title: B.nameOf('slot'), project: '', state: 'idle', since: Date.now(), index: n - 1 });

// face(b): a face as the pad draws it. session(i): the session in a slot, or null. widgets: what the
// strip widgets show (render.js stripWidget).
function draftFaces(draft, { face, session, widgets }) {
  function key(b) {
    if (b.face === 'slot') return R.slotFace(session(b.slot - 1) || example(b.slot), 0);
    if (b.face === 'assistant') return R.assistantFace({ name: '', ready: true, known: false, waiting: 0, failed: 0, working: 0 });
    if (b.face === 'blank' && !b.image && !b.icon && !b.label) return R.slotFace(null, 0);
    return face(b);
  }
  const out = {};
  for (const { id, kind, index } of C.ALL) {
    const b = draft.controls[id];
    if (kind === 'strip') { if (!b.covered) R.stripWidget(b.face, widgets, b.span || 1).forEach((svg, n) => { out[C.STRIPS[index + n].id] = svg; }); }
    else if (kind === 'knob') out[id] = face({ face: 'effort', single: 'effort.apply' });
    else out[id] = holdMarked(key(b), b);
  }
  for (const f of Object.keys(B.BUTTONS)) out[`button ${f}`] = f === 'slot' ? R.slotFace(example(1), 0) : key({ face: f, ...B.BUTTONS[f].presses });
  for (const f of Object.keys(B.WIDGETS)) [out[`widget ${f}`]] = R.stripWidget(f, widgets, 1);
  return out;
}

module.exports = { draftFaces };
