// The one description of what can be put on the pad: every button and every widget of the top
// strip, where each may go, whether there can be several, what its presses do to begin with, and
// what can be set on it. The layout's checks (layout.js), the files for editors (editor-files.js),
// the edit mode (layout-edit.js) and the README's tables all read it from here, together with the
// actions (actions.js) and the controls (controls.js), so a new button is described once.
//
// A button is known by its face, the name config.json has for it. Its name in words is the text
// "button.<face>" in src/lang/.
//
//   on       the kinds of control it may go on. The knob has no buttons: only its presses and turns
//            are set.
//   many     the palette keeps offering it however many are on the pad. Of the others it offers one;
//            the deck itself runs any number that someone writes into config.json.
//   live     its face shows something of its own that changes, so it takes no name and no symbol, and
//            a picture sits dimmed behind it
//   slot     it stands for a session, and has a number
//   presses  what its presses do until you change them
const C = require('./controls');
const { ACTIONS } = require('./actions');
const { t } = require('./locale');

const ANY = ['key', 'round'];
const BUTTONS = {
  slot: { on: ['key'], many: true, live: true, slot: true, presses: { single: 'slot.jump', long: 'slot.hide' } },
  new: { on: ANY, presses: { single: 'new' } },
  approve: { on: ANY, presses: { single: 'approve' } },
  reject: { on: ANY, presses: { single: 'reject', long: 'composer.clear' } },
  ship: { on: ANY, presses: { single: 'ship' } },
  plan: { on: ANY, presses: { single: 'plan', long: 'code-review' } },
  voice: { on: ANY, presses: { single: 'voice.toggle', double: 'voice.call', long: 'voice.send-slow' } },
  stop: { on: ANY, presses: { single: 'stop' } },
  model: { on: ANY, live: true, presses: { single: 'model.next', long: 'model.default' } },
  effort: { on: ANY, live: true, presses: { single: 'effort.apply' } },
  next: { on: ANY, live: true, presses: { single: 'next' } },
  page: { on: ANY, live: true, presses: { single: 'page.toggle', long: 'app.cycle' } },
  project: { on: ANY, live: true, presses: { single: 'project.next', long: 'project.all' } },
  assistant: { on: ['key'], live: true, slot: true, presses: { single: 'assistant.open', long: 'slot.hide' } },
  blank: { on: ANY, many: true, presses: {} },
};
// What a screen of the top strip can show. A wide one covers the screens to its right as well.
const WIDGETS = {
  voice: {}, stop: {}, effort: {}, model: {}, next: {}, project: {}, page: {}, sessions: {}, blank: { many: true },
};

const facesOn = kind => (kind === 'strip' ? Object.keys(WIDGETS) : Object.keys(BUTTONS).filter(f => BUTTONS[f].on.includes(kind)));
const goesOn = (face, kind) => facesOn(kind).includes(face);

const nameOf = face => t(`button.${face}`);

// What a control's entry in the layout may have besides its presses.
const EXTRAS = { key: ['face', 'slot', 'image', 'icon', 'label'], round: ['face', 'slot'], knob: ['slot'], strip: ['face', 'span'] };
// Of a key's own picture, symbol and name, those that its face leaves room for.
const decorations = face => (BUTTONS[face].live ? ['image'] : ['label', 'icon', 'image']);

// Whether a name shows nothing: spaces and characters that are not drawn.
const unseen = name => /^[\s\p{Cc}\p{Cf}\p{DI}\u2800]*$/u.test(name);

// A button as it comes out of the palette. `slot`: the number of a session's key.
const fresh = (face, slot) => ({ face, ...(BUTTONS[face].slot ? { slot } : {}), ...BUTTONS[face].presses });

// The presses a control may not have next to its others, with the reason: { <gesture>: why }. What says
// Reject, by its face or its tap, never approves. And where the tap answers a request, a double or triple
// press would either hold up the answer or give it, when its first tap comes. Even "none" holds it up.
const ANSWERS = ['approve', 'reject'];
const PRESSES = [...C.GESTURES, ...C.TURNS];
function unsafe(b) {
  const out = {};
  if (b.face === 'reject' || b.single === 'reject') for (const g of PRESSES) if (b[g] === 'approve') out[g] = 'a control that says Reject cannot approve';
  if (ANSWERS.includes(b.single)) for (const g of ['double', 'triple']) if (b[g]) out[g] ??= `a control whose tap is ${b.single} has no ${g} press`;
  return out;
}

// The actions worth offering for one gesture. "Nothing" is no action: the gesture is left out.
function actionsFor(kind, gesture, face) {
  return Object.keys(ACTIONS).filter(name => {
    const { only, needs = [] } = ACTIONS[name];
    if (name === 'none') return false;
    if (name === 'approve' && face === 'reject' && gesture !== 'single') return false;
    if (needs.includes('slot') && !(face && BUTTONS[face].slot)) return false;
    return !only || (only.on.includes(kind) && only.gestures.includes(gesture));
  });
}

// Everything that can be set on a button where it is, in the order a menu shows it:
// [{ field, type, values }]. type: action (one of `values`, or nothing), choice (one of `values`),
// text, file (a path). A session's number is not among them: it follows from the layout.
function optionsOf(kind, face, spans = [1, 2, 3]) {
  if (kind === 'strip') return [{ field: 'face', type: 'choice', values: facesOn(kind) }, { field: 'span', type: 'choice', values: spans }];
  const gestures = kind === 'knob' ? [...C.GESTURES, ...C.TURNS] : C.GESTURES;
  const presses = gestures.filter(g => !(ANSWERS.includes(face) && ['double', 'triple'].includes(g))).map(field => ({ field, type: 'action', values: actionsFor(kind, field, face) }));
  if (kind !== 'key') return presses;
  return [...presses, ...decorations(face).map(field => ({ field, type: field === 'label' ? 'text' : 'file' }))];
}

module.exports = { BUTTONS, WIDGETS, nameOf, EXTRAS, ANSWERS, unsafe, facesOn, goesOn, decorations, unseen, fresh, actionsFor, optionsOf };
