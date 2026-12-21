// The layout: which action each control runs for each gesture, and what each key shows.
//
// Three layers, later ones winning:
//   1. default-layout.json, the shipped pad;
//   2. config.json "gestures", the older per-action setting, folded into every control showing
//      that face (and the knob), except the controls the layout section sets;
//   3. config.json "layout": { "version": 1, "controls": { "<control id>": { ... } } }. A control
//      listed there replaces that control's default as a whole; every other control stays default.
//
// A resolved binding, per control id (controls.js):
//   { face, slot, single, double, triple, long, left, right }
// face: what the key draws (render.js), by default the face of its single action; slot: 1-based
// session slot, for a slot face or a slot action; the rest: action names (actions.js), each
// optional. A problem never stops the deck: it is reported, and only the faulty part is dropped.
const C = require('./controls');
const { ACTIONS, actionName } = require('./actions');
const DEFAULT = require('./default-layout.json');

const VERSION = 1;
const KEY_FACES = ['slot', 'new', 'approve', 'reject', 'ship', 'plan', 'voice', 'stop', 'model', 'effort', 'next', 'page', 'project', 'blank'];
const STRIP_FACES = ['voice', 'stop', 'effort', 'blank'];

const clone = o => JSON.parse(JSON.stringify(o));
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// The name an old "gestures" entry used for a control: its face, and the knob's own name.
const legacyName = (id, b) => (id === 'knob' ? 'knob' : b.face);

function foldGestures(controls, gestures, skip, problems) {
  if (gestures === undefined) return;
  if (!isObject(gestures)) { problems.push('gestures: not an object; ignored'); return; }
  for (const [id, b] of Object.entries(controls)) {
    if (skip.has(id) || !C.fieldsFor(id).length) continue;
    const own = gestures[legacyName(id, b)];
    if (!isObject(own)) continue;
    for (const g of C.GESTURES) {
      if (!(g in own)) continue;
      // Empty (null, "", false), as before: a tap or hold keeps the control's own action, and a
      // double or triple is unbound (so null clears the knob's fireworks).
      if (!own[g]) {
        if (g === 'double' || g === 'triple') delete b[g];
        continue;
      }
      const name = actionName(own[g]);
      if (!name) problems.push(`gestures: unknown action "${own[g]}" on ${legacyName(id, b)} ${g}`);
      b[g] = name || 'none';
    }
  }
}

// One control's entry from the layout section, checked. Returns the binding, or null to keep the
// default (the entry is unusable as a whole).
function control(id, entry, problems) {
  const where = `layout.controls.${id}`;
  const c = C.BY_ID[id];
  // null: nothing on this control (a dark key, presses do nothing).
  if (entry === null) return { face: 'blank' };
  if (!isObject(entry)) { problems.push(`${where}: not an object; default kept`); return null; }
  const fields = C.fieldsFor(id);
  const b = {};
  for (const [field, value] of Object.entries(entry)) {
    if (field === 'face' || field === 'slot') continue;
    if (!fields.includes(field)) {
      problems.push(`${where}.${field}: ${c.kind === 'strip' ? 'a strip screen only takes a face' : `not a ${c.kind === 'knob' ? 'knob' : c.kind} gesture`}; ignored`);
      continue;
    }
    // null or "": nothing on this gesture.
    if (value === null || value === '') continue;
    const name = actionName(value);
    if (!name) { problems.push(`${where}.${field}: unknown action ${JSON.stringify(value)}; does nothing`); continue; }
    b[field] = name;
  }
  if ('slot' in entry && c.kind === 'strip') problems.push(`${where}.slot: a strip screen only takes a face; ignored`);
  else if ('slot' in entry) {
    if (Number.isInteger(entry.slot) && entry.slot >= 1) b.slot = entry.slot;
    else problems.push(`${where}.slot: ${JSON.stringify(entry.slot)} is not a slot number (1, 2, ...); ignored`);
  }
  const faces = c.kind === 'strip' ? STRIP_FACES : KEY_FACES;
  if ('face' in entry) {
    if (faces.includes(entry.face)) b.face = entry.face;
    else problems.push(`${where}.face: unknown face ${JSON.stringify(entry.face)}; ${c.kind === 'strip' ? 'blank' : "the single action's face is used"}`);
  }
  if (!b.face) {
    if (c.kind === 'strip') b.face = 'face' in entry ? 'blank' : DEFAULT.controls[id].face;
    else if (c.kind !== 'knob') b.face = (b.single && ACTIONS[b.single].face) || 'blank';
  }
  if (b.face === 'slot' && c.kind !== 'key') {
    problems.push(`${where}.face: only keys show a slot; the single action's face is used`);
    b.face = (b.single && ACTIONS[b.single].face) || 'blank';
  }
  if (b.face === 'slot' && !b.slot) {
    problems.push(`${where}: a slot face needs "slot"; blank`);
    b.face = 'blank';
  }
  for (const g of fields) {
    const a = ACTIONS[b[g]];
    if (a && (a.needs || []).includes('slot') && !b.slot) {
      problems.push(`${where}.${g}: ${b[g]} needs "slot"; does nothing`);
      delete b[g];
    }
  }
  // A slot nothing uses (no slot face, no slot action) is dropped, so it cannot move the pages.
  if (b.slot && b.face !== 'slot' && !fields.some(g => (ACTIONS[b[g]]?.needs || []).includes('slot'))) {
    problems.push(`${where}.slot: nothing on this control uses a slot; ignored`);
    delete b.slot;
  }
  return b;
}

function build(cfg = {}) {
  const problems = [];
  const controls = clone(DEFAULT.controls);
  const own = new Set();
  const layout = cfg.layout;
  if (layout !== undefined && layout !== null) {
    if (!isObject(layout)) problems.push('layout: not an object; default layout used');
    else {
      if ('version' in layout && layout.version !== VERSION) problems.push(`layout.version: ${JSON.stringify(layout.version)}, this deck reads version ${VERSION}; read as ${VERSION}`);
      for (const k of Object.keys(layout)) if (k !== 'version' && k !== 'controls') problems.push(`layout.${k}: unknown; ignored`);
      if (layout.controls !== undefined && !isObject(layout.controls)) problems.push('layout.controls: not an object; ignored');
      else {
        for (const [id, entry] of Object.entries(layout.controls || {})) {
          if (!Object.hasOwn(C.BY_ID, id)) { problems.push(`layout.controls.${id}: no such control; ignored`); continue; }
          const b = control(id, entry, problems);
          if (b) { controls[id] = b; own.add(id); }
        }
      }
    }
  }
  foldGestures(controls, cfg.gestures, own, problems);
  // Page 2 adds the highest slot number any control reaches on page 1 (6 by default), so moving
  // or removing a slot key never shifts the others or reaches a slot twice.
  const slots = [...new Set(Object.values(controls).map(b => b.slot).filter(Number.isInteger))];
  const slotsPerPage = Math.max(0, ...slots) || 6;
  // The slots the two pages reach (0-based), so sessions are only placed where a key shows them.
  // Page 2 exists only while some control switches to it.
  const pages = Object.values(controls).some(b => Object.values(b).includes('page.toggle')) ? 2 : 1;
  const reach = [0, 1].slice(0, pages).flatMap(p => slots.map(s => s - 1 + p * slotsPerPage)).sort((a, b) => a - b);
  return { controls, slotsPerPage, pages, reach, problems };
}

// Resolved once per config object: loadConfig() hands back the same object until the file changes.
const cache = new WeakMap();
function resolve(config = {}) {
  let r = cache.get(config);
  if (!r) { r = build(config); cache.set(config, r); }
  return r;
}

module.exports = { resolve, DEFAULT, VERSION, KEY_FACES, STRIP_FACES };
