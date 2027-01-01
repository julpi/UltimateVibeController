// Edit mode, the deck's side. The window asks for steps and shows what it is told; what may be done,
// and every word, comes from here. Everything is a draft until Save: the buttons, and the profiles as
// well. The messages, over those of index.js:
//
//   window to deck   { op: 'edit', do: 'start' | 'cancel' | 'save' }
//                    { do: 'move', from, to }   { do: 'place', item: { kind, face }, to }   { do: 'remove', id }
//                    { do: 'select', id }   { do: 'set', id, field, value }   { do: 'pages', pages }
//                    { do: 'profile', id }   { do: 'create' }   { do: 'rename', name }   { do: 'delete' }
//                    { do: 'copyFrom', id }   another pad's configuration onto this one   { do: 'undoCopy' }
//                    { do: 'saveFile', path }   { do: 'loadFile', path }   the same with a file the user chose (pad-files.js)
//   deck to window   { op: 'edit', on: true, ...everything the window shows: see tell() }
//                    { op: 'edit', on: false }   it is over. `said` in either: a sentence for the user, `fine` when it is good news.
//                    { op: 'edit', faces: { <control id> | "<kind> <face>": '<svg …>' } }   those that changed
const fs = require('node:fs');
const path = require('node:path');
const C = require('../controls');
const B = require('../buttons');
const E = require('../layout-edit');
const P = require('../profiles');
const Pads = require('../pad-configs');
const Files = require('../pad-files');
const { MAX_PAGES } = require('../layout');
const { labelOf, aboutOf } = require('../actions');
const { readSettings } = require('../config-edit');
const { t } = require('../locale');

const APP_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

// file: config.json. send(message). faces(draft): every face of edit mode for this draft, by control id
// and by "<kind> <face>" for the palette. saved(): the file has changed. pad(): the id of the pad the
// editing is for, asked when it starts; none for the top of the file. pads(): all there are, { id, name }.
function createEditor({ file, send, faces, saved, pad = () => undefined, pads = () => [], log = () => {} }) {
  const dir = path.dirname(file);
  let s = null; // { base, work, pad, draft, selected, added }: the settings it began with, those to save, and the draft of the profile in use in `work`; `added`: pictures of loaded files
  let shown = {}; // the faces the window has
  let files = Promise.resolve(); // the last step with a file, done or not

  const seen = () => Pads.seenBy(s.work, s.pad);
  const load = () => { s.draft = E.draftOf(P.inForce(seen())); s.selected = null; };
  // The settings with the draft in them.
  function worked() {
    const { layout, changed } = E.layoutOf(s.draft, P.inForce(seen()));
    return changed ? Pads.withSeen(s.work, s.pad, P.withLayout(seen(), layout)) : s.work;
  }

  // ---------- what the window shows ----------
  const nameOf = id => (id === 'knob' ? t('edit.knob') : B.nameOf(s.draft.controls[id].face));
  const valueLabel = (field, v) => (v === null ? t('edit.nothing') : field === 'face' ? B.nameOf(v) : field === 'span' ? String(v) : labelOf(v));
  function selection() {
    const id = s.selected;
    if (!id) return null;
    const { single } = s.draft.controls[id];
    return {
      id, name: nameOf(id), about: single ? aboutOf(single) : '', fixed: id === 'knob',
      options: E.options(s.draft, id).map(({ field, type, value, values }) => ({
        field, type, value, label: t(`field.${field}`),
        ...(values ? { values: [...(type === 'action' ? [null] : []), ...values].map(v => ({ value: v, label: valueLabel(field, v) })) } : {}),
      })),
    };
  }
  // Apps with a part of their own show other buttons than the ones here.
  function note() {
    const { layout } = P.inForce(seen());
    const own = Object.keys(APP_NAMES).filter(a => Object.keys(layout?.apps?.[a]?.controls || {}).length);
    return own.length ? t('edit.apps', { apps: own.map(a => APP_NAMES[a]).join(', ') }) : '';
  }
  // The pad this is for, and those to copy from.
  const padShown = () => ({
    name: pads().find(p => p.id === s.pad)?.name || '',
    others: pads().filter(p => p.id !== s.pad).map(({ id, name }) => ({ id, name })),
    undo: Pads.canUndo(s.work, s.pad),
  });
  // said: a mistake, or { fine } for good news. `busy`: a file is being loaded, and only Cancel works.
  function tell(said) {
    refresh();
    if (s.loading) said = t('file.loading', { file: s.loading });
    send({
      op: 'edit', on: true, ...(s.loading ? { busy: true } : {}), ...(said?.fine ? { said: said.fine, fine: true } : said ? { said } : {}),
      dirty: Object.keys(P.changes(s.base, worked())).length > 0,
      pad: padShown(), profiles: P.list(seen()), note: note(),
      controls: Object.fromEntries(C.ALL.map(({ id }) => [id, { name: nameOf(id), covered: s.draft.controls[id].covered || null }])),
      palette: E.palette(s.draft).map(p => ({ ...p, name: B.nameOf(p.face) })),
      targets: E.targets(s.draft), refused: Object.fromEntries(E.WHY.map(w => [w, E.whyText(w)])),
      selected: selection(), pages: s.draft.pages, maxPages: MAX_PAGES,
    });
  }
  // The faces that changed; the ones on the pad are alive while you edit.
  function refresh() {
    if (!s) return;
    const all = faces(s.draft);
    const fresh = Object.fromEntries(Object.entries(all).filter(([k, svg]) => shown[k] !== svg));
    shown = all;
    if (Object.keys(fresh).length) send({ op: 'edit', faces: fresh });
  }
  // Edit mode is over: pictures that came with a file and are not in `kept`, the settings now, go again.
  function forget(kept = {}) {
    const text = JSON.stringify(kept);
    for (const name of s?.added || []) if (!text.includes(name)) fs.rmSync(path.join(dir, name), { force: true });
    s = null;
    shown = {};
  }
  function stop(said, kept) {
    forget(kept);
    send({ op: 'edit', on: false, ...(said ? { said } : {}) });
  }

  // ---------- steps ----------
  function step(r, then = () => {}) {
    if (r.why) return E.whyText(r.why);
    s.draft = r.draft;
    then();
    return undefined;
  }
  // A step on all the settings: the draft goes into its profile first.
  function whole(change) {
    try { s.work = change(worked()); } catch (e) {
      if (['NAME', 'TAKEN'].includes(e.code)) return t('edit.name');
      log(`edit: ${e.message}`);
      return undefined;
    }
    load();
    return undefined;
  }
  const profile = change => whole(work => {
    const cfg = Pads.seenBy(work, s.pad);
    return Pads.withSeen(work, s.pad, { ...cfg, ...change(cfg) });
  });
  function freeName(cfg) {
    const names = P.list(cfg).map(p => p.name.toLowerCase());
    const from = P.list(cfg).find(p => p.on).name.replace(/ \d+$/, '').slice(0, 34);
    let n = 2;
    while (names.includes(`${from} ${n}`.toLowerCase())) n++;
    return `${from} ${n}`;
  }
  const known = id => Object.hasOwn(C.BY_ID, String(id));
  const DO = {
    move: m => step(E.move(s.draft, m.from, m.to), () => {
      if (s.selected === m.from) s.selected = m.to; else if (s.selected === m.to) s.selected = m.from;
    }),
    place: m => step(E.place(s.draft, m.item || {}, m.to), () => { s.selected = null; }),
    remove: m => step(E.remove(s.draft, m.id), () => { s.selected = null; }),
    set: m => step(E.set(s.draft, m.id, m.field, m.value)),
    pages: m => step(E.setPages(s.draft, m.pages)),
    // A screen under a wide widget stands for that widget.
    select(m) { s.selected = known(m.id) ? s.draft.controls[m.id].covered || m.id : null; },
    profile: m => profile(cfg => P.choose(cfg, m.id)),
    create: () => profile(cfg => P.create(cfg, P.chosen(cfg), freeName(cfg))),
    rename: m => profile(cfg => P.rename(cfg, P.chosen(cfg), m.name)),
    delete: () => profile(cfg => P.remove(cfg, P.chosen(cfg))),
    copyFrom: m => (pads().some(p => p.id === m.id) ? whole(cfg => Pads.copy(cfg, m.id, s.pad)) : undefined),
    undoCopy: () => whole(cfg => Pads.undo(cfg, s.pad)),
  };
  // The same with a file, which goes on by itself meanwhile: (path) => [what of pad-files.js, with what,
  // what then, in case it fails].
  const FILE = {
    saveFile: (file, name) => ['save', [file, worked(), s.pad, dir], missing => {
      log('edit: configuration saved to a file');
      return missing.length ? t('file.without', { file: name, names: missing.join(', ') }) : { fine: t('file.saved', { file: name }) };
    }, why => t('edit.notSaved', { why })],
    loadFile: (file, name) => ['load', [file, dir], ({ config, added, plain }) => {
      s.added.push(...added);
      whole(cfg => Pads.give(cfg, s.pad, config));
      return { fine: t(plain ? 'file.plain' : 'file.loaded', { file: name }) };
    }, why => t('file.notLoaded', { file: name, why })],
  };
  // One at a time. What is asked while one is written waits in `later`, so the order stays yours. While one
  // is loaded it is dropped: a Save from before would keep buttons that nobody has seen yet.
  async function withFile(m) {
    const mine = s;
    const name = path.basename(String(m.path));
    const [what, args, then, otherwise] = FILE[m.do](String(m.path), name);
    if (m.do === 'loadFile') { mine.loading = name; tell(); } else mine.later = [];
    files = files.then(() => Files.later(what, ...args)).then(value => ({ value }), error => ({ error }));
    const { value, error } = await files;
    if (error) log(`edit: ${m.do}: ${error.message}`);
    if (s !== mine) { // over by now: nobody will use its pictures
      for (const name of value?.added || []) fs.rmSync(path.join(dir, name), { force: true });
      return;
    }
    const { later = [] } = mine;
    mine.later = undefined;
    mine.loading = undefined;
    tell(error ? otherwise(error.message) : then(value));
    later.forEach(receive);
  }

  function start() {
    try {
      const base = readSettings(file);
      if (!base || typeof base !== 'object' || Array.isArray(base)) throw new Error('not an object');
      s = { base, work: base, pad: pad(), added: [] };
    } catch (e) { stop(t('error.unreadable', { why: e.message })); return; }
    shown = {};
    load();
    log('edit mode');
    tell();
  }
  function save() {
    const work = worked();
    const what = Object.keys(P.changes(s.base, work));
    try { if (what.length) P.save(file, s.base, work); } catch (e) {
      log(`edit: not saved: ${e.message}`);
      tell(e.code === 'CHANGED' ? t('edit.changed') : t('edit.notSaved', { why: e.message }));
      return;
    }
    log(what.length ? `edit: saved ${what.join(', ')}` : 'edit: nothing to save');
    stop('', work);
    if (what.length) saved();
  }

  function receive(m) {
    if (m.do === 'start') { start(); return; }
    if (!s) return;
    if (m.do === 'cancel') { log('edit: cancelled'); stop(); return; }
    if (s.loading) { tell(); return; }
    if (s.later) { s.later.push(m); return; }
    if (m.do === 'save') { save(); return; }
    if (Object.hasOwn(FILE, String(m.do))) withFile(m).catch(e => log(`edit: ${e.message}`));
    else if (Object.hasOwn(DO, String(m.do))) tell(DO[m.do](m));
    else tell();
  }

  return {
    on: () => !!s,
    refresh,
    // The window's words changed.
    retell: () => { if (s) tell(); },
    // The window is gone: so is the draft.
    closed: () => forget(),
    receive,
  };
}

module.exports = { createEditor };
