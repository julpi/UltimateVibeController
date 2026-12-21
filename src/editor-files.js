// Files for layout editors (a companion app, or a person with a text editor), written into the
// deck folder at start: everything an editor needs to offer every action and check a layout,
// without reading code. Generated from the code, so they cannot drift from it.
//
//   actions.json        the action catalogue, the controls and their gestures, the faces
//   layout.schema.json  JSON Schema (2020-12) of config.json's "layout" section
//
// An editor rewrites only the "layout" key of config.json, keeping every other key as it is;
// the deck picks the change up by itself.
const fs = require('node:fs');
const path = require('node:path');
const C = require('./controls');
const { catalogue } = require('./actions');
const { VERSION, KEY_FACES, STRIP_FACES, DEFAULT } = require('./layout');

function controlList() {
  return C.ALL.map(c => {
    const out = { id: c.id, kind: c.kind, gestures: C.fieldsFor(c.id) };
    if (c.kind === 'key') Object.assign(out, { row: c.row + 1, col: c.col + 1 });
    if (c.kind === 'strip') out.below = c.below;
    out.faces = c.kind === 'strip' ? STRIP_FACES : c.kind === 'knob' ? [] : KEY_FACES;
    return out;
  });
}

function actionsJson() {
  return {
    version: VERSION,
    holdMs: C.HOLD_MS,
    actions: catalogue(),
    controls: controlList(),
    faces: { key: KEY_FACES, strip: STRIP_FACES },
    defaultLayout: DEFAULT,
  };
}

function schema() {
  const names = catalogue().map(a => a.name);
  const action = { anyOf: [{ enum: names }, { type: 'null' }, { const: '' }] };
  const entry = c => {
    const properties = {};
    if (c.kind !== 'knob') properties.face = { enum: c.kind === 'strip' ? STRIP_FACES : KEY_FACES };
    if (c.kind !== 'strip') properties.slot = { type: 'integer', minimum: 1 };
    for (const g of C.fieldsFor(c.id)) properties[g] = action;
    return { anyOf: [{ type: 'object', properties, additionalProperties: false }, { type: 'null' }] };
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://github.com/julpi/UltimateVibeController/layout.schema.json',
    title: 'Vibe Controller layout (the "layout" section of config.json)',
    type: 'object',
    properties: {
      version: { const: VERSION },
      controls: {
        type: 'object',
        properties: Object.fromEntries(C.ALL.map(c => [c.id, entry(c)])),
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  };
}

// Writes both files into `dir`, only when their content changed.
function writeEditorFiles(dir, log = () => {}) {
  for (const [name, data] of [['actions.json', actionsJson()], ['layout.schema.json', schema()]]) {
    const file = path.join(dir, name);
    const text = `${JSON.stringify(data, null, 2)}\n`;
    try {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
      fs.writeFileSync(file, text);
      log(`wrote ${name}`);
    } catch (e) { log(`${name}: ${e.message}`); }
  }
}

module.exports = { actionsJson, schema, writeEditorFiles };
