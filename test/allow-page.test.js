// Approve held on a permission request: the request's other choices over the session keys. No pad:
// the page gets bindings and gives bindings back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/controls');
const R = require('../src/render');
const { createAllowPage, SETTLE_MS } = require('../src/allow-page');
const DEFAULT = require('../src/default-layout.json');

const at = (controls, action) => Object.keys(controls).find(id => controls[id].single === action);
const ALWAYS = { id: 'always', scope: 'acceptEdits', detail: '' };
const AUTO = { id: 'auto', scope: 'session', detail: '' };

function rig({ controls = DEFAULT.controls, canType = true } = {}) {
  const r = { sent: [], alerts: 0, refuse: null, window: null, closedWindows: 0, clock: 10000 };
  r.page = createAllowPage({ base: id => controls[id] || {}, controls: () => controls, canType: () => canType, now: () => r.clock });
  r.d = {
    ok() {}, alert() { r.alerts++; }, log() {}, draw() {},
    answerRequest(ask, behavior, more) {
      if (r.refuse) return r.refuse;
      r.sent.push([behavior, more]);
      r.page.update(null);
      return null;
    },
    typeAnswer(opts, done) { r.window = { opts, done }; return () => { r.closedWindows++; }; },
  };
  r.bind = id => r.page.bind(id);
  r.show = id => r.page.show(r.bind(id));
  r.run = (id, gesture = 'single', b = r.bind(id)) => (b[gesture] ? r.page.perform(r.d, b[gesture], { ...b, id, index: 0 }) : undefined);
  r.press = (id, gesture) => { r.clock += SETTLE_MS; return r.run(id, gesture); };
  r.ask = (choices = [ALWAYS, AUTO], more = {}) => {
    const a = { session: 'a', tool: 'Bash', summary: 'rm created-file.txt', questions: null, choices, ...more };
    r.page.update(a, { title: 'Tidy up' });
    return a;
  };
  r.approve = at(controls, 'approve');
  r.reject = at(controls, 'reject');
  r.slots = C.KEYS.map(k => k.id).filter(id => ['slot', 'assistant'].includes((controls[id] || {}).face));
  r.faces = () => r.slots.map(id => r.bind(id).face.replace('allow.', ''));
  r.key = option => r.slots.find(id => r.bind(id).option === option);
  r.note = () => r.slots.find(id => r.bind(id).face === 'allow.note');
  return r;
}

test('nothing changes without a request, for a question, or for a plugin that sends no choices', () => {
  const r = rig();
  const same = () => { for (const c of C.PRESSABLE) assert.deepEqual(r.bind(c.id), DEFAULT.controls[c.id] || {}, c.id); };
  same();
  r.ask(null);
  same();
  r.ask([ALWAYS], { questions: [{}] });
  same();
});

test('a request only gives Approve a hold: its tap and every other key stay', () => {
  const r = rig();
  r.ask();
  for (const c of C.PRESSABLE) if (c.id !== r.approve) assert.deepEqual(r.bind(c.id), DEFAULT.controls[c.id] || {}, c.id);
  const { single, long, face } = r.bind(r.approve);
  assert.deepEqual([single, long, face], ['approve', 'allow.open', 'approve']);
  assert.equal(r.page.perform(r.d, 'approve', {}), false); // the tap is still the deck's own
});

test('a hold you set yourself on Approve wins', () => {
  const id = at(DEFAULT.controls, 'approve');
  const controls = { ...DEFAULT.controls, [id]: { ...DEFAULT.controls[id], long: 'next' } };
  const r = rig({ controls });
  r.ask();
  assert.deepEqual(r.bind(id), controls[id]);
});

test('held: only what this request offers, then the first key leads back', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  assert.deepEqual(r.faces(), ['card', 'choice', 'choice', 'note', 'blank', 'blank']);
  assert.deepEqual(r.show(r.key('always')), { id: 'always', label: 'Always allow', chip: 'ACCEPT EDITS', detail: '', reading: false });
  assert.equal(r.show(r.key('auto')).chip, 'WHOLE SESSION');
  assert.equal(r.show(r.slots[0]).back, 'Sessions');
  assert.deepEqual([r.bind(r.approve).long, r.bind(r.reject).long], [undefined, undefined]);
  r.press(r.slots[0]);
  assert.equal(r.page.isOpen(), false);
  assert.deepEqual(r.sent, []);
  r.ask([AUTO]);
  r.press(r.approve, 'long');
  assert.deepEqual(r.faces(), ['card', 'choice', 'note', 'blank', 'blank', 'blank']);
});

test('a choice acts at once, and once', () => {
  for (const id of ['always', 'auto']) {
    const r = rig();
    r.ask();
    r.press(r.approve, 'long');
    const b = r.bind(r.key(id));
    r.press(r.key(id));
    assert.deepEqual(r.sent, [['allow', { choice: id }]]);
    assert.equal(r.page.isOpen(), false);
    r.run(r.slots[1], 'single', b); // the same press again, late
    assert.equal(r.sent.length, 1);
    assert.equal(r.alerts, 1);
  }
});

test('on the page Approve still allows once and Reject still rejects', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  r.press(r.approve);
  r.ask();
  r.press(r.approve, 'long');
  r.press(r.reject);
  assert.deepEqual(r.sent, [['allow', {}], ['deny', {}]]);
});

test('a press right after the page came up, or for another request, does nothing', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  const old = r.bind(r.key('always'));
  for (const id of [r.key('always'), r.key('auto'), r.approve, r.reject]) r.run(id);
  assert.deepEqual([r.sent, r.alerts], [[], 4]);
  r.ask(); // the next request: the page closes, and a press begun on the last one is not for it
  assert.equal(r.page.isOpen(), false);
  r.press(r.approve, 'long');
  r.clock += SETTLE_MS;
  r.run(r.slots[1], 'single', old);
  assert.deepEqual([r.sent, r.alerts], [[], 5]);
});

test('a choice that could not be sent leaves the page as it was', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  r.refuse = 'gone';
  r.press(r.key('auto'));
  assert.deepEqual([r.sent, r.alerts, r.page.isOpen()], [[], 1, true]);
});

test('a note goes out with Reject, only from the page that shows it, and a hold clears it', () => {
  const r = rig();
  const a = r.ask();
  r.press(r.approve, 'long');
  r.press(r.note());
  assert.match(r.window.opts.question, /Reject/);
  assert.equal(r.show(r.note()).waiting, true);
  r.window.done('  Use the Trash ');
  assert.equal(r.show(r.note()).text, 'Use the Trash');
  assert.deepEqual(r.sent, []);
  r.press(r.slots[0]);
  assert.deepEqual(r.bind(r.reject), DEFAULT.controls[r.reject]); // out of sight: a plain Reject
  r.page.update(a, {});
  r.press(r.approve, 'long');
  assert.equal(r.show(r.note()).text, 'Use the Trash');
  r.press(r.reject);
  assert.deepEqual(r.sent, [['deny', { note: 'Use the Trash' }]]);
  r.ask();
  r.press(r.approve, 'long');
  r.press(r.note());
  r.window.done('No');
  r.press(r.note(), 'long');
  assert.equal(r.show(r.note()).text, '');
  r.press(r.reject);
  assert.deepEqual(r.sent[1], ['deny', {}]);
});

test('while the note is being typed Reject waits for it; a cancelled window keeps the old note', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  r.press(r.note());
  r.press(r.reject);
  assert.deepEqual([r.sent, r.alerts], [[], 1]);
  r.window.done('one');
  r.press(r.note());
  assert.equal(r.window.opts.text, 'one');
  r.window.done(null);
  assert.equal(r.show(r.note()).text, 'one');
  r.press(r.note());
  r.page.update(null); // answered on the phone
  assert.equal(r.closedWindows, 1);
});

test('where nothing can be typed there is no note, and with no choices either no hold', () => {
  const r = rig({ canType: false });
  r.ask();
  r.press(r.approve, 'long');
  assert.equal(r.note(), undefined);
  r.ask([]);
  assert.deepEqual(r.bind(r.approve), DEFAULT.controls[r.approve]);
});

test('while it is open nothing sends a message or changes the session; Voice is the note', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  const by = action => at(DEFAULT.controls, action);
  for (const a of ['new', 'ship', 'plan', 'model.next']) for (const g of C.GESTURES) assert.ok([undefined, 'none'].includes(r.bind(by(a))[g]), `${a} ${g}`);
  assert.equal(r.bind(by('voice.toggle')).single, 'allow.note');
  for (const a of ['stop', 'next', 'project.next']) assert.equal(r.bind(by(a)).single, a);
  assert.equal(r.page.perform(r.d, 'next', { index: 0 }), false); // leads elsewhere: closes, and does its own work
  assert.equal(r.page.isOpen(), false);
  r.press(r.approve, 'long');
  r.press(by('page.toggle'));
  assert.equal(r.page.isOpen(), false);
});

test('few session keys: the choices take other keys rather than go missing', () => {
  const controls = Object.fromEntries(Object.entries(DEFAULT.controls).map(([id, b]) => [id, ['key3', 'key4', 'key5', 'key6'].includes(id) ? { face: 'ship', single: 'ship' } : b]));
  const r = rig({ controls });
  r.ask();
  r.press(r.approve, 'long');
  const faces = C.KEYS.map(k => r.bind(k.id).face);
  assert.equal(faces.filter(f => f === 'allow.choice').length, 2);
  assert.ok(faces.includes('allow.note'));
  assert.equal(r.bind(r.approve).face, 'allow.once');
});

test('the knob reads the whole request, then each choice', () => {
  const r = rig();
  r.ask([{ id: 'always', scope: 'localSettings', detail: 'Bash(npm test)' }], { summary: 'a long command '.repeat(12) });
  r.press(r.approve, 'long');
  const first = r.show(r.slots[0]);
  assert.equal(first.more, true);
  let seen = first.lines.join(' ');
  for (let i = 0; i < 20; i++) { r.run('knob', 'right'); seen += ` ${r.show(r.slots[0]).lines.join(' ')}`; }
  assert.match(seen, /npm test/);
  assert.equal(r.show(r.key('always')).reading, true);
  assert.deepEqual(r.page.strip(), { label: 'A', at: 1, of: 2, other: true, voice: 'NOTE' });
});

test('faces: amber says it reaches further, and text from outside cannot break one', () => {
  const evil = '<b>&"\'';
  const face = (name, v) => R.allowFace({ face: `allow.${name}` }, v);
  const all = [face('choice', { id: 'always', label: 'Always allow', chip: 'THIS PROJECT', detail: evil, reading: true }),
    face('choice', { id: 'auto', label: 'Allow, then Auto', chip: 'WHOLE SESSION', detail: '', reading: false }),
    face('note', { text: evil, waiting: false }), face('note', { text: '', waiting: true }), face('once', null), face('reject', null),
    face('card', { label: evil, count: '', lines: [evil], more: false, back: 'Sessions' })];
  for (const svg of all) { assert.ok(!svg.includes('<b>')); assert.doesNotThrow(() => R.toPng(svg)); }
  assert.ok(all[0].includes(R.COLORS.input) && all[0].includes('THIS PROJECT'));
  assert.match(all[2], /WITH REJECT/);
  assert.equal(R.allowFace({ face: 'slot' }, null), null);
  const voice = R.stripWidget('voice', { level: 'high', tick: 0, question: { label: 'Q', at: 0, of: 2, other: true, voice: 'NOTE' } })[0];
  assert.match(voice, />NOTE</);
});
