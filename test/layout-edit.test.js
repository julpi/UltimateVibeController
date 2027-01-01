// Editing a layout: a draft that changes button by button, and only in the ways the deck can run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/layout-edit');
const B = require('../src/buttons');
const C = require('../src/controls');
const { resolve, DEFAULT } = require('../src/layout');

const cfg = controls => ({ layout: { version: 1, controls } });
const start = (config = {}) => E.draftOf(config);
const ok = r => { assert.equal(r.why, undefined, r.why); return r.draft; };
const faces = (d, ...ids) => ids.map(id => d.controls[id].face);
// What the deck does once the draft is saved.
const saved = (d, config = {}) => {
  const { layout } = E.layoutOf(d, config);
  const r = resolve({ ...config, layout });
  assert.deepEqual(r.problems, []);
  return { layout, r };
};

test('an untouched draft is the layout in force, and saves as it was', () => {
  for (const c of [{}, cfg({ key7: { single: 'approve', double: 'ship' }, key9: null, strip1: { face: 'sessions', span: 3 } }), { gestures: { plan: { double: 'ship' } } }]) {
    const { layout, changed } = E.layoutOf(start(c), c);
    assert.equal(changed, false);
    assert.deepEqual(layout, c.layout);
  }
});

test('dropping a button on another swaps them, with all that is set on them', () => {
  const c = cfg({ key10: { face: 'ship', single: 'ship', double: 'plan', label: 'Push', image: 'a.png' } });
  const d = ok(E.move(start(c), 'key10', 'key8'));
  assert.deepEqual(faces(d, 'key8', 'key10'), ['ship', 'approve']);
  const { r } = saved(d, c);
  assert.deepEqual(r.controls.key8, { face: 'ship', single: 'ship', double: 'plan', label: 'Push', image: 'a.png' });
  assert.equal(r.controls.key10.single, 'approve');
});

test('only what changed is written', () => {
  const c = { layout: { version: 1, pages: 4, effortColors: { low: '#123456' }, apps: { codex: { pages: 1 } }, controls: { key13: { single: 'model.default' } } } };
  const { layout } = saved(ok(E.move(start(c), 'key10', 'key8')), c);
  assert.deepEqual(layout, { ...c.layout, controls: { ...c.layout.controls, key8: { face: 'ship', single: 'ship' }, key10: { face: 'approve', single: 'approve' } } });
});

test('session keys take their session along, the assistant too', () => {
  const d = ok(E.move(ok(E.move(start(), 'key2', 'key7')), 'key1', 'key15'));
  const { r } = saved(d);
  assert.equal(r.controls.key7.slot, 2);
  assert.equal(r.assistant, 'key15');
  assert.equal(r.controls.key15.slot, 1);
  assert.equal(r.slotsPerPage, 6);
});

test('a key and a round button swap when both may be where the other was', () => {
  const { r } = saved(ok(E.move(start(), 'round1', 'key10')));
  assert.deepEqual([r.controls.key10.single, r.controls.key10.double, r.controls.round1.single], ['voice.toggle', 'voice.call', 'ship']);
  assert.equal(E.move(start(), 'key2', 'round1').why, 'needsKey');
  assert.equal(E.move(start(), 'round1', 'key1').why, 'needsKey'); // the assistant would land on the round button
  assert.equal(E.move(start(), 'knob', 'key7').why, 'knob');
  assert.equal(E.move(start(), 'key7', 'knob').why, 'knob');
  assert.equal(E.move(start(), 'key7', 'strip1').why, 'screen');
  assert.equal(E.move(start(), 'strip1', 'key7').why, 'screen');
});

test('a picture is kept on the way over a round button', () => {
  const c = cfg({ key10: { face: 'ship', single: 'ship', image: 'a.png' } });
  const over = ok(E.move(start(c), 'key10', 'round2'));
  assert.equal(saved(over, c).r.controls.round2.image, undefined);
  assert.equal(saved(ok(E.move(over, 'round2', 'key11')), c).r.controls.key11.image, 'a.png');
});

test('widgets swap places, wide ones too', () => {
  const c = cfg({ strip1: { face: 'effort', span: 2 }, strip3: { face: 'stop' } });
  for (const [from, to] of [['strip3', 'strip1'], ['strip1', 'strip3'], ['strip3', 'strip2']]) {
    const { r } = saved(ok(E.move(start(c), from, to)), c);
    assert.deepEqual([r.controls.strip1, r.controls.strip2, r.controls.strip3], [{ face: 'stop' }, { face: 'effort', span: 2 }, { face: 'blank', covered: 'strip2' }], `${from} ${to}`);
  }
  const { r } = saved(ok(E.move(start(), 'strip1', 'strip3')));
  assert.deepEqual([r.controls.strip1.face, r.controls.strip2.face, r.controls.strip3.face], ['effort', 'stop', 'voice']);
});

test('the palette: one of each, and sessions without end', () => {
  const used = d => E.palette(d).filter(p => p.used).map(p => `${p.kind} ${p.face}`);
  assert.ok(used(start()).includes('button ship'));
  assert.ok(!used(start()).includes('button slot'));
  assert.equal(E.place(start(), { kind: 'button', face: 'ship' }, 'key8').why, 'used');
  let d = ok(E.remove(start(), 'key10'));
  assert.ok(!used(d).includes('button ship'));
  // Over another button: that one goes back to the palette.
  d = ok(E.place(d, { kind: 'button', face: 'ship' }, 'key8'));
  assert.ok(used(d).includes('button ship') && !used(d).includes('button approve'));
  d = ok(E.place(d, { kind: 'button', face: 'slot' }, 'key10'));
  d = ok(E.place(d, { kind: 'button', face: 'slot' }, 'key7'));
  const { r } = saved(d);
  assert.equal(r.slotsPerPage, 8);
  assert.deepEqual([r.controls.key10.slot, r.controls.key7.slot], [7, 8]);
  assert.equal(E.place(d, { kind: 'button', face: 'slot' }, 'round1').why, 'needsKey');
  assert.equal(E.place(d, { kind: 'button', face: 'slot' }, 'strip1').why, 'screen');
  assert.equal(E.place(d, { kind: 'widget', face: 'model' }, 'key1').why, 'screen');
  assert.equal(E.place(d, { kind: 'button', face: 'rocket' }, 'key1').why, 'unknown');
});

test('a session dropped on a session key changes nothing', () => {
  const d = ok(E.place(start(), { kind: 'button', face: 'slot' }, 'key4'));
  assert.equal(d.controls.key4.slot, 4);
});

test('widgets from the palette, and off the strip', () => {
  let d = ok(E.place(start(), { kind: 'widget', face: 'model' }, 'strip2'));
  assert.equal(saved(d).r.controls.strip2.face, 'model');
  d = ok(E.set(d, 'strip1', 'span', 3));
  assert.deepEqual(saved(d).r.controls.strip3, { face: 'blank', covered: 'strip1' });
  // On a part of a wide one: the wide one is replaced, and keeps its width.
  assert.deepEqual(saved(ok(E.place(d, { kind: 'widget', face: 'sessions' }, 'strip2'))).r.controls.strip1, { face: 'sessions', span: 3 });
  d = ok(E.remove(d, 'strip3'));
  assert.deepEqual(['strip1', 'strip2', 'strip3'].map(id => saved(d).r.controls[id]), [{ face: 'blank' }, { face: 'blank' }, { face: 'blank' }]);
});

test('setting what a press does; the tap also decides which button it is', () => {
  let d = ok(E.set(start(), 'key14', 'double', 'ship'));
  d = ok(E.set(d, 'key14', 'long', null));
  let { r } = saved(d);
  assert.deepEqual(r.controls.key14, { face: 'plan', single: 'plan', double: 'ship' });
  r = saved(ok(E.set(d, 'key14', 'single', 'approve'))).r;
  assert.equal(r.controls.key14.face, 'approve');
  r = saved(ok(E.set(start(), 'knob', 'single', 'effort.apply'))).r;
  assert.equal(r.controls.knob.single, 'effort.apply');
  assert.equal(r.controls.knob.triple, 'fireworks');
  // A session key that becomes something else stops being one.
  r = saved(ok(E.set(start(), 'key6', 'single', 'approve'))).r;
  assert.deepEqual(r.controls.key6, { face: 'approve', single: 'approve' });
  assert.equal(r.slotsPerPage, 5);
});

test('a key that does something else keeps nothing that says what it did', () => {
  for (const look of [['label', 'Deny'], ['icon', 'no.svg'], ['image', 'no.png']]) {
    const d = ok(E.set(start(), 'key9', ...look));
    assert.equal(d.controls.key9.face, 'reject');
    const changed = ok(E.set(d, 'key9', 'single', 'approve'));
    assert.equal(saved(changed).r.controls.key9[look[0]], undefined, look[0]);
    assert.equal(saved(ok(E.set(d, 'key9', 'long', 'ship'))).r.controls.key9[look[0]], look[1], 'the tap is the same');
    assert.equal(saved(ok(E.set(d, 'key9', 'single', null))).r.controls.key9[look[0]], undefined, `${look[0]}, no tap`);
  }
});

test('Approve is not offered on the other presses of a control that says Reject', () => {
  const offered = (d, id) => E.options(d, id).filter(o => o.type === 'action' && o.values.includes('approve')).map(o => o.field);
  assert.deepEqual(offered(start(), 'key9'), ['single']);
  assert.equal(E.set(start(), 'key9', 'long', 'approve').why, 'notHere');
  for (const id of ['key10', 'knob', 'round1']) {
    let d = ok(E.set(start(), id, 'long', 'approve'));
    d = ok(E.set(d, id, 'single', 'reject'));
    assert.equal(d.controls[id].long, undefined, id);
    assert.deepEqual(offered(d, id), ['single'], id);
    saved(d);
  }
});

test('a button that answers a request is offered no double or triple press, and loses those it had', () => {
  for (const id of ['key10', 'knob', 'round1']) for (const answer of ['approve', 'reject']) {
    let d = ok(E.set(start(), id, 'double', 'stop'));
    d = ok(E.set(d, id, 'single', answer));
    assert.deepEqual([d.controls[id].double, d.controls[id].triple], [undefined, undefined], id);
    assert.deepEqual(E.options(d, id).map(o => o.field).filter(f => ['double', 'triple'].includes(f)), [], id);
    assert.equal(E.set(d, id, 'double', 'stop').why, 'notHere');
    saved(d);
  }
});

test('a control made to answer loses a double or triple press set to "none" as well', () => {
  for (const id of ['key10', 'knob', 'round1']) for (const answer of ['approve', 'reject']) {
    const d = start();
    d.controls[id] = { ...d.controls[id], double: 'none', triple: 'none' };
    const after = ok(E.set(d, id, 'single', answer)).controls[id];
    assert.ok(!('double' in after) && !('triple' in after), `${id} ${answer}`);
  }
});

test('a name typed as nothing but spaces gives the button its own name back', () => {
  const named = ok(E.set(start(), 'key10', 'label', 'Push'));
  for (const typed of ['', '   ', '\u200b', '\u00a0\t']) {
    for (const d of [start(), named]) assert.ok(!('label' in saved(ok(E.set(d, 'key10', 'label', typed))).r.controls.key10), JSON.stringify(typed));
  }
});

test('what cannot be set is refused', () => {
  const no = (...a) => assert.equal(E.set(start(), ...a).why, 'notHere', a.join(' '));
  no('key7', 'single', 'launch');
  no('key7', 'long', 'slot.hide');
  no('key7', 'left', 'ship');
  no('round1', 'image', 'a.png');
  no('key2', 'label', 'x');
  no('key7', 'image', 3);
  no('key7', 'slot', 3);
  no('strip2', 'span', 3);
  no('strip2', 'face', 'rocket');
  no('key99', 'single', 'ship');
  assert.equal(E.setPages(start(), 11).why, 'notHere');
  assert.equal(saved(ok(E.setPages(start(), 5))).r.pages, 5);
});

test('a name and a picture', () => {
  let d = ok(E.set(start(), 'key10', 'label', 'Push'));
  d = ok(E.set(d, 'key10', 'image', 'rocket.png'));
  assert.deepEqual(saved(d).r.controls.key10, { face: 'ship', single: 'ship', label: 'Push', image: 'rocket.png' });
  d = ok(E.set(d, 'key10', 'image', null));
  d = ok(E.set(d, 'key10', 'label', null));
  assert.deepEqual(saved(d).layout, undefined);
});

test('where each thing can be dropped is told ahead', () => {
  const t = E.targets(start());
  assert.equal(t.move.key10.key8, null);
  assert.equal(t.move.key2.round1, 'needsKey');
  assert.equal(t.place['button slot'].round2, 'needsKey');
  assert.equal(t.place['button ship'].key1, 'used');
});

test('the older "gestures" setting still counts for what was not touched, and moves along', () => {
  const c = { gestures: { plan: { double: 'ship' } } };
  assert.equal(saved(ok(E.move(start(c), 'key10', 'key8')), c).r.controls.key14.double, 'ship');
  const { r } = saved(ok(E.move(start(c), 'key14', 'key8')), c);
  assert.equal(r.controls.key8.double, 'ship');
  assert.equal(r.controls.key14.double, undefined);
});

test('every refusal has its words', () => {
  for (const texts of Object.values(require('../src/locale').TEXTS)) for (const w of E.WHY) assert.ok(texts[`refused.${w}`], w);
  for (const w of E.WHY) assert.notEqual(E.whyText(w), `refused.${w}`);
});

test('any run of edits saves as what the draft shows', () => {
  let seed = 7;
  const pick = list => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const ids = C.ALL.map(c => c.id);
  const own = cfg({ key3: null, key5: { single: 'ship', slot: 9, double: 'slot.jump' }, strip1: { face: 'effort', span: 2 } });
  for (const c of [{}, own]) {
    for (let run = 0; run < 15; run++) {
      let d = start(c);
      for (let i = 0; i < 25; i++) {
        const id = pick(ids);
        const o = pick(E.options(d, id));
        const r = pick([
          () => E.move(d, id, pick(ids)), () => E.remove(d, id), () => E.place(d, pick(E.palette(d)), id),
          () => E.set(d, id, o.field, pick(o.values && o.type === 'action' ? [...o.values, null] : o.values || ['x', null])),
        ])();
        if (!r.why) d = r.draft;
      }
      const { r } = saved(d, c);
      assert.deepEqual(E.draftOf({ ...c, layout: E.layoutOf(d, c).layout }).controls, E.settled(d).controls);
      assert.ok(r.controls);
    }
  }
});

test('the shipped layout can be edited into itself', () => {
  let d = start();
  for (const id of C.ALL.map(c => c.id)) if (id !== 'knob') d = ok(E.remove(d, id));
  for (const [id, e] of Object.entries(DEFAULT.controls)) if (id !== 'knob') d = ok(E.place(d, { kind: id.startsWith('strip') ? 'widget' : 'button', face: e.face }, id));
  assert.deepEqual(resolve({ layout: E.layoutOf(d, {}).layout }).controls, resolve({}).controls);
  assert.ok(B.BUTTONS);
});
