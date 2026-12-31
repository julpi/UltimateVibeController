// What an editor (a companion app, or a person in a JSON-aware editor) needs to write the
// "layout" section of config.json without reading this code. Written next to config.json at
// every start, and only rewritten when the content changes:
//
//   actions.json        every action by name: label, description, the face it brings, what it
//                       needs from the control; every control, with the fields it takes; and
//                       the default layout
//   layout.schema.json  JSON Schema (2020-12) of the "layout" section
//
// Both are built from the registry (actions.js, controls.js, layout.js), so they cannot drift
// from what the deck reads. An editor rewrites only the "layout" key of config.json.
const fs = require('fs');
const path = require('path');
const C = require('./controls');
const B = require('./buttons');
const { ACTIONS, catalogue } = require('./actions');
const { VERSION, MAX_PAGES, HEX_COLOR, DEFAULT, APPS, LIVE_FACES } = require('./layout');

const ACTIONS_FILE = 'actions.json';
const SCHEMA_FILE = 'layout.schema.json';

// The faces a control can show. The knob has no screen.
const facesFor = c => B.facesOn(c.kind);
const takes = (c, field) => B.EXTRAS[c.kind].includes(field);

// Every button and widget, with what can be set on it on each kind of control (buttons.js).
function buttonsList() {
  return Object.entries(B.BUTTONS).map(([face, b]) => ({
    face, on: b.on, many: !!b.many, live: !!b.live, presses: b.presses,
    options: Object.fromEntries(b.on.map(kind => [kind, B.optionsOf(kind, face)])),
  }));
}
const widgetsList = () => Object.entries(B.WIDGETS).map(([face, w]) => ({ face, many: !!w.many }));

function controlsList() {
  return C.ALL.map(c => {
    const entry = { id: c.id, kind: c.kind, fields: C.fieldsFor(c.id), faces: facesFor(c) };
    if (c.kind === 'key') Object.assign(entry, { row: c.row + 1, col: c.col + 1 });
    if (c.below) Object.assign(entry, { below: c.below, spans: C.spansFor(c) });
    // Whether the control takes a "slot": every pressable control does, for the slot actions.
    entry.slot = takes(c, 'slot');
    // Whether it takes a picture, a symbol and a name of its own.
    entry.pictures = takes(c, 'image');
    return entry;
  });
}

function actionsDoc() {
  return {
    version: VERSION,
    holdMs: C.HOLD_MS,
    gestures: C.GESTURES,
    turns: C.TURNS,
    maxPages: MAX_PAGES,
    // Faces a picture sits behind; on every other face it fills the key.
    liveFaces: LIVE_FACES,
    // The apps that can have a layout of their own ("apps" in the layout section).
    apps: APPS,
    actions: catalogue(),
    buttons: buttonsList(),
    widgets: widgetsList(),
    controls: controlsList(),
    defaultLayout: DEFAULT,
  };
}

function controlSchema(c) {
  const names = Object.keys(ACTIONS);
  const binding = { anyOf: [{ enum: names }, { type: 'null' }, { const: '' }] };
  const properties = {};
  const faces = facesFor(c);
  if (faces.length) properties.face = { enum: faces, description: c.kind === 'strip' ? 'What the screen shows.' : "What the control shows; left out, the face of its single action." };
  if (c.kind !== 'strip') properties.slot = { type: 'integer', minimum: 1, description: c.kind === 'key' ? 'The session slot a slot face shows and slot actions act on.' : 'The session slot the slot actions act on.' };
  if (c.kind === 'strip') properties.span = { enum: C.spansFor(c), description: 'How many screens the widget covers, itself included, to the right.' };
  if (c.kind === 'key') {
    const text = description => ({ type: ['string', 'null'], description });
    properties.image = text('Picture (PNG, JPEG or SVG, up to 2 MB), relative to the deck folder. Fills the key, or sits dimmed behind a live face.');
    properties.icon = text("Symbol in place of the face's own, on the standard cap. Not on live faces.");
    properties.label = text('Name shown on the key; "" shows none. Not on live faces.');
  }
  for (const g of C.fieldsFor(c.id)) properties[g] = { ...binding, description: `Action for ${C.TURNS.includes(g) ? `a turn ${g}` : `a ${g} press`}.` };
  const where = c.kind === 'key' ? ` (row ${c.row + 1}, column ${c.col + 1})` : c.below ? ` (above ${c.below})` : '';
  return {
    description: `${c.id}${where}. Replaces this control's default as a whole; null leaves it dark and doing nothing.`,
    anyOf: [{ type: 'object', properties, additionalProperties: false }, { type: 'null' }],
  };
}

// Any level name is taken, as an app can add one; the ones the default scale colours are listed.
function effortColorsSchema() {
  // JSON Schema patterns have no flags, so both cases are spelled out.
  const color = { type: 'string', pattern: HEX_COLOR.source.replaceAll('a-f', 'a-fA-F') };
  const properties = Object.fromEntries(Object.entries(DEFAULT.effortColors).map(([level, c]) => [level, { ...color, default: c }]));
  return {
    description: 'Colour of each effort level, the same in every app. "top" is the highest level a model offers, unless that level has a colour here and "top" has none.',
    anyOf: [{ type: 'object', properties, additionalProperties: color }, { type: 'null' }],
  };
}

// The two parts of a layout that an app can also have of its own.
const sectionSchema = () => ({
  pages: { type: 'integer', minimum: 1, maximum: MAX_PAGES, description: 'How many pages of sessions, each as large as the number of session keys.' },
  controls: {
    type: 'object',
    properties: Object.fromEntries(C.ALL.map(c => [c.id, controlSchema(c)])),
    additionalProperties: false,
  },
});

function schema() {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://github.com/julpi/UltimateVibeController/layout.schema.json',
    title: 'ClaudeDeck layout',
    description: 'The "layout" section of config.json. List only the controls that differ from the default layout.',
    type: 'object',
    properties: {
      version: { const: VERSION },
      name: { type: 'string', description: 'The name of the first profile, in the menus.' },
      ...sectionSchema(),
      effortColors: effortColorsSchema(),
      apps: {
        type: 'object',
        description: 'Per app, the controls that differ from the layout above while the deck is on that app.',
        properties: Object.fromEntries(APPS.map(app => [app, {
          anyOf: [{ type: 'object', properties: sectionSchema(), additionalProperties: false }, { type: 'null' }],
        }])),
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  };
}

const text = o => `${JSON.stringify(o, null, 2)}\n`;

// Writes both files into dir when their content differs from what is there. Never throws: an
// editor file the deck cannot write is logged, and the deck runs on.
function writeEditorFiles(dir, log = () => {}) {
  for (const [name, doc] of [[ACTIONS_FILE, actionsDoc()], [SCHEMA_FILE, schema()]]) {
    const file = path.join(dir, name);
    const body = text(doc);
    try {
      let old = null;
      try { old = fs.readFileSync(file, 'utf8'); } catch {}
      if (old === body) continue;
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, body);
      fs.renameSync(tmp, file);
      log(`wrote ${name}`);
    } catch (e) {
      log(`${name} not written: ${e.message}`);
    }
  }
}

module.exports = { ACTIONS_FILE, SCHEMA_FILE, actionsDoc, schema, writeEditorFiles, facesFor };
