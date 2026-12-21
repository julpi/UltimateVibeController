// The layout: which action each control runs for each gesture, and what each key shows.
// The shipped default is default-layout.json (today's pad). config.json "gestures", the older
// per-action setting, is folded in on top.
//
// A resolved binding, per control id (controls.js):
//   { face, slot, single, double, triple, long, left, right }
// face: what the key draws (render.js); slot: 1-based session slot, for a slot face;
// the rest: action names (actions.js), each optional.
const C = require('./controls');
const { actionName } = require('./actions');
const DEFAULT = require('./default-layout.json');

const clone = o => JSON.parse(JSON.stringify(o));

// The name an old "gestures" entry used for a control: its face, and the knob's own name.
const legacyName = (id, b) => (id === 'knob' ? 'knob' : b.face);

function foldGestures(controls, gestures, problems) {
  if (!gestures || typeof gestures !== 'object') return;
  for (const [id, b] of Object.entries(controls)) {
    const fields = C.fieldsFor(id);
    if (!fields || !fields.length) continue;
    const own = gestures[legacyName(id, b)];
    if (!own || typeof own !== 'object') continue;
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

function build(cfg = {}) {
  const problems = [];
  const controls = clone(DEFAULT.controls);
  foldGestures(controls, cfg.gestures, problems);
  // Page 2 adds as many slots as the page has slot keys.
  const slotsPerPage = C.KEYS.filter(k => (controls[k.id] || {}).face === 'slot').length;
  return { controls, slotsPerPage, problems };
}

// Resolved once per config object: loadConfig() hands back the same object until the file changes.
const cache = new WeakMap();
function resolve(config = {}) {
  let r = cache.get(config);
  if (!r) { r = build(config); cache.set(config, r); }
  return r;
}

module.exports = { resolve, DEFAULT };
