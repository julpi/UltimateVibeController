// A pad's configuration in a file of its own, to keep or to take to another pad or computer: its buttons
// and profiles, the settings copied with them (pad-configs.js) and the pictures on its keys.
//
//   { "format": "vibe-controller-pad", "version": 1, "layout": { ... }, "profiles": { ... }, "profile": "Reviews",
//     "pictures": { "pictures/0123456789abcdef.png": "<base64>" } }
//
// A file comes from anywhere, so reading it checks all of it, with the same checks the deck makes of
// config.json, and takes it whole or not at all. Pictures are named by what is in them: one can neither
// take the place of another nor point at a file of this computer.
//
// Reading and writing one can take longer than a press may wait, so the deck does both with later().
const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const Pads = require('./pad-configs');
const P = require('./profiles');
const C = require('./controls');
const { ACTIONS, actionName } = require('./actions');
const { resolve } = require('./layout');
const { readPicture, mimeOf, MAX_BYTES } = require('./pictures');
const L = require('./locale');

const { t } = L;

const FORMAT = 'vibe-controller-pad';
const VERSION = 1;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_CONFIG = 256 * 1024; // without the pictures: some hundred profiles
const MAX_MS = 30000;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };
const PRESSES = [...C.GESTURES, ...C.TURNS];
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const between = (low, high) => v => typeof v === 'number' && v >= low && v <= high;
// What each setting in Pads.SETTINGS may be: a time in ms, unless it is here.
// A second tap awaited for long would hold up what the first one does.
const GOOD = { dimUnavailable: between(0, 1), tapWindowMs: between(0, 1000), easterEgg: v => ['random', 'fireworks', 'shatter'].includes(v) };
const aTime = between(0, 60000);

const fail = message => { throw Object.assign(new Error(message), { code: 'FILE' }); };
const nameOf = (data, mime) => `pictures/${createHash('sha256').update(data).digest('hex').slice(0, 16)}.${EXT[mime]}`;

// A configuration with change(path) for each picture on its keys; undefined takes the picture off.
const withPictures = (config, change) => withControls(config, b => {
  const out = { ...b };
  for (const f of ['image', 'icon']) if (typeof b[f] === 'string' && b[f]) { const to = change(b[f]); if (to === undefined) delete out[f]; else out[f] = to; }
  return out;
});
// The same with change(entry) for each control, in every profile and every app's part.
function withControls(config, change) {
  const controls = all => Object.fromEntries(Object.entries(all).map(([id, b]) => [id, isObject(b) ? change(b) : b]));
  const section = s => (!isObject(s) ? s : {
    ...s,
    ...(isObject(s.controls) ? { controls: controls(s.controls) } : {}),
    ...(isObject(s.apps) ? { apps: Object.fromEntries(Object.entries(s.apps).map(([a, own]) => [a, section(own)])) } : {}),
  });
  return {
    ...config,
    ...(config.layout ? { layout: section(config.layout) } : {}),
    ...(isObject(config.profiles) ? { profiles: Object.fromEntries(Object.entries(config.profiles).map(([n, s]) => [n, section(s)])) } : {}),
  };
}

// A file can come from someone else, so in it only a tap approves, never another press behind a Stop, and
// what approves must look it: without a face, a name or a picture of its own. `plain`: whether any changed.
function unmasked(config) {
  let plain = false;
  const out = withControls(config, b => {
    const hidden = PRESSES.filter(g => g !== 'single' && actionName(b[g]) === 'approve');
    plain ||= hidden.length > 0;
    const shown = Object.fromEntries(Object.entries(b).filter(([k]) => !hidden.includes(k)));
    if (actionName(b.single) !== 'approve') return shown;
    const { face, label, icon, image, ...rest } = shown;
    plain ||= [label, icon, image].some(v => v !== undefined && v !== null) || (!!face && face !== ACTIONS.approve.face);
    return rest;
  });
  return { config: out, plain };
}

// Fails on the first mistake in a configuration, saying where it is.
function check(config) {
  if (JSON.stringify(config).length > MAX_CONFIG) fail(t('file.big'));
  for (const [k, v] of Object.entries(config)) {
    if (Pads.LAYOUT.includes(k)) continue;
    if (!Pads.SETTINGS.includes(k)) fail(t('file.unknown', { name: k }));
    if (!(GOOD[k] || aTime)(v)) fail(t('file.value', { name: k, value: JSON.stringify(v) }));
  }
  const { layout, profiles, profile } = config;
  if (profiles !== undefined && !isObject(profiles)) fail(t('error.notObject', { where: 'profiles' }));
  for (const name of Object.keys(profiles || {})) {
    try { if (P.goodName(config, name, name) !== name) throw new Error(); } catch { fail(t('file.value', { name: 'profiles', value: JSON.stringify(name) })); }
  }
  for (const id of ['', ...Object.keys(profiles || {})]) {
    const { error, problems } = resolve({ ...(layout === undefined ? {} : { layout }), profiles, profile: id });
    if (error || problems.length) fail(error || problems[0]);
  }
  const wrong = P.problem(config);
  if (wrong) fail(wrong);
}

// The text of the file for a pad's configuration, and the names of pictures that could not go into it.
// dir: where the paths of pictures start from.
function write(cfg, id, dir) {
  const pictures = {};
  const missing = new Set();
  const names = new Map(); // file -> its name in here
  const config = withPictures(Pads.configuration(cfg, id), file => {
    if (names.has(file)) return names.get(file);
    try {
      const { data, mime } = readPicture(path.resolve(dir, file));
      const name = nameOf(data, mime);
      pictures[name] = data.toString('base64');
      names.set(file, name);
      return name;
    } catch { missing.add(path.basename(file)); return undefined; }
  });
  check(config);
  const text = JSON.stringify({ format: FORMAT, version: VERSION, ...config, ...(Object.keys(pictures).length ? { pictures } : {}) }, null, 2);
  return { text: `${text}\n`, missing: [...missing] };
}

// The configuration in such a file, once all of it is right. Its pictures go into dir; `added`: those
// that were not there; `plain`: see unmasked(). Throws with the code FILE and a sentence for the user.
function read(text, dir) {
  let all;
  try { all = JSON.parse(text); } catch { fail(t('file.other')); }
  if (!isObject(all) || all.format !== FORMAT || !Number.isInteger(all.version)) fail(t('file.other'));
  if (all.version > VERSION) fail(t('file.newer'));
  const { format, version, pictures = {}, ...theirs } = all;
  if (!isObject(pictures)) fail(t('error.notObject', { where: 'pictures' }));
  check(theirs);
  const { config, plain } = unmasked(theirs);
  const used = new Map();
  withPictures(config, name => {
    if (used.has(name)) return name;
    const data = Object.hasOwn(pictures, name) && typeof pictures[name] === 'string' ? Buffer.from(pictures[name], 'base64') : null;
    const mime = data && data.length <= MAX_BYTES && mimeOf(data);
    if (!mime || nameOf(data, mime) !== name) fail(t('file.picture', { name }));
    used.set(name, data);
    return name;
  });
  const added = [...used].filter(([name]) => !fs.existsSync(path.join(dir, name)));
  if (added.length) fs.mkdirSync(path.join(dir, 'pictures'), { recursive: true });
  for (const [name, data] of added) fs.writeFileSync(path.join(dir, name), data);
  return { config, plain, added: added.map(([name]) => name) };
}

// The same with the file itself.
function load(file, dir) {
  if (fs.statSync(file).size > MAX_FILE) fail(t('file.other'));
  return read(fs.readFileSync(file, 'utf8'), dir);
}
// Whether writing to `file` would write the deck's own config.json in `dir`, by whatever name: saving a
// configuration there would put it on the pad, and lose the other settings.
function isOwn(file, dir) {
  const at = f => fs.statSync(f, { throwIfNoEntry: false });
  const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
  const there = at(file);
  if (same(there, at(path.join(dir, 'config.json')))) return true;
  if (path.basename(file).toLowerCase() === 'config.json' && same(at(path.dirname(file)), at(dir))) return true;
  // A link to a file that is not there yet: writing would make it.
  return !there && !!fs.lstatSync(file, { throwIfNoEntry: false });
}
function save(file, cfg, id, dir) {
  if (isOwn(file, dir)) fail(t('file.own'));
  const { text, missing } = write(cfg, id, dir);
  fs.writeFileSync(file, text);
  return missing;
}

// load() or save() in a thread of its own, while the deck goes on answering the pad.
function later(what, ...args) {
  return new Promise((done, failed) => {
    const worker = new Worker(__filename, { workerData: { what, args, texts: { language: L.language(), region: L.region() } }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const timer = setTimeout(() => { failed(new Error(`it took over ${MAX_MS / 1000} s`)); worker.terminate(); }, MAX_MS);
    worker.on('message', m => (m.error ? failed(Object.assign(new Error(m.error), { code: m.code })) : done(m.value)));
    worker.on('error', failed);
    worker.on('exit', () => { clearTimeout(timer); failed(new Error('it was not finished')); });
  });
}
if (!isMainThread && workerData?.what) {
  L.apply(workerData.texts);
  try {
    parentPort.postMessage({ value: { load, save }[workerData.what](...workerData.args) });
  } catch (e) { parentPort.postMessage({ error: e.message, code: e.code }); }
}

module.exports = { write, read, later };
