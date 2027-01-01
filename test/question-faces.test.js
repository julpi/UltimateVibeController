// What the question's keys and strip screens draw.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/render');

const face = (name, show) => R.questionFace({ face: `question.${name}` }, show);
const texts = svg => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]);

test('Answer shows the question, whose it is and how many there are', () => {
  const t = texts(face('answer', { title: 'Set up the API', text: 'Which database?', count: 3 }));
  for (const s of ['Answer', '3', 'Which', 'database?', 'Set up the API']) assert.ok(t.includes(s), `${s} in ${t}`);
  assert.ok(!texts(face('answer', { title: 'T', text: 'Q', count: 1 })).includes('1'));
});

test('round marks for pick one, square boxes for pick many, a check once ticked', () => {
  const o = { letter: 'A', many: false, on: false, star: false, label: 'Lint', description: '', reading: false };
  assert.match(face('option', o), /<circle/);
  assert.doesNotMatch(face('option', { ...o, many: true }), /<circle/);
  assert.ok(texts(face('option', { ...o, many: true })).includes('A'));
  assert.ok(!texts(face('option', { ...o, many: true, on: true })).includes('A'));
  assert.equal(new Set([o, { ...o, star: true }, { ...o, reading: true }, { ...o, on: true }].map(x => face('option', x))).size, 4);
});

test('Other: empty, waiting on your Mac, and with your words', () => {
  assert.ok(texts(face('other', { many: true, text: '', waiting: false })).includes('Other'));
  assert.ok(texts(face('other', { many: true, text: '', waiting: true })).includes('On your Mac'));
  assert.match(texts(face('other', { many: true, text: 'A smoke test', waiting: false })).join(' '), /A smoke/);
});

test('Send, Skip and the question itself', () => {
  assert.ok(texts(face('send', { label: 'Send 2', inactive: false })).includes('SEND 2'));
  assert.ok(texts(face('skip', null)).includes('SKIP'));
  assert.ok(texts(face('card', { label: 'B in full', count: '1/3', lines: ['one', 'two', 'three', 'four'], more: true, back: 'Previous' })).join() === 'B in full,1/3,one,two,three,four,PREVIOUS');
  assert.equal(R.questionFace({ face: 'slot' }, null), null);
});

test('text from Claude cannot break a face', () => {
  const evil = '<b>&"\'';
  for (const svg of [face('answer', { title: evil, text: evil, count: 1 }), face('card', { label: evil, count: '', lines: [evil], more: false, back: 'Sessions' }),
    face('option', { letter: 'A', many: true, on: false, star: true, label: evil, description: evil, reading: false }),
    face('other', { many: false, text: evil, waiting: false })]) {
    assert.ok(!svg.includes('<b>'));
    assert.doesNotThrow(() => R.toPng(svg));
  }
});

test('the strip: the knob reads and Voice is Other, at every width', () => {
  const question = { label: 'B', at: 2, of: 5, other: true };
  const data = { level: 'high', tick: 0, question };
  assert.deepEqual(texts(R.stripWidget('effort', data)[0]), ['READ', 'B']);
  for (const span of [2, 3]) {
    const all = R.stripWidget('effort', data, span);
    assert.equal(all.length, span);
    assert.match(all.join(''), /READ/);
    assert.doesNotMatch(all.join(''), /EFFORT/);
  }
  assert.ok(texts(R.stripWidget('voice', data)[0]).includes('OTHER'));
  assert.match(R.stripWidget('voice', data, 2).join(''), /OTHER/);
  assert.ok(texts(R.stripWidget('voice', { ...data, question: { ...question, other: false } })[0]).every(t => t !== 'VOICE'));
  assert.ok(texts(R.stripWidget('voice', { ...data, question: null })[0]).includes('VOICE'));
});

test("a session's key says it has a question", () => {
  const s = { state: 'input', title: 'T', since: Date.now(), index: 0, linked: true };
  assert.ok(texts(R.slotFace({ ...s, questions: 1 }, 0)).includes('question'));
  assert.ok(texts(R.slotFace({ ...s, questions: 3 }, 0)).includes('3 questions'));
  assert.ok(texts(R.slotFace(s, 0)).includes('needs you'));
});

test('Skip is gray, border and glow, and never the red of Reject', () => {
  const skip = face('skip', null);
  const red = R.KEY_BORDERS.reject;
  assert.ok(R.commandFace('reject', 'Reject').includes(red));
  assert.ok(!skip.includes(red));
  assert.match(skip, new RegExp(`stroke="${R.SKIP_GREY}" stroke-width="6"`));
  assert.match(skip, new RegExp(`stop-color="${R.SKIP_GREY}" stop-opacity="0.5"`)); // it can act, so it glows
});

test('purple while it is about the questions, green only on the Send that sends', () => {
  const { approve: green } = R.KEY_BORDERS;
  const drawn = name => R.ICONS[name];
  const answer = face('answer', { title: 'T', text: 'Q', count: 1 });
  const next = face('send', { label: 'Next', next: true, inactive: false });
  for (const [svg, icon] of [[answer, 'question'], [next, 'forward']]) {
    assert.ok(svg.includes(R.QUESTION_PURPLE) && !svg.includes(green), icon);
    assert.ok(svg.includes(drawn(icon)) && !svg.includes(drawn('approve')), icon);
  }
  const idle = face('send', { label: 'Next', next: true, inactive: true });
  assert.ok(idle.includes(R.QUESTION_PURPLE) && !idle.includes('stop-opacity="0.5"')); // no glow: nothing chosen yet
  const send = face('send', { label: 'Send all', next: false, inactive: false });
  assert.ok(send.includes(green) && send.includes(drawn('approve')) && !send.includes(R.QUESTION_PURPLE));
  const permission = R.askFace('approve', { title: 'T', tool: 'Bash', text: 'ls' });
  assert.ok(permission.includes(green) && permission.includes(drawn('approve')));
});

test('where the question key leads is a chip at the bottom, like the environment on the page key', () => {
  const chip = svg => svg.match(/<rect x="10" y="116" width="(\d+)" height="22" rx="11" fill="[^"]+"\/>/);
  for (const back of ['Previous', 'Sessions']) {
    const v = { label: 'L', count: '2/3', lines: ['one', 'two', 'three', 'four'], back };
    const whole = face('card', { ...v, more: false });
    assert.equal(chip(whole)?.[1], '124', back);
    assert.ok(whole.indexOf(`>${back.toUpperCase()}<`) > whole.indexOf(chip(whole)[0]), back); // drawn on the chip
    // The mark for more text to read keeps its own place beside the chip.
    assert.ok(Number(chip(face('card', { ...v, more: true }))?.[1]) <= 100, back);
  }
});
