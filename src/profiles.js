// Profiles: several layouts in config.json, one of them in force. The layout section is the first
// one, always there; the others are under "profiles", and "profile" names the one in use:
//
//   "layout": { "version": 1, "name": "Everyday", ... },
//   "profiles": { "Reviews": { "version": 1, ... } },
//   "profile": "Reviews"
//
// A profile holds what a layout section does (buttons, widgets, pages, effort colours, each app's own
// part); every other setting is the same in all of them. Known by its id: its name, and '' for the
// layout section. The steps below return the settings to save, and change nothing themselves.
const { t } = require('./locale');
const { readSettings, saveSettings } = require('./config-edit');
const Pads = require('./pad-configs');

const MAX_NAME = 40;
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const others = cfg => (isObject(cfg.profiles) ? cfg.profiles : {});
const has = (cfg, id) => id === '' || Object.hasOwn(others(cfg), id);
const sectionOf = (cfg, id) => (id === '' ? cfg.layout : others(cfg)[id]);

// The id of the profile in use. One that is not there is a mistake, told in problem().
const chosen = cfg => (typeof cfg.profile === 'string' && has(cfg, cfg.profile) ? cfg.profile : '');
function problem(cfg) {
  const { profile } = cfg;
  if (profile === undefined || profile === null || (typeof profile === 'string' && has(cfg, profile))) return null;
  return `profile: there is no ${JSON.stringify(profile)}; the layout section is used`;
}
// The settings as the layout reads them: with the profile in use as the layout section. `pad`: as that
// pad sees them (pad-configs.js).
function inForce(all, pad) {
  const cfg = Pads.seenBy(all, pad);
  return chosen(cfg) === '' ? cfg : { ...cfg, layout: sectionOf(cfg, chosen(cfg)) };
}

const nameOf = (cfg, id) => id || (typeof cfg.layout?.name === 'string' && cfg.layout.name.trim()) || t('profile.standard');
const list = cfg => ['', ...Object.keys(others(cfg))].map(id => ({ id, name: nameOf(cfg, id), on: id === chosen(cfg) }));

function known(cfg, id) {
  if (!has(cfg, id)) throw new Error(`no profile ${JSON.stringify(id)}`);
}
// A name as it is kept: not empty, not long, one line, and no other profile's. `but`: the one it is for.
function goodName(cfg, name, but) {
  const s = String(name).trim();
  if (!s || s.length > MAX_NAME || /\p{C}/u.test(s) || s === '__proto__') throw Object.assign(new Error('not a name for a profile'), { code: 'NAME' });
  if (list(cfg).some(p => p.id !== but && p.name.toLowerCase() === s.toLowerCase())) throw Object.assign(new Error(`there is a profile ${s} already`), { code: 'TAKEN' });
  return s;
}

function choose(cfg, id) {
  known(cfg, id);
  return { profile: id };
}
// A new one, with the buttons of another, and in use from then on.
function create(cfg, from, name) {
  known(cfg, from);
  const s = goodName(cfg, name);
  const { name: _, ...section } = sectionOf(cfg, from) || { version: 1 };
  return { profiles: { ...others(cfg), [s]: section }, profile: s };
}
function rename(cfg, id, name) {
  known(cfg, id);
  const s = goodName(cfg, name, id);
  if (id === '') return { layout: { version: 1, ...cfg.layout, name: s } };
  const profiles = Object.fromEntries(Object.entries(others(cfg)).map(([k, v]) => [k === id ? s : k, v]));
  return { profiles, ...(chosen(cfg) === id ? { profile: s } : {}) };
}
function remove(cfg, id) {
  known(cfg, id);
  if (id === '') throw new Error('the first profile stays');
  const { [id]: _, ...profiles } = others(cfg);
  return { profiles, ...(chosen(cfg) === id ? { profile: '' } : {}) };
}

// The settings with another layout in the profile in use.
function withLayout(cfg, layout) {
  const id = chosen(cfg);
  return id === '' ? { ...cfg, layout } : { ...cfg, profiles: { ...others(cfg), [id]: layout } };
}

// Everything the edit mode can change in config.json, at the top and in each pad's own part. A setting
// that is gone is there as undefined.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function changes(before, after) {
  const top = Object.fromEntries(Pads.OWN.filter(k => !same(before[k], after[k])).map(k => [k, after[k]]));
  const pads = Pads.changed(before, after);
  return pads.length ? { ...top, pads: Pads.take(before, after, pads).pads } : top;
}
// Writes what the editing changed, in one go. `before`: the settings it began with. If the file has
// another layout by now where this one goes, someone changed it meanwhile: it is left alone, with the
// error CHANGED.
function save(file, before, after) {
  const now = readSettings(file);
  const { pads, ...top } = changes(before, after);
  const ids = Pads.changed(before, after);
  const mine = [...Pads.LAYOUT, ...Object.keys(top)];
  if (mine.some(k => !same(before[k], now[k])) || Pads.changed(before, now).some(id => ids.includes(id))) {
    throw Object.assign(new Error('the layout was changed in config.json meanwhile'), { code: 'CHANGED' });
  }
  saveSettings(file, pads ? { ...top, pads: Pads.take(now, after, ids).pads } : top);
}

// The menu bar's Profile menu, like those of locale.js, once there is something to choose. Its values
// go through a line of text, so a name is written without spaces or signs of its own.
const toMenu = id => (id === '' ? 'first' : `own-${encodeURIComponent(id)}`);
function menu(cfg) {
  const all = list(cfg);
  return all.length < 2 ? null : { key: 'profile', title: t('menu.profile'), items: all.map(p => ({ value: toMenu(p.id), title: p.name, on: p.on })) };
}
// The profile a choice in the menu stands for, or undefined.
const fromMenu = (cfg, value) => list(cfg).find(p => toMenu(p.id) === value)?.id;

module.exports = { MAX_NAME, inForce, chosen, problem, list, choose, create, rename, remove, goodName, withLayout, changes, save, menu, fromMenu };
