// The one description of the pad's buttons (src/buttons.js). Whatever it says may be done, the deck
// must take without a complaint, and whatever the deck has must be in it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../src/buttons');
const C = require('../src/controls');
const L = require('../src/locale');
const { ACTIONS } = require('../src/actions');
const { resolve, DEFAULT } = require('../src/layout');
const { tables, withTables } = require('../tools/readme-tables');

const KINDS = ['key', 'round', 'knob'];
const at = { key: 'key7', round: 'round2', knob: 'knob' };
// The deck's own reading of one control, on a pad with nothing else on it.
const EMPTY = Object.fromEntries(C.ALL.map(c => [c.id, null]));
const read = (id, entry) => {
  const r = resolve({ layout: { version: 1, controls: { ...EMPTY, [id]: entry } } });
  return { ...r, own: r.controls[id] };
};

test('every button the palette offers works on every control it may go on', () => {
  for (const [face, b] of Object.entries(B.BUTTONS)) {
    assert.ok(b.on.length, face);
    for (const kind of KINDS) {
      if (!B.goesOn(face, kind)) continue;
      const r = read(at[kind], B.fresh(face, 1));
      assert.deepEqual(r.problems, [], `${face} on a ${kind}`);
      for (const [g, action] of Object.entries(b.presses)) assert.equal(r.own[g], action === 'assistant.open' ? 'slot.jump' : action, `${face} ${g} on a ${kind}`);
    }
  }
});

test('a button that may not go on a control is refused there by the deck too', () => {
  for (const face of Object.keys(B.BUTTONS)) {
    if (!B.goesOn(face, 'round')) assert.notDeepEqual(read('round2', B.fresh(face, 1)).problems, [], face);
  }
});

test('every widget works at every width it is offered', () => {
  for (const face of Object.keys(B.WIDGETS)) for (const s of C.STRIPS) for (const span of C.spansFor(s)) {
    assert.deepEqual(read(s.id, { face, span }).problems, [], `${face} ${s.id} ${span}`);
  }
});

test('every action a menu offers is one the deck runs there', () => {
  for (const kind of KINDS) for (const face of kind === 'knob' ? [null] : Object.keys(B.BUTTONS).filter(f => B.goesOn(f, kind))) {
    for (const o of B.optionsOf(kind, face).filter(x => x.type === 'action')) {
      assert.ok(o.values.length, `${kind} ${face} ${o.field}`);
      for (const action of o.values) {
        const entry = { ...(face ? B.fresh(face, 1) : {}), [o.field]: action };
        // The face follows the tap, and an answer takes no double or triple (layout-edit.js, set).
        if (o.field === 'single') { delete entry.face; for (const g of Object.keys(B.unsafe(entry))) delete entry[g]; }
        const r = read(at[kind], entry);
        assert.deepEqual(r.problems, [], `${kind} ${face} ${o.field} ${action}`);
        if (action !== 'assistant.open') assert.equal(r.own[o.field], action);
      }
    }
  }
});

test('every action is offered somewhere, and brings a button there is', () => {
  const offered = new Set(['none']); // the menus say "Nothing"
  for (const kind of KINDS) for (const face of kind === 'knob' ? [null] : B.facesOn(kind)) for (const o of B.optionsOf(kind, face)) if (o.type === 'action') o.values.forEach(v => offered.add(v));
  assert.deepEqual(Object.keys(ACTIONS).filter(a => !offered.has(a)), []);
  for (const [name, a] of Object.entries(ACTIONS)) assert.ok(B.BUTTONS[a.face], name);
});

test('the menus are what the deck takes: gestures, and pictures only where they show', () => {
  const fields = (kind, face) => B.optionsOf(kind, face).map(o => o.field);
  for (const face of Object.keys(B.BUTTONS)) {
    const live = B.BUTTONS[face].live;
    assert.deepEqual(fields('key', face), [...(B.ANSWERS.includes(face) ? ['single', 'long'] : C.GESTURES), ...(live ? [] : ['label', 'icon']), 'image'], face);
    const r = read('key7', { ...B.fresh(face, 1), label: 'x', image: 'a.png' });
    assert.equal(r.problems.length, live ? 1 : 0, face);
  }
  assert.deepEqual(fields('round', 'stop'), C.GESTURES);
  assert.deepEqual(fields('knob', null), [...C.GESTURES, ...C.TURNS]);
  assert.deepEqual(fields('strip', 'effort'), ['face', 'span']);
});

test('the shipped layout puts each button down as the palette does', () => {
  for (const [id, entry] of Object.entries(DEFAULT.controls)) {
    const { kind } = C.BY_ID[id];
    if (kind === 'strip') assert.ok(B.WIDGETS[entry.face], id);
    else if (kind !== 'knob') assert.deepEqual(entry, B.fresh(entry.face, entry.slot), id);
  }
});

test('every button and widget has a name in every language', () => {
  for (const [language, texts] of Object.entries(L.TEXTS)) {
    for (const face of [...Object.keys(B.BUTTONS), ...Object.keys(B.WIDGETS)]) assert.ok(texts[`button.${face}`], `${language} button.${face}`);
  }
});

test('the README has the tables the code makes (npm run readme)', () => {
  const readme = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  for (const name of Object.keys(tables())) assert.ok(readme.includes(`<!-- table:${name} -->`), name);
  assert.equal(readme, withTables(readme));
});
