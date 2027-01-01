// What the "?" of the virtual pad shows: every button, and what each of its presses does. All of it is
// read from the layout in force, the buttons (buttons.js) and the actions (actions.js), so a new one is
// here by itself. The window adds the key of the keyboard that each button has (page/help.js).
const C = require('../controls');
const B = require('../buttons');
const { ACTIONS, labelOf, aboutOf } = require('../actions');
const { t } = require('../locale');

// A description as its first sentence and the rest.
function inTwo(text) {
  const [about] = /^.*?[.](?=\s|$)/.exec(text) || [text];
  return { about, more: text.slice(about.length).trim() };
}

// Inside a Claude project or the assistant's page the keys do things of their own, which no layout can
// ask for (project-page.js, assistant-page.js): "focus.back", "assistant.back" and so on.
const last = name => name.slice(name.indexOf('.') + 1);
const INSIDE = ['back', 'next', 'prev', 'chat', 'waiting', 'thread', 'jump', 'hide'];
const isInside = name => /^(focus|assistant)\./.test(name) && !Object.hasOwn(ACTIONS, name) && INSIDE.includes(last(name));
const what = name => (isInside(name) ? { what: t(`inside.${last(name)}`), ...inTwo(t(`within.${last(name)}`)) } : { what: labelOf(name), ...inTwo(aboutOf(name)) });
const faceName = face => (isInside(face) ? t(`inside.${last(face)}`) : B.nameOf(Object.hasOwn(B.BUTTONS, face) ? face : 'blank'));

// bind(id): what a control does now. Buttons that are alike share a row.
function helpOf(bind) {
  const rows = [];
  for (const { id, kind } of C.PRESSABLE) {
    const b = bind(id) || {};
    const does = C.fieldsFor(id).filter(g => b[g] && b[g] !== 'none')
      .map(g => ({ gesture: g, how: t(`field.${g}`), ...what(b[g]) }));
    const name = kind === 'knob' ? t('edit.knob') : b.label || faceName(b.assistant ? 'assistant' : b.face || 'blank');
    const alike = rows.find(r => r.name === name && r.kind === kind && JSON.stringify(r.does) === JSON.stringify(does));
    if (alike) alike.controls.push(id); else rows.push({ controls: [id], kind, name, does });
  }
  return { rows };
}

module.exports = { helpOf };
