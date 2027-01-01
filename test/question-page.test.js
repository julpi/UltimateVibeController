// A question with choices: Approve and Reject become Answer and Skip, and only Answer opens the page
// of choices over the session keys. No pad: the page gets bindings and gives bindings back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/controls');
const { createQuestionPage, SETTLE_MS } = require('../src/question-page');
const DEFAULT = require('../src/default-layout.json');

const DB = { question: 'Which database?', header: 'Database', multiSelect: false, options: [
  { label: 'Postgres (Recommended)', description: 'Already in production' }, { label: 'SQLite', description: 'One file' }, { label: 'DynamoDB', description: '' }] };
const CHECKS = { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [
  { label: 'Lint', description: '5 seconds' }, { label: 'Unit tests', description: '' }, { label: 'Types', description: '' }, { label: 'End to end', description: '' }] };
const REGION = { question: 'Which region?', header: 'Region', multiSelect: false, options: [{ label: 'Frankfurt', description: '' }, { label: 'Dublin', description: '' }] };

// Finds controls by what the layout puts there, so these tests hold if the default layout moves.
const at = (controls, action) => Object.keys(controls).find(id => controls[id].single === action);

function rig({ controls = DEFAULT.controls, canType = true } = {}) {
  const r = { sent: [], alerts: 0, dropped: [], refuse: null, window: null, closedWindows: 0, clock: 10000 };
  r.page = createQuestionPage({
    base: id => controls[id] || {}, controls: () => controls, canType: () => canType, now: () => r.clock,
    changed: same => r.dropped.push(C.PRESSABLE.map(c => c.id).filter(id => !same(id))),
  });
  r.d = {
    ok() {}, alert() { r.alerts++; }, log() {}, repaintAll() {},
    answerQuestion(ask, behavior, answers) {
      if (r.refuse) return r.refuse;
      r.sent.push(answers ? [behavior, answers] : [behavior]);
      r.page.update(null);
      return null;
    },
    typeAnswer(opts, done) { r.window = { opts, done }; return () => { r.closedWindows++; }; },
  };
  r.bind = id => r.page.bind(id);
  r.show = id => r.page.show(r.bind(id));
  r.run = (id, gesture = 'single', b = r.bind(id)) => (b[gesture] ? r.page.perform(r.d, b[gesture], { ...b, id, index: 0 }) : undefined);
  // Presses a control as a person would: long enough after what it shows came up.
  r.press = (id, gesture) => { r.clock += SETTLE_MS; return r.run(id, gesture); };
  r.ask = (...questions) => { const a = { session: 'a', questions }; r.page.update(a, { title: 'Set up the API' }); return a; };
  r.approve = at(controls, 'approve');
  r.reject = at(controls, 'reject');
  r.slots = C.KEYS.map(k => k.id).filter(id => (controls[id] || {}).face === 'slot' || (controls[id] || {}).single === 'assistant.open');
  r.option = label => r.slots.find(id => r.bind(id).face === 'question.option' && r.show(id).label === label);
  r.other = () => r.slots.find(id => r.bind(id).face === 'question.other');
  r.faces = () => r.slots.map(id => r.bind(id).face.replace('question.', ''));
  return r;
}

test('no question: every control does what the layout says', () => {
  const r = rig();
  for (const c of C.PRESSABLE) assert.deepEqual(r.bind(c.id), DEFAULT.controls[c.id] || {});
  r.page.update({ session: 'a', questions: null }); // a permission request is Approve and Reject's
  assert.deepEqual(r.bind(r.approve), DEFAULT.controls[r.approve]);
});

test('a question turns only Approve and Reject, into Answer and Skip; the session keys stay', () => {
  const r = rig();
  r.ask(DB);
  assert.equal(r.page.isOpen(), false);
  assert.equal(r.bind(r.approve).face, 'question.answer');
  assert.equal(r.bind(r.reject).face, 'question.skip');
  assert.deepEqual(r.show(r.approve), { title: 'Set up the API', text: 'Which database?', count: 1 });
  for (const c of C.PRESSABLE) if (![r.approve, r.reject].includes(c.id)) assert.deepEqual(r.bind(c.id), DEFAULT.controls[c.id] || {}, c.id);
  assert.deepEqual(r.dropped.at(-1).sort(), [r.approve, r.reject].sort()); // taps being counted elsewhere go on
});

test('Answer opens the choices over the session keys, and the question key goes back to them', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  assert.deepEqual(r.faces(), ['card', 'option', 'option', 'option', 'other', 'blank']);
  assert.deepEqual(r.show(r.slots[1]), { letter: 'A', many: false, on: false, star: true, label: 'Postgres', description: 'Already in production', reading: false });
  assert.deepEqual(r.show(r.approve), { label: 'Send', next: false, inactive: true }); // nothing picked yet
  r.press(r.slots[0]);
  assert.equal(r.page.isOpen(), false);
  assert.deepEqual(r.bind(r.slots[1]), DEFAULT.controls[r.slots[1]]);
  assert.equal(r.bind(r.approve).face, 'question.answer');
});

test('pick one: change your mind as often as you like, then Send', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  r.press(r.approve);
  assert.deepEqual([r.sent, r.alerts], [[], 1]);
  for (const l of ['SQLite', 'DynamoDB', 'Postgres', 'Postgres']) {
    r.press(r.option(l));
    const on = r.slots.filter(id => r.bind(id).face === 'question.option' && r.show(id).on).map(id => r.show(id).label);
    assert.deepEqual(on, [l]); // one at a time, and pressing it again keeps it
  }
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.show(r.approve), { label: 'Send', next: false, inactive: false });
  r.press(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which database?': 'Postgres (Recommended)' }]]); // the label Claude gave, star and all
  assert.equal(r.page.isOpen(), false);
});

test('pick many: presses tick and untick, Send counts them and sends them in the order shown', () => {
  const r = rig();
  r.ask(CHECKS);
  r.press(r.approve);
  assert.deepEqual(r.show(r.approve), { label: 'Send', next: false, inactive: true });
  r.press(r.approve);
  assert.equal(r.alerts, 1);
  for (const l of ['Unit tests', 'Types', 'Lint', 'Types']) r.press(r.option(l));
  assert.deepEqual(r.show(r.approve), { label: 'Send 2', next: false, inactive: false });
  assert.deepEqual(r.sent, []);
  r.press(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which checks?': ['Lint', 'Unit tests'] }]]);
});

test('Skip needs a hold, with the page closed or open', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.reject);
  assert.deepEqual([r.sent, r.alerts], [[], 1]);
  r.press(r.reject, 'long');
  r.ask(DB);
  r.press(r.approve);
  r.press(r.reject, 'long');
  assert.deepEqual(r.sent, [['deny'], ['deny']]);
});

test('Other on pick one: your words are the choice until you pick another, and Send sends', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  r.press(r.option('SQLite'));
  r.press(r.other());
  assert.deepEqual(r.window.opts, { title: 'Set up the API', question: 'Which database?', ticked: [], text: '' });
  assert.equal(r.show(r.other()).waiting, true);
  r.window.done(null);
  assert.equal(r.show(r.other()).waiting, false);
  assert.equal(r.show(r.option('SQLite')).on, true); // closing the window changes nothing
  r.press(r.other());
  r.window.done('  MariaDB ');
  assert.equal(r.show(r.option('SQLite')).on, false);
  assert.equal(r.show(r.other()).text, 'MariaDB');
  assert.deepEqual(r.sent, []);
  r.press(r.option('SQLite'));
  assert.equal(r.show(r.other()).text, '');
  r.press(r.other());
  assert.equal(r.window.opts.text, 'MariaDB'); // not to be typed twice
  r.window.done('MariaDB');
  r.press(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which database?': 'MariaDB' }]]);
});

test('Other on pick many is one more tick: edited with a press, cleared with a hold', () => {
  const r = rig();
  r.ask(CHECKS);
  r.press(r.approve);
  r.press(r.option('Lint'));
  r.press(r.other());
  assert.deepEqual(r.window.opts.ticked, ['Lint']);
  assert.equal(r.show(r.approve).inactive, true); // it would go without what is being typed
  r.press(r.approve);
  assert.deepEqual(r.sent, []);
  r.window.done('A smoke test');
  assert.deepEqual(r.show(r.other()), { many: true, text: 'A smoke test', waiting: false });
  assert.equal(r.show(r.approve).label, 'Send 2');
  r.press(r.other());
  assert.equal(r.window.opts.text, 'A smoke test');
  r.window.done('A load test');
  r.press(r.other(), 'long');
  assert.equal(r.show(r.approve).label, 'Send 1');
  assert.equal(r.bind(r.other()).long, undefined);
  r.press(r.other());
  r.window.done('A load test');
  r.press(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which checks?': ['Lint', 'A load test'] }]]);
});

test('Voice opens Other too, and where no window can open there is no Other', () => {
  const voice = c => Object.keys(c).find(id => c[id].single === 'voice.toggle');
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  r.press(voice(DEFAULT.controls));
  assert.ok(r.window);
  const no = rig({ canType: false });
  no.ask(DB);
  no.press(no.approve);
  assert.equal(no.other(), undefined);
  assert.equal(no.bind(voice(DEFAULT.controls)).single, 'none');
});

test('several questions: Next goes on, the first key goes back, and the last Send sends them all', () => {
  const r = rig();
  r.ask(DB, CHECKS, REGION);
  assert.equal(r.show(r.approve).count, 3);
  r.press(r.approve);
  const where = () => [r.show(r.slots[0]).count, r.show(r.approve).label, r.show(r.approve).inactive];
  const next = () => r.show(r.approve).next;
  assert.deepEqual(where(), ['1/3', 'Next', true]);
  assert.equal(next(), true);
  r.press(r.option('SQLite'));
  assert.deepEqual(where(), ['1/3', 'Next', false]); // a pick does not move on by itself
  r.press(r.approve);
  r.press(r.option('Lint'));
  r.press(r.option('Types'));
  r.press(r.approve);
  assert.deepEqual(where(), ['3/3', 'Send all', true]);
  assert.equal(next(), false);
  r.press(r.slots[0]);
  r.press(r.slots[0]);
  assert.deepEqual(where(), ['1/3', 'Next', false]);
  assert.equal(r.show(r.option('SQLite')).on, true);
  r.press(r.option('DynamoDB'));
  r.press(r.approve);
  r.press(r.approve);
  r.press(r.option('Dublin'));
  assert.deepEqual(r.sent, []);
  r.press(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which database?': 'DynamoDB', 'Which checks?': ['Lint', 'Types'], 'Which region?': 'Dublin' }]]);
});

test('the first key says where it goes: the question before, or on the first one the sessions', () => {
  const r = rig();
  r.ask(DB, REGION);
  r.press(r.approve);
  assert.equal(r.show(r.slots[0]).back, 'Sessions');
  r.press(r.option('SQLite'));
  r.press(r.approve);
  assert.equal(r.show(r.slots[0]).back, 'Previous');
  r.press(r.slots[0]);
  assert.equal(r.show(r.slots[0]).back, 'Sessions');
  r.press(r.slots[0]);
  assert.equal(r.page.isOpen(), false);
});

test('Back keeps the ticks, and so does a visit to another session', () => {
  const r = rig();
  const ask = r.ask(CHECKS);
  r.press(r.approve);
  r.press(r.option('Lint'));
  r.press(r.slots[0]);
  r.page.update({ session: 'b', questions: [DB] }, {});
  assert.equal(r.page.isOpen(), false);
  r.page.update(ask, {});
  r.press(r.approve);
  assert.equal(r.show(r.approve).label, 'Send 1');
});

test('answered elsewhere: the page and its window close, and nothing more is sent', () => {
  const r = rig();
  r.ask(CHECKS);
  r.press(r.approve);
  r.press(r.option('Lint'));
  const send = r.bind(r.approve);
  r.press(r.other());
  r.page.update(null);
  assert.equal(r.closedWindows, 1);
  assert.deepEqual(r.bind(r.slots[1]), DEFAULT.controls[r.slots[1]]);
  r.window.done('late');
  r.run(r.approve, 'single', send);
  assert.deepEqual(r.sent, []);
});

test('a press meant for one question never answers the next', () => {
  const r = rig();
  r.ask(DB, REGION);
  r.press(r.approve);
  const old = r.bind(r.slots[1]);
  r.press(r.slots[1]);
  r.press(r.approve);
  r.run(r.slots[1], 'single', old);     // the key as it was when the press began
  assert.equal(r.show(r.slots[1]).on, false);
  const skip = r.bind(r.reject);
  r.ask(DB);                            // another question, the hold on Skip still running
  r.clock += SETTLE_MS;
  r.run(r.reject, 'long', skip);
  assert.deepEqual(r.sent, []);
});

test('a quick press on what just came up counts; only earlier answers need a moment before they are sent', () => {
  const r = rig();
  const quick = id => { r.clock += 150; return r.run(id); };
  r.ask(DB, REGION);
  quick(r.approve);
  quick(r.option('SQLite'));
  quick(r.approve);                     // Next
  quick(r.option('Dublin'));
  assert.equal(r.alerts, 0);
  quick(r.slots[0]);                    // Previous
  quick(r.approve);                     // Next, tapped twice: the last question, answered before
  quick(r.approve);
  assert.deepEqual(r.sent, []);
  assert.equal(r.alerts, 1);
  quick(r.option('Frankfurt'));         // chosen now, so you have seen it
  quick(r.approve);
  assert.deepEqual(r.sent, [['allow', { 'Which database?': 'SQLite', 'Which region?': 'Frankfurt' }]]);
});

test('an answer that could not be sent leaves the page open', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  r.refuse = 'the request only just appeared';
  r.press(r.option('SQLite'));
  r.press(r.approve);
  assert.deepEqual([r.page.isOpen(), r.alerts], [true, 1]);
  assert.equal(r.show(r.option('SQLite')).on, true);
});

test('while the page is open, keys that would type or jump are off, and leaving closes it', () => {
  const r = rig();
  r.ask(DB);
  r.press(r.approve);
  for (const a of ['new', 'ship', 'plan', 'model.next']) {
    const b = r.bind(at(DEFAULT.controls, a));
    assert.deepEqual([b.face, b.single], ['blank', 'none'], a);
  }
  const used = new Set(C.PRESSABLE.flatMap(c => C.GESTURES.concat(C.TURNS).map(g => r.bind(c.id)[g]).filter(Boolean)));
  for (const a of ['slot.jump', 'slot.hide', 'composer.clear', 'code-review', 'effort.up', 'effort.down', 'effort.apply', 'voice.toggle', 'voice.send-slow']) assert.equal(used.has(a), false, a);
  assert.equal(r.page.perform(r.d, 'stop', { id: 'round2', index: 0 }), false);
  assert.equal(r.page.isOpen(), true);
  assert.equal(r.page.perform(r.d, 'project.next', { id: 'key11', index: 0 }), false); // it still does its own work
  assert.equal(r.page.isOpen(), false);
});

test('few session keys: the choices take pages, on the Page key if there is one', () => {
  const controls = { ...DEFAULT.controls };
  const slots = C.KEYS.map(k => k.id).filter(id => controls[id].face === 'slot' || controls[id].single === 'assistant.open');
  for (const id of slots.slice(4)) controls[id] = { face: 'blank' };
  const r = rig({ controls });
  r.ask(CHECKS);
  r.press(r.approve);
  assert.deepEqual(r.faces(), ['card', 'option', 'option', 'option']);
  assert.deepEqual([r.page.page(), r.page.pages()], [0, 2]);
  r.press(at(controls, 'page.toggle'));
  assert.deepEqual(r.faces(), ['card', 'option', 'other', 'blank']);
  assert.equal(r.show(r.slots[1]).letter, 'D');
  r.press(at(controls, 'page.toggle'));
  assert.equal(r.page.page(), 0);

  const noPage = { ...controls, [at(controls, 'page.toggle')]: { face: 'blank' } };
  const n = rig({ controls: noPage });
  n.ask(CHECKS);
  n.press(n.approve);
  assert.deepEqual(n.faces(), ['card', 'option', 'option', 'page']);
  n.press(n.slots[3]);
  assert.deepEqual(n.faces(), ['card', 'option', 'option', 'page']);
  n.press(n.slots[3]);
  assert.deepEqual(n.faces(), ['card', 'other', 'blank', 'page']);
});

test('with next to no session keys the choices never cover Answer, Skip or Page', () => {
  const controls = Object.fromEntries(Object.entries(DEFAULT.controls).map(([id, b]) => [id, b.face === 'slot' || b.single === 'assistant.open' ? { face: 'blank' } : b]));
  const r = rig({ controls });
  r.ask(CHECKS);
  r.press(r.approve);
  assert.equal(r.bind(r.approve).face, 'question.send');
  assert.equal(r.bind(r.reject).face, 'question.skip');
  assert.equal(r.bind(at(controls, 'page.toggle')).face, 'question.page');
  assert.equal(C.KEYS.filter(k => r.bind(k.id).face === 'question.option').length, 4);
});

test('the knob reads the question and each choice in full, and never picks', () => {
  const long = { ...DB, question: 'The old table has 40 million rows and is written to all day. How should the new column be filled in so that nothing stops?' };
  const r = rig();
  r.ask(long);
  r.press(r.approve);
  const card = () => r.show(r.slots[0]);
  assert.equal(card().label, 'Database');
  let text = '';
  const seen = [];
  for (let i = 0; i < 20; i++) {
    if (card().label === 'Database') text += ` ${card().lines.join(' ')}`;
    if (seen.at(-1) !== r.page.strip().label) seen.push(r.page.strip().label);
    assert.ok(card().lines.length <= 4 && card().lines.every(l => l.length <= 14));
    r.press('knob', 'right');
    if (i < 1) assert.equal(card().label, 'Database'); // the rest of the question comes before the choices
  }
  assert.equal(text.trim().replace(/…/g, ''), long.question.replace(/…/g, ''));
  assert.deepEqual(seen, ['Q', 'A', 'B', 'C']);
  assert.equal(card().label, 'C in full');
  assert.equal(r.show(r.option('DynamoDB')).reading, true);
  assert.deepEqual(r.sent, []);
  r.press('knob', 'left');
  assert.equal(r.page.strip().label, 'B');
  r.press(r.option('Postgres')); // reading one choice does not change what another key does
  r.press(r.approve);
  assert.equal(r.sent[0][1][long.question], 'Postgres (Recommended)');
});

test('opened over another page, the choices are on top and none of its keys act', () => {
  const controls = DEFAULT.controls;
  const under = { [at(controls, 'new')]: { face: 'chat', single: 'under.chat' }, [at(controls, 'page.toggle')]: { face: 'page', single: 'under.next' }, key1: { face: 'back', single: 'under.back' } };
  const page = createQuestionPage({ base: id => under[id] || controls[id] || {}, controls: () => controls });
  page.update({ session: 'a', questions: [DB] });
  assert.deepEqual(page.bind('key1'), under.key1);
  const approve = page.bind(at(controls, 'approve'));
  page.perform({ ok() {}, repaintAll() {} }, 'question.open', { ...approve, index: 0 });
  for (const c of C.PRESSABLE) for (const g of C.GESTURES.concat(C.TURNS)) assert.doesNotMatch(page.bind(c.id)[g] || '', /^under/, c.id);
  assert.equal(page.bind(at(controls, 'page.toggle')).single, 'question.page');
});

// The pad answers within 200 ms whatever Claude asks. The hook lets through up to 60,000 characters.
test('a very long choice does not hold up the pad', () => {
  const R = require('../src/render');
  for (const label of [`x${' '.repeat(59000)}y`, 'word '.repeat(11800), 'x'.repeat(59000), `${' ('.repeat(29000)}`]) {
    const r = rig();
    r.ask({ question: 'Which?', header: '', multiSelect: false, options: [{ label, description: '' }, { label: 'That', description: '' }] });
    const t = performance.now();
    r.press(r.approve);
    r.press('knob', 'right');
    for (const c of C.PRESSABLE) { const b = r.bind(c.id); R.questionFace(b, r.page.show(b)); }
    r.page.strip();
    const ms = performance.now() - t;
    assert.ok(ms < 150, `${Math.round(ms)} ms for ${JSON.stringify(label.slice(0, 6))}`);
  }
});

test('the recommended choice is known by the end of its label, however it is spaced', () => {
  const r = rig();
  r.ask({ ...DB, options: [{ label: 'One(recommended) ', description: '' }, { label: 'Two  (Recommended)', description: '' }, { label: '(Recommended)', description: '' }, { label: 'Three (recommended) not', description: '' }] });
  r.press(r.approve);
  assert.deepEqual(r.slots.slice(1, 5).map(id => r.show(id)).map(v => [v.label, v.star]), [['One', true], ['Two', true], ['(Recommended)', true], ['Three (recommended) not', false]]);
});
