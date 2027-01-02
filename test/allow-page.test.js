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

test('a request only changes what holding Approve and Reject does: taps and every other key stay', () => {
  const r = rig();
  r.ask();
  for (const c of C.PRESSABLE) if (![r.approve, r.reject].includes(c.id)) assert.deepEqual(r.bind(c.id), DEFAULT.controls[c.id] || {}, c.id);
  const { single, long, face } = r.bind(r.approve);
  assert.deepEqual([single, long, face], ['approve', 'allow.open', 'approve']);
  assert.deepEqual([r.bind(r.reject).single, r.bind(r.reject).long], ['reject', 'allow.note']);
  assert.equal(r.page.tap(), 'once'); // what the circle on Approve says
  assert.equal(r.page.perform(r.d, 'approve', {}), false); // the tap is still the deck's own
});

test('a hold you set yourself on Approve or Reject wins', () => {
  for (const id of [at(DEFAULT.controls, 'approve'), at(DEFAULT.controls, 'reject')]) {
    const controls = { ...DEFAULT.controls, [id]: { ...DEFAULT.controls[id], long: 'next' } };
    const r = rig({ controls });
    r.ask();
    assert.deepEqual(r.bind(id), controls[id]);
  }
});

test('held: only what this request offers, then the first key leads back', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  assert.deepEqual(r.faces(), ['card', 'choice', 'choice', 'choice', 'blank', 'blank']);
  assert.deepEqual(r.show(r.key('once')), { id: 'once', label: 'Allow once', chip: 'THIS REQUEST', detail: '', reading: false });
  assert.deepEqual(r.show(r.key('always')), { id: 'always', label: 'Always allow', chip: 'ACCEPT EDITS', detail: '', reading: false });
  assert.equal(r.show(r.key('auto')).chip, 'WHOLE SESSION');
  assert.equal(r.show(r.slots[0]).back, 'Sessions');
  assert.deepEqual([r.bind(r.approve).long, r.bind(r.reject).long], [undefined, 'allow.note']);
  r.press(r.slots[0]);
  assert.equal(r.page.isOpen(), false);
  assert.deepEqual(r.sent, []);
  r.ask([AUTO]);
  r.press(r.approve, 'long');
  assert.deepEqual(r.faces(), ['card', 'choice', 'choice', 'blank', 'blank', 'blank']);
});

test('a choice acts at once, and once', () => {
  for (const id of ['once', 'always', 'auto']) {
    const r = rig();
    r.ask();
    r.press(r.approve, 'long');
    const b = r.bind(r.key(id));
    r.press(r.key(id));
    assert.deepEqual(r.sent, [['allow', id === 'once' ? {} : { choice: id }]]);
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

test('Reject held: a window for a note, and using it rejects with your words', () => {
  for (const open of [false, true]) {
    const r = rig();
    r.ask();
    if (open) r.press(r.approve, 'long');
    r.press(r.reject, 'long');
    assert.match(r.window.opts.question, /Bash: rm created-file.txt/);
    assert.equal(r.window.opts.button, 'Reject with note');
    r.press(r.reject, 'long'); // already open
    assert.deepEqual([r.sent, r.alerts], [[], 1]);
    r.window.done('  Use the Trash ');
    assert.deepEqual(r.sent, [['deny', { note: 'Use the Trash' }]]);
  }
});

test('a cancelled or empty note rejects nothing, and an answer elsewhere closes the window', () => {
  const r = rig();
  r.ask();
  for (const text of [null, '  ']) {
    r.press(r.reject, 'long');
    r.window.done(text);
  }
  assert.deepEqual(r.sent, []);
  r.press(r.reject, 'long');
  const { done } = r.window;
  r.page.update(null);
  assert.equal(r.closedWindows, 1);
  r.ask();
  done('late');
  assert.deepEqual(r.sent, []);
  r.press(r.reject, 'long');
  r.refuse = 'gone';
  r.window.done('x');
  assert.equal(r.alerts, 1);
});

test('where nothing can be typed, holding Reject is what the layout says', () => {
  const r = rig({ canType: false });
  r.ask();
  assert.deepEqual(r.bind(r.reject), DEFAULT.controls[r.reject]);
  r.press(r.approve, 'long');
  assert.equal(r.bind(r.reject).long, undefined);
});

test('while it is open nothing sends a message or changes the session', () => {
  const r = rig();
  r.ask();
  r.press(r.approve, 'long');
  const by = action => at(DEFAULT.controls, action);
  for (const a of ['new', 'ship', 'plan', 'model.next', 'voice.toggle']) for (const g of C.GESTURES) assert.ok([undefined, 'none'].includes(r.bind(by(a))[g]), `${a} ${g}`);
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
  assert.equal(faces.filter(f => f === 'allow.choice').length, 3);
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
  assert.deepEqual(r.page.strip(), { label: 'B', at: 2, of: 3, other: false });
});

test('faces: amber says it reaches further, and text from outside cannot break one', () => {
  const evil = '<b>&"\'';
  const face = (name, v) => R.allowFace({ face: `allow.${name}` }, v);
  const all = [face('choice', { id: 'always', label: 'Always allow', chip: 'THIS PROJECT', detail: evil, reading: true }),
    face('choice', { id: 'auto', label: 'Allow, then Auto', chip: 'WHOLE SESSION', detail: '', reading: false }),
    face('once', null), face('reject', null),
    face('card', { label: evil, count: '', lines: [evil], more: false, back: 'Sessions' })];
  for (const svg of all) { assert.ok(!svg.includes('<b>')); assert.doesNotThrow(() => R.toPng(svg)); }
  assert.ok(all[0].includes(R.COLORS.input) && all[0].includes('THIS PROJECT'));
  assert.equal(R.allowFace({ face: 'slot' }, null), null);
});

test('every choice has its own icon, and the circle on Approve carries the one a tap runs', () => {
  const icons = ['once', 'always', 'auto'].map(id => R.CHOICE_ICONS[id]);
  assert.equal(new Set([...icons, R.ICONS.approve]).size, 4);
  for (const id of ['once', 'always', 'auto']) {
    assert.ok(R.allowFace({ face: 'allow.choice' }, { id, label: 'x', chip: 'y', detail: '', reading: false }).includes(R.CHOICE_ICONS[id]));
  }
  assert.ok(R.allowFace({ face: 'allow.once' }, null).includes(R.CHOICE_ICONS.once));
  const ask = { title: 'Tidy up', tool: 'Bash', text: 'rm x', more: 2 };
  assert.ok(R.askFace('approve', { ...ask, tap: 'once' }).includes(R.CHOICE_ICONS.once));
  assert.match(R.askFace('approve', { ...ask, tap: 'once' }), />\+2</);
  assert.ok(!R.askFace('approve', ask).includes(R.CHOICE_ICONS.once));
  const once = R.allowFace({ face: 'allow.choice' }, { id: 'once', label: 'Allow once', chip: 'THIS REQUEST', detail: '', reading: false });
  assert.ok(!once.includes(R.COLORS.input)); // amber is for what reaches further
});

// ---------- a card of the Claude app ----------
// The deck has to look at the card to know what it offers, so the page opens first and fills in.
const inApp = r => {
  r.opened = [];
  r.noted = [];
  Object.assign(r.d, { readCard: a => r.opened.push(a), cardNote: a => r.noted.push(a) });
  const a = { app: true, tool: 'Bash', summary: '', choices: [] };
  r.page.update(a, { title: 'Tidy up' });
  return a;
};

test('a card of the app: the page opens at once, and nothing answers before the card was read and shown', () => {
  const r = rig();
  const a = inApp(r);
  r.press(r.approve, 'long');
  assert.deepEqual([r.opened, r.faces().slice(0, 3)], [[a], ['card', 'choice', 'blank']]);
  assert.match(r.show(r.slots[0]).lines.join(' '), /Reading the card/);
  assert.deepEqual([r.show(r.key('once')).off, r.show(r.approve).off, r.show(r.reject).off], [true, true, true]);
  for (const id of [r.key('once'), r.approve, r.reject]) r.press(id);
  assert.deepEqual([r.sent, r.alerts], [[], 3], 'it is not known yet what that would answer');
  r.page.fill(a, { label: 'x', summary: 'Run rm made.txt', choices: [{ id: 'always', scope: 'lasting' }, AUTO], note: true });
  assert.deepEqual(r.faces().slice(0, 4), ['card', 'choice', 'choice', 'choice']);
  assert.equal(r.show(r.key('once')).off, undefined);
  assert.match(r.show(r.slots[0]).lines.join(' '), /Run rm made.txt/);
  assert.equal(r.show(r.key('always')).chip, 'FROM NOW ON');
  r.run(r.key('always'));
  assert.deepEqual(r.sent, [], 'it only just came up');
  r.press(r.key('always'));
  assert.deepEqual(r.sent, [['allow', { choice: 'always' }]]);
});

test('a press begun before the card was shown does nothing, however late it ends', () => {
  const r = rig();
  const a = inApp(r);
  r.press(r.approve, 'long');
  const held = [r.key('once'), r.approve].map(id => [id, r.bind(id)]);
  r.page.fill(a, { label: 'x', summary: 'Run rm made.txt', choices: [AUTO] });
  r.clock += SETTLE_MS * 2;
  for (const [id, b] of held) {
    assert.notDeepEqual(b, r.bind(id), 'the deck drops a press whose key changed');
    r.run(id, 'single', b);
  }
  assert.deepEqual([r.sent, r.alerts], [[], 2]);
  r.press(r.key('once'));
  assert.deepEqual(r.sent, [['allow', {}]]);
});

test('a card of the app that cannot be read says so, and allows nothing from the page', () => {
  const r = rig();
  const a = inApp(r);
  r.press(r.approve, 'long');
  r.page.fill(a, { error: 'no card' });
  assert.match(r.show(r.slots[0]).lines.join(' '), /Could not read/);
  for (const id of [r.key('once'), r.approve]) r.press(id);
  assert.deepEqual([r.sent, r.alerts, r.page.isOpen()], [[], 2, true]);
  assert.ok(R.allowFace(r.bind(r.key('once')), r.show(r.key('once'))).includes('opacity="0.6"'));
});

test('what was read of an earlier card is dropped, and each opening reads again', () => {
  const r = rig();
  const old = inApp(r);
  r.press(r.approve, 'long');
  const a = { app: true, tool: 'Bash', summary: '', choices: [] };
  r.page.update(a);
  r.press(r.approve, 'long');
  r.page.fill(old, { summary: 'old', choices: [ALWAYS] });
  assert.equal(r.key('always'), undefined);
  r.press(r.slots[0]);
  r.press(r.approve, 'long');
  assert.deepEqual(r.opened, [old, a, a]);
});

test('Reject held on a card of the app opens the note on the card itself: no window of the deck', () => {
  const r = rig();
  const a = inApp(r);
  r.press(r.reject, 'long');
  assert.deepEqual([r.noted, r.window, r.sent], [[a], null, []]);
});

test('a choice on a card of the app closes the page at once', () => {
  const r = rig();
  const a = inApp(r);
  r.d.answerRequest = (ask, behavior, more) => { r.sent.push([behavior, more]); return null; };
  r.press(r.approve, 'long');
  r.page.fill(a, { label: 'x', summary: 'x', choices: [AUTO] });
  r.press(r.key('auto'));
  assert.deepEqual([r.sent, r.page.isOpen()], [[['allow', { choice: 'auto' }]], false]);
});

test('the knob says both how far a choice reaches and what it covers', () => {
  const r = rig();
  r.ask([{ id: 'always', scope: 'acceptEdits', detail: '/w/other' }]);
  r.press(r.approve, 'long');
  const seen = [];
  for (let i = 0; i < 8; i++) { seen.push(r.show(r.slots[0]).lines.join(' ')); r.run('knob', 'right'); }
  assert.match(seen.join(' '), /Always allow: accept edits, \/w\/other/);
});
