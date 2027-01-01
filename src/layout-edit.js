// Edit mode: a draft of the layout, changed one step at a time. Nothing here touches the pad or a
// file: a draft becomes a layout section with layoutOf(), and whoever saves it does the rest.
//
//   draft  { controls: { <control id>: entry }, pages }: every control as config.json would have it
//          written out in full. A strip screen under a wide widget is { face: 'blank', covered: <id> }.
//
// Every step returns { draft } with a new draft, or { why } when it cannot be done, and then nothing
// changes. `why` is one of WHY; its words are the text "refused.<why>".
// What may go where, and what can be set, is buttons.js.
const C = require('./controls');
const B = require('./buttons');
const { ACTIONS } = require('./actions');
const { t } = require('./locale');
const { resolve, VERSION, MAX_PAGES } = require('./layout');

//   needsKey  only a key can show it       screen   a button is no widget, and a widget no button
//   knob      the knob takes no buttons    used     it is on the pad already, and there is only one
//   notHere   not something to set there   unknown  no such button
const WHY = ['needsKey', 'screen', 'knob', 'used', 'notHere', 'unknown'];
const whyText = why => t(`refused.${why}`);

const PRESSES = [...C.GESTURES, ...C.TURNS];
const kindOf = id => C.BY_ID[id]?.kind;
const usesSlot = e => !!B.BUTTONS[e.face]?.slot || PRESSES.some(g => (ACTIONS[e[g]]?.needs || []).includes('slot'));
const same = (a, b) => {
  const sorted = e => JSON.stringify(Object.entries(e).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
  return sorted(a) === sorted(b);
};

// ---------- from a layout ----------
function draftOf(config = {}) {
  const r = resolve({ layout: config.layout, gestures: config.gestures });
  const controls = {};
  for (const { id } of C.ALL) {
    const { assistant, ...b } = r.controls[id];
    controls[id] = assistant ? { ...b, face: 'assistant', single: 'assistant.open' } : b;
  }
  return { controls, pages: r.maxPages };
}

// ---------- to a layout ----------
// An entry with only what the control it is on can use. The draft keeps the rest, so that a picture
// survives a stop on a round button.
function usable(id, e) {
  const kind = kindOf(id);
  const { covered, ...out } = e;
  if (covered) return { face: 'blank', covered };
  const extras = B.EXTRAS[kind].filter(f => (f !== 'slot' || usesSlot(e)) && (!['image', 'icon', 'label'].includes(f) || B.decorations(e.face).includes(f)));
  for (const f of Object.keys(out)) if (!extras.includes(f) && !C.fieldsFor(id).includes(f)) delete out[f];
  if (out.image) delete out.icon; // an image fills the key
  return out;
}

// Numbers the sessions without gaps, in the order of the numbers they have.
function numbered(controls) {
  const order = [...new Set(Object.values(controls).filter(usesSlot).map(e => e.slot))].sort((a, b) => a - b);
  return Object.fromEntries(Object.entries(controls).map(([id, e]) => [id, usesSlot(e) ? { ...e, slot: order.indexOf(e.slot) + 1 } : e]));
}
const settled = d => ({ ...d, controls: numbered(Object.fromEntries(Object.entries(d.controls).map(([id, e]) => [id, usable(id, e)]))) });

const written = e => (Object.keys(e).length && !same(e, { face: 'blank' }) ? e : null);

// The layout section that gives this draft, and whether it differs from the config's. Only the
// controls that changed are written, so what you wrote by hand and the defaults of a later version
// stay in force, unless leaving them out would give something else.
function layoutOf(draft, config = {}) {
  const was = settled(draftOf(config));
  const now = settled(draft);
  const differ = C.ALL.map(c => c.id).filter(id => !same(was.controls[id], now.controls[id]));
  const pages = now.pages !== was.pages;
  if (!differ.length && !pages) return { layout: config.layout, changed: false };
  const make = ids => {
    const section = { version: VERSION, ...config.layout, ...(pages ? { pages: now.pages } : {}) };
    const controls = { ...section.controls };
    for (const id of ids) {
      if (now.controls[id].covered) delete controls[id]; // the wide widget covers whatever is there
      else controls[id] = written(now.controls[id]);
    }
    return { ...section, controls };
  };
  const gives = layout => {
    const d = draftOf({ ...config, layout });
    return d.pages === now.pages && C.ALL.every(({ id }) => same(d.controls[id], now.controls[id]));
  };
  const short = make(differ);
  return { layout: gives(short) ? short : make(C.ALL.map(c => c.id)), changed: true };
}

// ---------- steps ----------
const done = (d, controls) => ({ draft: { ...d, controls: numbered({ ...d.controls, ...controls }) } });
const no = why => ({ why });
const freeSlot = d => Math.max(0, ...Object.values(d.controls).filter(usesSlot).map(e => e.slot)) + 1;

// The strip as a row of widgets: [{ id, entry }], and back.
const owner = (d, id) => d.controls[id].covered || id;
const widgets = d => C.STRIPS.filter(s => !d.controls[s.id].covered).map(s => ({ id: s.id, entry: d.controls[s.id] }));
function row(entries) {
  const out = {};
  let i = 0;
  for (const e of entries) {
    const { id } = C.STRIPS[i];
    out[id] = e;
    for (let n = 1; n < (e.span || 1); n++) out[C.STRIPS[i + n].id] = { face: 'blank', covered: id };
    i += e.span || 1;
  }
  return out;
}
const widget = (face, span) => (span > 1 ? { face, span } : { face });

// Whether what is on `from` may be on a control of this kind: why not, or null.
function misfit(e, kind) {
  if (kind === 'knob') return 'knob';
  if (kind === 'strip') return 'screen';
  return B.goesOn(e.face, kind) ? null : 'needsKey';
}

// Drops the button on one control on another: they swap.
function move(d, from, to) {
  const [a, b] = [kindOf(from), kindOf(to)];
  if (!a || !b) return no('unknown');
  if (from === to) return { draft: d };
  if (a === 'knob' || b === 'knob') return no('knob');
  if (a === 'strip' && b === 'strip') {
    const list = widgets(d);
    const [i, j] = [from, to].map(id => list.findIndex(w => w.id === owner(d, id)));
    const entries = list.map(w => w.entry);
    [entries[i], entries[j]] = [entries[j], entries[i]];
    return done(d, row(entries));
  }
  if (a === 'strip' || b === 'strip') return no('screen');
  const why = misfit(d.controls[from], b) || misfit(d.controls[to], a);
  return why ? no(why) : done(d, { [to]: d.controls[from], [from]: d.controls[to] });
}

// Everything there is to put on the pad. `used`: it is there, and there is only one.
function palette(d) {
  const on = kinds => new Set(Object.entries(d.controls).filter(([id, e]) => kinds.includes(kindOf(id)) && !e.covered).map(([, e]) => e.face));
  const list = (kind, all, there) => Object.entries(all).map(([face, b]) => ({ kind, face, many: !!b.many, used: !b.many && there.has(face) }));
  return [...list('button', B.BUTTONS, on(['key', 'round'])), ...list('widget', B.WIDGETS, on(['strip']))];
}

// Drops something from the palette on a control, in place of what is there.
function place(d, { kind, face }, to) {
  const item = palette(d).find(p => p.kind === kind && p.face === face);
  const target = kindOf(to);
  if (!item || !target) return no('unknown');
  if (target === 'knob') return no('knob');
  if ((kind === 'widget') !== (target === 'strip')) return no('screen');
  if (kind === 'button' && !B.goesOn(face, target)) return no('needsKey');
  if (item.used) return no('used');
  if (kind === 'widget') {
    const id = owner(d, to);
    return done(d, { [id]: widget(face, d.controls[id].span) });
  }
  const was = d.controls[to];
  return done(d, { [to]: B.fresh(face, B.BUTTONS[was.face].slot ? was.slot : freeSlot(d)) });
}

// Drags what is on a control off the pad.
function remove(d, id) {
  const kind = kindOf(id);
  if (!kind) return no('unknown');
  if (kind === 'knob') return no('knob');
  if (kind !== 'strip') return done(d, { [id]: { face: 'blank' } });
  const gone = owner(d, id);
  return done(d, row(widgets(d).flatMap(w => (w.id === gone ? Array.from({ length: w.entry.span || 1 }, () => ({ face: 'blank' })) : [w.entry]))));
}

// What can be set on a control as it is now, with the values it has.
function options(d, id) {
  const kind = kindOf(id);
  if (!kind) return [];
  const at = kind === 'strip' ? owner(d, id) : id;
  const e = d.controls[at];
  // The knob has no face: one that answers is offered what such a button is.
  return B.optionsOf(kind, kind === 'knob' && B.ANSWERS.includes(e.single) ? e.single : e.face, C.spansFor(C.BY_ID[at])).map(o => ({ ...o, value: e[o.field] ?? (o.field === 'span' ? 1 : null) }));
}

// Sets one of them; null clears it, and so does a name that shows nothing.
function set(d, id, field, value) {
  const o = options(d, id).find(x => x.field === field);
  if (o?.type === 'text' && typeof value === 'string' && B.unseen(value)) value = null;
  const empty = value === null;
  const fits = o && (empty ? o.type !== 'choice' : o.values ? o.values.includes(value) : typeof value === 'string');
  if (!fits) return no('notHere');
  if (value === o.value) return { draft: d };
  if (kindOf(id) === 'strip') return setWidget(d, owner(d, id), field, value);
  const { [field]: _, ...e } = d.controls[id];
  if (!empty) e[field] = value;
  if (field === 'single') for (const g of Object.keys(B.unsafe({ ...e, face: undefined }))) delete e[g];
  if (field !== 'single' || kindOf(id) === 'knob') return done(d, { [id]: e });
  // The tap decides which button it is, and that what else it can have. Your own name and pictures went
  // with what it did: a key that says Deny must not approve.
  for (const f of ['label', 'icon', 'image']) delete e[f];
  e.face = empty ? 'blank' : ACTIONS[value].face;
  if (e.face === 'assistant' && Object.values(d.controls).some(x => x.face === 'assistant')) return no('used');
  for (const g of C.fieldsFor(id)) if (e[g] && !B.actionsFor(kindOf(id), g, e.face).includes(e[g])) delete e[g];
  if (usesSlot(e)) e.slot ??= freeSlot(d); else delete e.slot;
  return done(d, { [id]: e });
}

function setWidget(d, id, field, value) {
  const e = d.controls[id];
  if (field === 'face') return palette(d).find(p => p.kind === 'widget' && p.face === value).used ? no('used') : done(d, { [id]: widget(value, e.span) });
  // Wider, it takes the place of what it covers; narrower, it leaves empty screens.
  const from = C.BY_ID[id].index;
  const end = from + value;
  const before = widgets(d).filter(w => C.BY_ID[w.id].index < from).map(w => w.entry);
  const after = C.STRIPS.slice(end).flatMap(s => {
    const { covered } = d.controls[s.id];
    if (!covered) return [d.controls[s.id]];
    return C.BY_ID[covered].index >= end ? [] : [{ face: 'blank' }];
  });
  const entries = [...before, widget(e.face, value), ...after];
  return done(d, row(entries));
}

function setPages(d, pages) {
  return Number.isInteger(pages) && pages >= 1 && pages <= MAX_PAGES ? { draft: { ...d, pages } } : no('notHere');
}

// For every drag there can be, why it would be refused, or null: { move: { <from>: { <to>: why } },
// place: { "<kind> <face>": { <to>: why } } }. So the window can show it while the button is in the air.
function targets(d) {
  const each = step => Object.fromEntries(C.ALL.map(({ id }) => [id, step(id).why || null]));
  return {
    move: Object.fromEntries(C.ALL.map(({ id }) => [id, each(to => move(d, id, to))])),
    place: Object.fromEntries(palette(d).map(p => [`${p.kind} ${p.face}`, each(to => place(d, p, to))])),
  };
}

module.exports = { WHY, whyText, draftOf, layoutOf, settled, move, place, remove, options, set, setPages, palette, targets };
