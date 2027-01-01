// Each pad's own configuration in config.json, by the pad's id ("virtual" for the one in the window):
//
//   "pads": { "n1-0123456789ab": { "name": "Desk", "brightness": 60, "layout": { ... }, "profiles": { ... }, "profile": "Reviews" },
//             "virtual": { ... } }
//
// layout, profiles and profile mean what they do at the top of the file, and come together: a pad with
// any of them uses no part of the top's. A pad with none uses the top's, as the only pad there is does.
// Without an id, everything here is about the top of the file. The functions change nothing themselves:
// they return the settings as they would be.
const LAYOUT = ['layout', 'profiles', 'profile'];
// Settings a pad can have for itself, else the top's. Copied with the buttons. What they may be: pad-files.js.
const SETTINGS = ['dimUnavailable', 'holdCancelMs', 'tapWindowMs', 'effortApplyMs', 'voiceSendMs', 'voiceHoldSendMs', 'voiceHoldStartMs', 'easterEgg'];
// These go with the hardware, so they stay when another pad's configuration is copied onto it.
const HARDWARE = ['brightness', 'keyPx', 'stripPx', 'slotScheme'];
// What makes up a configuration. `previous`: the one before the last copy onto this pad.
const COPIED = [...LAYOUT, ...SETTINGS];
const OWN = [...COPIED, 'previous'];

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const without = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const padsOf = cfg => (isObject(cfg.pads) ? cfg.pads : {});
// A pad's own part, and the settings with another in its place. Without an id, that is the whole file.
const entry = (cfg, id) => (id === undefined ? cfg : Object.hasOwn(padsOf(cfg), id) && isObject(cfg.pads[id]) ? cfg.pads[id] : {});
const hasLayout = own => LAYOUT.some(k => own[k] !== undefined);
const withEntry = (cfg, id, own) => (id === undefined ? own : { ...cfg, pads: { ...padsOf(cfg), [id]: own } });

// The settings as one pad sees them.
function seenBy(cfg, id) {
  if (id === undefined) return cfg;
  const own = entry(cfg, id);
  return { ...(hasLayout(own) ? without(cfg, LAYOUT) : cfg), ...pick(own, [...LAYOUT, ...SETTINGS, ...HARDWARE]) };
}
// The settings once that pad's layout and profiles are those of `seen`, something seenBy() gave, changed.
function withSeen(cfg, id, seen) {
  return withEntry(cfg, id, { ...without(entry(cfg, id), LAYOUT), ...pick(seen, LAYOUT) });
}

// What a pad uses, as another can be given it: all its buttons and profiles, and the settings.
function configuration(cfg, id) {
  const layout = pick(seenBy(cfg, id), LAYOUT);
  return { ...(hasLayout(layout) ? layout : { layout: { version: 1 } }), ...pick(seenBy(cfg, id), SETTINGS) };
}
// A configuration in place of a pad's, which keeps the one it had for undo().
function give(cfg, to, config) {
  if (to === '__proto__') throw new Error('not a pad');
  const was = entry(cfg, to);
  return withEntry(cfg, to, { ...without(was, OWN), ...pick(config, COPIED), previous: pick(was, COPIED) });
}
function copy(cfg, from, to) {
  if (from === to) throw new Error(`${from} is the same pad`);
  return give(cfg, to, configuration(cfg, from));
}
const canUndo = (cfg, id) => isObject(entry(cfg, id).previous);
// The configuration before the copy, and the copy, with what was edited since, in its place.
function undo(cfg, id) {
  if (!canUndo(cfg, id)) throw new Error(`no copy to undo on ${id}`);
  const was = entry(cfg, id);
  return withEntry(cfg, id, { ...without(was, OWN), ...pick(was.previous, COPIED), previous: pick(was, COPIED) });
}

// The ids of the pads whose configuration is not the same in both.
function changed(a, b) {
  const own = (cfg, id) => JSON.stringify(pick(entry(cfg, id), OWN));
  return [...new Set([...Object.keys(padsOf(a)), ...Object.keys(padsOf(b))])].filter(id => own(a, id) !== own(b, id));
}
// `cfg` with the configuration these pads have in `from`; what else it says about them stays.
const take = (cfg, from, ids) => ids.reduce((out, id) => withEntry(out, id, { ...without(entry(out, id), OWN), ...pick(entry(from, id), OWN) }), cfg);

module.exports = { LAYOUT, SETTINGS, OWN, seenBy, withSeen, configuration, give, copy, canUndo, undo, changed, take };
