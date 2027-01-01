// The layout: which action each control runs for each gesture, and what each key shows.
//
// Four layers, later ones winning:
//   1. default-layout.json, the shipped pad;
//   2. config.json "gestures", the older per-action setting, folded into every control showing
//      that face (and the knob), except the controls the layout section sets;
//   3. config.json "layout": { "version": 1, "controls": { "<control id>": { ... } } }. A control
//      listed there replaces that control's default as a whole; every other control stays default;
//   4. config.json "layout": { "apps": { "<app id>": { "pages": ..., "controls": { ... } } } }: the
//      same again for one app, over the layout all apps share.
//
// A profile (profiles.js) stands in for the layout section while it is in use.
//
// "effortColors" in the layout section sets the colours of the effort levels, the same in every app.
//
// A resolved binding, per control id (controls.js):
//   { face, slot, image, icon, label, span, single, double, triple, long, left, right }
// face: what the key draws (render.js), by default the face of its single action; slot: 1-based
// session position on a page, for a slot face or a slot action; image, icon, label: a key's own
// picture, symbol and name (pictures.js); span: how many screens a strip widget covers (left out:
// one), and covered: the widget lying over this screen; the rest: action names (actions.js).
//
// A problem never stops the deck. A control that cannot be mapped (an unknown action or face, a
// slot missing) is turned off and reported. A layout that is no layout at all (not an object)
// leaves the default in force and comes back as `error`, which the menu bar shows.
const C = require('./controls');
const B = require('./buttons');
const { ACTIONS, actionName } = require('./actions');
const Profiles = require('./profiles');
const DEFAULT = require('./default-layout.json');

const VERSION = 1;
// What there is to put on the pad, and what each takes, is buttons.js.
const KEY_FACES = Object.keys(B.BUTTONS);
const STRIP_FACES = Object.keys(B.WIDGETS);
// Faces that show something live. A picture sits dimmed behind them and never replaces them.
const LIVE_FACES = KEY_FACES.filter(f => B.BUTTONS[f].live);
const MAX_PAGES = 10;
// The apps that can have a layout of their own: the providers' ids (providers/index.js).
const APPS = ['claude', 'codex', 'antigravity'];
const OFF = { face: 'blank' };
// Colours go into the drawings as they are, so nothing but hex is let through.
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const ASSISTANT = 'assistant.open';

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

// Presses that could give an answer nobody meant to give are left out (buttons.js, unsafe).
function safeAnswers(controls, setBy, problems) {
  for (const [id, b] of Object.entries(controls)) {
    for (const [g, why] of Object.entries(B.unsafe(b))) {
      if (b[g] !== 'none') problems.push(`${setBy.get(id)?.where || `layout.controls.${id}`}.${g}: ${why}; ignored`);
      delete b[g];
    }
  }
}

// One control's entry from the layout section, checked. An entry that cannot be mapped turns the
// whole control off: half a control would do something other than what was written.
function control(id, entry, problems, where) {
  const c = C.BY_ID[id];
  // The knob has no face; off, it is a control with nothing bound.
  const off = () => (c.kind === 'knob' ? {} : { ...OFF });
  // null: nothing on this control (a dark key, presses do nothing).
  if (entry === null) return off();
  const bad = [];
  const fail = msg => bad.push(msg);
  const ignored = msg => problems.push(`${msg}; ignored`);
  if (!isObject(entry)) { problems.push(`${where}: not an object; turned off`); return off(); }
  const fields = C.fieldsFor(id);
  const b = {};
  const extras = B.EXTRAS[c.kind];
  for (const [field, value] of Object.entries(entry)) {
    if (extras.includes(field)) continue;
    if (!fields.includes(field)) {
      ignored(`${where}.${field}: ${c.kind === 'strip' ? 'a strip screen only takes a face and a span' : `not something a ${c.kind} takes`}`);
      continue;
    }
    // null or "": nothing on this gesture.
    if (value === null || value === '') continue;
    const name = actionName(value);
    if (!name) { fail(`${where}.${field}: unknown action ${JSON.stringify(value)}`); continue; }
    b[field] = name;
  }
  if ('slot' in entry && extras.includes('slot')) {
    if (Number.isInteger(entry.slot) && entry.slot >= 1) b.slot = entry.slot;
    else fail(`${where}.slot: ${JSON.stringify(entry.slot)} is not a slot number (1, 2, ...)`);
  }
  if ('span' in entry && extras.includes('span')) {
    if (!C.spansFor(c).includes(entry.span)) fail(`${where}.span: ${JSON.stringify(entry.span)} does not fit; ${id} can cover ${C.spansFor(c).join(' or ')}`);
    else if (entry.span > 1) b.span = entry.span;
  }
  if ('face' in entry && extras.includes('face')) {
    if ((c.kind === 'strip' ? STRIP_FACES : KEY_FACES).includes(entry.face)) b.face = entry.face;
    else fail(`${where}.face: unknown face ${JSON.stringify(entry.face)}`);
  }
  if (!b.face && c.kind !== 'knob') b.face = c.kind === 'strip' ? DEFAULT.controls[id].face : (b.single && ACTIONS[b.single].face) || 'blank';
  // A face for keys only, elsewhere: a round button jumping to a session has nothing to draw.
  if (c.kind === 'round' && !B.goesOn(b.face, c.kind)) {
    if (entry.face === 'slot') fail(`${where}.face: only keys show a slot`);
    else if (entry.face) ignored(`${where}.face: only keys show ${JSON.stringify(entry.face)}`);
    b.face = 'blank';
  }
  const usesSlot = b.face === 'slot' || fields.some(g => (ACTIONS[b[g]]?.needs || []).includes('slot'));
  // The assistant's key needs no slot number: it gets one (placeAssistant).
  const forAssistant = c.kind === 'key' && b.single === ASSISTANT;
  if (usesSlot && !forAssistant && !('slot' in entry)) fail(`${where}: a slot face or action needs "slot"`);
  if (bad.length) {
    problems.push(...bad.map(m => `${m}; ${id} turned off`));
    return off();
  }
  // A slot nothing uses is dropped, so it does not count as a session key.
  if (b.slot && !usesSlot && !forAssistant) {
    ignored(`${where}.slot: nothing on this control uses a slot`);
    delete b.slot;
  }
  if (c.kind === 'key') picture(where, entry, b, ignored);
  return b;
}

// A key's own picture ("image"), symbol ("icon") and name ("label"). Whether the file can be read
// is found out when it is drawn (pictures.js); until then only the kind of value is checked. A
// mistake here costs the picture, never the key.
function picture(where, entry, b, ignored) {
  const live = !B.decorations(b.face).includes('label');
  for (const f of ['image', 'icon']) {
    if (!(f in entry) || entry[f] === null || entry[f] === '') continue;
    if (typeof entry[f] !== 'string') ignored(`${where}.${f}: not a file path`);
    else if (f === 'icon' && b.image) ignored(`${where}.icon: the key already has an image`);
    else if (f === 'icon' && live) ignored(`${where}.icon: a ${b.face} face keeps its own drawing (an image can sit behind it)`);
    else b[f] = entry[f];
  }
  if (!('label' in entry) || entry.label === null) return;
  if (typeof entry.label !== 'string') ignored(`${where}.label: not a text`);
  else if (live) ignored(`${where}.label: a ${b.face} face shows its own text`);
  else if (entry.label && B.unseen(entry.label)) ignored(`${where}.label: it shows nothing ("" leaves the name out)`);
  else b.label = entry.label;
}

// The key for your assistant: a session key that the assistant takes over on the first page, in an app
// that has one (assistantControls below). Everywhere else it is the session key it is resolved to here,
// so an app without an assistant loses nothing. Written as "assistant.open" on a key's single press.
// There is one: the most specific section that names one decides (an app's part, then the common one,
// then the default), and in it the first in key order. The others are plain session keys.
function placeAssistant(controls, setBy, problems) {
  const ids = C.KEYS.map(k => k.id).filter(id => controls[id].single === ASSISTANT);
  if (!ids.length) return;
  const rank = id => setBy.get(id)?.rank || 0;
  const top = Math.max(...ids.map(rank));
  const first = ids.find(id => rank(id) === top);
  for (const id of ids) {
    const { icon, label, ...b } = controls[id];
    let slot = b.slot;
    // Without a number, or with one an earlier key shows, such a key takes the first free
    // one: it must not be lost to a duplicate (dropDuplicates).
    const taken = C.KEYS.some(k => k.index < C.BY_ID[id].index && controls[k.id].slot === slot && ['slot', 'assistant'].includes(controls[k.id].face));
    if (!slot || taken) for (slot = 1; Object.values(controls).some(x => x.slot === slot);) slot++;
    controls[id] = { ...b, face: 'slot', slot, single: 'slot.jump', long: b.long || 'slot.hide', ...(id === first ? { assistant: true } : {}) };
    if (id !== first && rank(id) === top) problems.push(`${setBy.get(id)?.where || `layout.controls.${id}`}: the assistant is already on ${first}; ${id} is a session key`);
  }
}

// Two keys showing the same session: the first in key order keeps it, the later one is off.
function dropDuplicates(controls, problems) {
  const owner = new Map();
  for (const { id } of C.KEYS) {
    const b = controls[id];
    if (b.face !== 'slot') continue;
    if (!owner.has(b.slot)) { owner.set(b.slot, id); continue; }
    problems.push(`layout.controls.${id}: slot ${b.slot} is already on ${owner.get(b.slot)}; ${id} turned off`);
    controls[id] = { ...OFF };
  }
}

// Numbers the sessions of a page without gaps, in the order of the slot numbers: with slots 1, 2
// and 4 in use, 4 becomes the third. So a page holds exactly as many sessions as the layout has
// keys for, and every page after it starts where the last one ended. Returns how many.
function numberSlots(controls) {
  const used = Object.values(controls).filter(b => b.slot);
  const order = [...new Set(used.map(b => b.slot))].sort((a, b) => a - b);
  for (const b of used) b.slot = order.indexOf(b.slot) + 1;
  return order.length;
}

// Lays the strip widgets out, left to right: a wide one covers the screens to its right. `own`:
// the strips the layout section sets; one of those under a wider neighbour is a mistake, while a
// default one just makes room.
function placeStrips(controls, own, problems) {
  let over = null;
  let until = 0;
  for (const s of C.STRIPS) {
    if (s.index < until) {
      if (own.has(s.id) && controls[s.id].face !== 'blank') problems.push(`layout.controls.${s.id}: under ${over}, which covers ${controls[over].span} screens; ${s.id} turned off`);
      controls[s.id] = { ...OFF, covered: over };
      continue;
    }
    over = s.id;
    until = s.index + (controls[s.id].span || 1);
  }
}

// One "controls and pages" section, checked and laid over what is there: the layout section itself,
// or one app's part of it. `where`: its path, for the log.
function applySection(section, where, into, problems, rank) {
  if ('pages' in section) {
    if (Number.isInteger(section.pages) && section.pages >= 1 && section.pages <= MAX_PAGES) into.maxPages = section.pages;
    else problems.push(`${where}.pages: ${JSON.stringify(section.pages)} is not a number from 1 to ${MAX_PAGES}; ${into.maxPages} used`);
  }
  for (const [id, entry] of Object.entries(section.controls || {})) {
    if (!Object.hasOwn(C.BY_ID, id)) { problems.push(`${where}.controls.${id}: no such control; ignored`); continue; }
    into.controls[id] = control(id, entry, problems, `${where}.controls.${id}`);
    into.own.add(id);
    into.setBy.set(id, { rank, where: `${where}.controls.${id}` });
  }
}

// The default layout with these sections laid over it in turn: [{ section, where }].
function assemble(sections, gestures) {
  const problems = [];
  const into = { controls: clone(DEFAULT.controls), own: new Set(), setBy: new Map(), maxPages: DEFAULT.pages };
  sections.forEach(({ section, where }, i) => applySection(section, where, into, problems, i + 1));
  const { controls, own, setBy, maxPages } = into;
  placeAssistant(controls, setBy, problems);
  foldGestures(controls, gestures, own, problems);
  safeAnswers(controls, setBy, problems);
  dropDuplicates(controls, problems);
  placeStrips(controls, own, problems);
  const slotsPerPage = numberSlots(controls);
  // Later pages exist only while there are sessions to show and some control turns the page.
  const turns = Object.values(controls).some(b => Object.values(b).some(v => v === 'page.toggle' || v === 'page.prev'));
  const pages = slotsPerPage && turns ? maxPages : 1;
  // The session positions the pages reach (0-based): sessions are only placed where a key shows them.
  const reach = Array.from({ length: pages * slotsPerPage }, (_, i) => i);
  const assistant = C.KEYS.map(k => k.id).find(id => controls[id].assistant) || null;
  return { controls, slotsPerPage, pages, maxPages, reach, assistant, problems };
}

// The controls while the assistant has its key: that key opens it, and keeps what else it was given
// except what acts on a session, as there is none on it.
function assistantControls(r) {
  if (!r.assistant) return r.controls;
  const own = r.controls[r.assistant];
  const b = { face: 'assistant', single: ASSISTANT };
  if (own.image) b.image = own.image;
  for (const g of ['double', 'triple', 'long']) if (own[g] && !own[g].startsWith('slot.')) b[g] = own[g];
  return { ...r.controls, [r.assistant]: b };
}

// The controls in force on a page of sessions. `on`: the app has an assistant.
const controlsOn = (r, page, on) => (on && page === 0 ? assistantControls(r) : r.controls);

// The session positions the keys can show: without the one under the assistant on the first page.
const reachWith = (r, on) => (on && r.assistant ? r.reach.filter(i => i !== r.controls[r.assistant].slot - 1) : r.reach);

// The apps' own parts: { <app id>: section }, without the ones that cannot be read.
function appSections(apps, problems) {
  const good = {};
  if (apps === undefined || apps === null) return good;
  if (!isObject(apps)) { problems.push('layout.apps: not an object; ignored'); return good; }
  for (const [app, section] of Object.entries(apps)) {
    const where = `layout.apps.${app}`;
    if (!APPS.includes(app)) problems.push(`${where}: no such app (${APPS.join(', ')}); ignored`);
    else if (section === null) continue;
    else if (!isObject(section)) problems.push(`${where}: not an object; ignored`);
    else if (section.controls !== undefined && !isObject(section.controls)) problems.push(`${where}.controls: not an object; ${app} keeps the common layout`);
    else {
      for (const k of Object.keys(section)) if (!['pages', 'controls'].includes(k)) problems.push(`${where}.${k}: unknown; ignored`);
      good[app] = section;
    }
  }
  return good;
}

// The colours of the effort levels, for render.js effortColor(): the default ones with the section's
// own over them. `named`: the levels the section colours by name; such a level shows its own colour
// even where it is the highest one offered, unless the section sets "top" as well.
function effortColors(own, problems) {
  const colors = { ...DEFAULT.effortColors };
  if (own === undefined || own === null) return { colors, named: [] };
  if (!isObject(own)) { problems.push('layout.effortColors: not an object; ignored'); return { colors, named: [] }; }
  const good = Object.entries(own).filter(([level, value]) => {
    if (typeof value === 'string' && HEX_COLOR.test(value)) return true;
    problems.push(`layout.effortColors.${level}: ${JSON.stringify(value)} is not a colour (#rgb or #rrggbb); ignored`);
    return false;
  });
  Object.assign(colors, Object.fromEntries(good));
  const levels = good.map(([level]) => level);
  return { colors, named: levels.includes('top') ? [] : levels };
}

// The common layout, and under `apps` the full layout of each app that has a part of its own.
function build(cfg = {}) {
  const { layout } = cfg;
  const head = [];
  let error = null;
  const sections = [];
  let own = {};
  let scale;
  if (layout !== undefined && layout !== null) {
    if (!isObject(layout)) error = 'layout: not an object';
    else if (layout.controls !== undefined && !isObject(layout.controls)) error = 'layout.controls: not an object';
    else {
      if ('version' in layout && layout.version !== VERSION) head.push(`layout.version: ${JSON.stringify(layout.version)}, this deck reads version ${VERSION}; read as ${VERSION}`);
      for (const k of Object.keys(layout)) if (!['version', 'name', 'pages', 'controls', 'effortColors', 'apps'].includes(k)) head.push(`layout.${k}: unknown; ignored`);
      sections.push({ section: layout, where: 'layout' });
      scale = layout.effortColors;
      own = appSections(layout.apps, head);
    }
  }
  const colors = effortColors(scale, head);
  const common = assemble(sections, cfg.gestures);
  const problems = [...head, ...common.problems];
  const apps = {};
  for (const [app, section] of Object.entries(own)) {
    const { problems: found, ...r } = assemble([...sections, { section, where: `layout.apps.${app}` }], cfg.gestures);
    apps[app] = { ...r, effortColors: colors };
    // Mistakes in the common part are named once; one the two parts make together names the app.
    for (const p of found) if (!common.problems.includes(p)) problems.push(p.startsWith(`layout.apps.${app}.`) ? p : `${app}: ${p}`);
  }
  return { ...common, effortColors: colors, apps, problems, error };
}

// The layout of the profile in use (profiles.js). What is wrong in one is told by where it is.
function buildProfile(config) {
  const r = build(Profiles.inForce(config));
  const id = Profiles.chosen(config);
  const place = s => (id === '' ? s : s.replace(/(^|: )layout(?=[.:])/, (_, before) => `${before}profiles.${id}`));
  const wrong = Profiles.problem(config);
  return { ...r, problems: [...(wrong ? [wrong] : []), ...r.problems.map(place)], error: r.error && place(r.error) };
}

// The layout one app uses: its own if it has one, else the common one.
const forApp = (r, app) => (r.apps && Object.hasOwn(r.apps, app) ? r.apps[app] : r);

// Resolved once per config object: loadConfig() hands back the same object until the file changes.
const cache = new WeakMap();
function resolve(config = {}) {
  let r = cache.get(config);
  if (!r) { r = buildProfile(config); cache.set(config, r); }
  return r;
}

module.exports = { resolve, forApp, assistantControls, controlsOn, reachWith, APPS, DEFAULT, VERSION, MAX_PAGES, HEX_COLOR, KEY_FACES, STRIP_FACES, LIVE_FACES };
