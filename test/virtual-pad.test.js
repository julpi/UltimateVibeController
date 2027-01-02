// The deck's side of the virtual pad's window: presses in, faces out, and whose the keyboard is.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createVirtualPad, page } = require('../src/virtual-pad');

const tick = () => new Promise(r => setImmediate(() => setImmediate(r)));
function setup({ full = false, ...rest } = {}) {
  const out = [];
  const events = [];
  const timers = [];
  const pad = createVirtualPad({
    send: m => { out.push(m); return !full; },
    texts: () => ({ title: 'Virtual Pad' }),
    ...rest,
    timers: { setTimeout: (f, ms) => { const t = { f, ms }; timers.push(t); return t; }, clearTimeout: t => { if (timers.includes(t)) timers.splice(timers.indexOf(t), 1); } },
  });
  for (const e of ['down', 'up', 'knob', 'knobPress', 'knobRelease', 'gesture', 'gestureEnd', 'open']) pad.on(e, (...a) => events.push([e, ...a]));
  const run = ms => { const t = timers.find(x => x.ms === ms); timers.splice(timers.indexOf(t), 1); t.f(); };
  return { pad, out, events, run, timers };
}

test('opened, it gets its texts and asks for the faces', async () => {
  const { pad, out, events } = setup();
  assert.equal(pad.isOpen(), false);
  pad.show(0, '<svg/>');
  pad.receive({ op: 'open' });
  assert.equal(pad.isOpen(), true);
  assert.deepEqual(events, [['open']]);
  assert.deepEqual(out, [{ op: 'texts', texts: { title: 'Virtual Pad' } }]);
});

test('faces go out together, each only when it changed', async () => {
  const { pad, out } = setup();
  pad.receive({ op: 'open' });
  out.length = 0;
  pad.show(0, 'a');
  pad.show(0, 'b');
  pad.show('strip:2', 'c');
  await tick();
  assert.deepEqual(out, [{ op: 'screens', screens: { key1: 'b', strip3: 'c' } }]);
  pad.show(0, 'b');
  await tick();
  assert.equal(out.length, 1);
  // The window was loaded anew: it has nothing.
  pad.receive({ op: 'open' });
  pad.show(0, 'b');
  await tick();
  assert.deepEqual(out.at(-1), { op: 'screens', screens: { key1: 'b' } });
});

test('while the window has not taken the last faces, only the newest wait', async () => {
  const { pad, out } = setup({ full: true });
  pad.receive({ op: 'open' });
  pad.drained();
  out.length = 0;
  pad.show(0, 'a');
  await tick();
  pad.show(0, 'b');
  await tick();
  pad.show(0, 'c');
  await tick();
  assert.equal(out.length, 1);
  pad.drained();
  await tick();
  assert.deepEqual(out.at(-1), { op: 'screens', screens: { key1: 'c' } });
  assert.equal(out.length, 2);
});

test('presses and turns are the events of a real pad', () => {
  const { pad, events } = setup();
  pad.receive({ op: 'open' });
  events.length = 0;
  for (const control of ['key8', 'round2', 'knob']) { pad.receive({ op: 'down', control }); pad.receive({ op: 'up', control }); }
  pad.receive({ op: 'turn', by: -2 });
  assert.deepEqual(events, [
    ['down', 'key', 7], ['up', 'key', 7, false], ['down', 'round', 1], ['up', 'round', 1, false],
    ['knobPress'], ['knobRelease', false], ['knob', -1], ['knob', -1],
  ]);
});

test('a press with a modifier that is still held is told at once, and ends once', () => {
  const { pad, events } = setup();
  pad.receive({ op: 'open' });
  events.length = 0;
  pad.receive({ op: 'press', control: 'key8', as: 'long' });
  pad.receive({ op: 'press', control: 'key9', as: 'long', wait: 1 });
  pad.receive({ op: 'press', control: 'knob', as: 'triple', wait: 2 });
  for (const m of [{ wait: 1, on: true }, { wait: 1, on: true }, { wait: 2, on: false }, { wait: 7, on: true }, {}]) pad.receive({ op: 'pressed', ...m });
  assert.deepEqual(events.map(([e, c, ...rest]) => [e, c.id || c, ...rest]), [
    ['gesture', 'key8', 'long'], ['gesture', 'key9', 'long', 1], ['gesture', 'knob', 'triple', 2], ['gestureEnd', 1, true], ['gestureEnd', 2, false],
  ]);
  for (const end of [() => pad.setEditing(true), () => { pad.setEditing(false); pad.receive({ op: 'press', control: 'key9', as: 'long', wait: 4 }); pad.receive({ op: 'close' }); }]) {
    pad.receive({ op: 'press', control: 'key9', as: 'long', wait: 3 });
    end();
    assert.deepEqual(events.at(-1).slice(0, 1).concat(events.at(-1)[2]), ['gestureEnd', false]);
    pad.receive({ op: 'pressed', wait: 3, on: true });
    assert.equal(events.at(-1)[2], false);
  }
});

test('nonsense from the window does nothing', () => {
  const { pad, events } = setup();
  pad.receive({ op: 'down', control: 'key1' }); // closed
  pad.receive({ op: 'open' });
  events.length = 0;
  for (const m of [null, {}, { op: 'x' }, { op: 'down', control: 'key99' }, { op: 'down', control: 'strip1' }, { op: 'down' }, { op: 'up', control: 'key1' }, { op: 'turn', by: 'x' }, { op: 'turn', by: 1e9 }, { op: 'down', control: 'constructor' }]) pad.receive(m);
  assert.ok(events.length <= 10 && events.every(e => e[0] === 'knob'), JSON.stringify(events));
  events.length = 0;
  pad.receive({ op: 'down', control: 'key1' });
  pad.receive({ op: 'down', control: 'key1' }); // once, like a held key
  assert.equal(events.length, 1);
});

test('a control still down when the window goes away is let go without acting', () => {
  for (const end of [p => p.receive({ op: 'close' }), p => p.closed(), p => p.receive({ op: 'open' })]) {
    const { pad, events } = setup();
    pad.receive({ op: 'open' });
    pad.receive({ op: 'down', control: 'round1' });
    pad.receive({ op: 'down', control: 'knob' });
    events.length = 0;
    end(pad);
    assert.deepEqual(events.slice(0, 2), [['up', 'round', 0, true], ['knobRelease', true]]);
  }
  const { pad, events } = setup();
  pad.receive({ op: 'open' });
  pad.receive({ op: 'down', control: 'key3' });
  pad.receive({ op: 'cancel', control: 'key3' });
  assert.deepEqual(events.at(-1), ['up', 'key', 2, true]);
});

test('keys go to an app at once unless the pad has the keyboard', () => {
  const { pad, out } = setup();
  const typed = [];
  pad.beforeTyping(() => typed.push(1));
  pad.receive({ op: 'open' });
  pad.beforeTyping(() => typed.push(2));
  assert.deepEqual(typed, [1, 2]);
  assert.ok(!out.some(m => m.op === 'giveBack'));
});

test('a pad with the keyboard gives it back first, and what is typed keeps its order', () => {
  const { pad, out, run } = setup();
  const typed = [];
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.beforeTyping(() => typed.push(1));
  pad.beforeTyping(() => typed.push(2));
  assert.deepEqual(typed, []);
  assert.equal(out.filter(m => m.op === 'giveBack').length, 1);
  pad.receive({ op: 'keyboard', on: false });
  pad.beforeTyping(() => typed.push(3));
  assert.deepEqual(typed, []); // Claude ignores its shortcuts just after its window gets the keyboard
  run(500);
  assert.deepEqual(typed, [1, 2, 3]);
  pad.beforeTyping(() => typed.push(4));
  assert.equal(typed.length, 4);
});

test('once it is typed, the window gets the keyboard back', () => {
  const ends = [];
  let dictating = true;
  const { pad, out, run } = setup({ finished: then => ends.push(then), keep: () => dictating });
  const back = () => out.filter(m => m.op === 'takeBack');
  const typed = app => () => pad.typed(app);
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.receive({ op: 'down', control: 'key10' });
  pad.beforeTyping(typed('Claude'));
  pad.receive({ op: 'keyboard', on: false });
  run(500);
  pad.beforeTyping(typed('Codex')); // the app has the keyboard: at once
  assert.deepEqual(back(), []);
  for (const e of ends.splice(0)) e(true);
  run(120);
  assert.deepEqual(back(), [], 'not while you dictate');
  dictating = false;
  run(400);
  assert.deepEqual(back(), [{ op: 'takeBack', app: 'Codex' }]);
  // A press right now waits, as the window may have it already.
  const got = [];
  pad.beforeTyping(() => got.push('typed'));
  assert.equal(out.at(-1).op, 'giveBack');
  pad.receive({ op: 'keyboard', on: true }); // the answer to takeBack
  pad.receive({ op: 'keyboard', on: false });
  run(500);
  assert.deepEqual(got, ['typed']);
});

test('what may not be typed yet keeps the keyboard with the app, for good', () => {
  const ends = [];
  const { pad, out, run, timers } = setup({ finished: then => ends.push(then) });
  const back = () => out.filter(m => m.op === 'takeBack').length;
  const loan = () => { pad.receive({ op: 'keyboard', on: true }); pad.receive({ op: 'down', control: 'key10' }); pad.receive({ op: 'up', control: 'key10' }); pad.beforeTyping(() => pad.typed('Claude')); pad.receive({ op: 'keyboard', on: false }); run(500); };
  pad.receive({ op: 'open' });
  const typing = () => out.filter(m => m.op === 'typing').map(m => m.on);
  loan();
  assert.equal(timers.length, 0);
  assert.equal(back(), 0, 'nobody said that it is typed');
  for (const e of ends.splice(0)) { e(false); e(false); } // the helper ended, or took too long
  assert.deepEqual(timers.map(t => t.ms), [5000]);
  run(5000);
  assert.deepEqual(typing(), [true], 'the window stays without it until that is known');
  ends.pop()(true);
  assert.deepEqual(typing(), [true, false]);
  assert.equal(timers.length, 0);
  assert.equal(back(), 0);
  loan();
  for (const e of ends.splice(0)) e(true);
  run(120);
  assert.equal(back(), 1);
});

test('the window is told while the deck types, whoever has the keyboard', () => {
  const ends = [];
  const { pad, out } = setup({ finished: then => ends.push(then) });
  const typing = () => out.filter(m => m.op === 'typing').map(m => m.on);
  pad.typed('Claude');
  assert.equal(ends.length, 0, 'no window');
  pad.receive({ op: 'open' });
  pad.typed('Claude');
  pad.typed('Claude');
  ends[0](true);
  assert.deepEqual(typing(), [true]);
  ends[1](true);
  assert.deepEqual(typing(), [true, false]);
  pad.typed('Claude');
  pad.receive({ op: 'close' });
  pad.receive({ op: 'open' });
  ends[2](true);
  assert.deepEqual(typing(), [true, false, true]);
});

test('a press that is refused gets the window its keyboard back too', () => {
  const { pad, out, run } = setup();
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.receive({ op: 'down', control: 'key8' });
  pad.giveBack();
  pad.receive({ op: 'keyboard', on: false });
  run(120);
  assert.equal(out.at(-1).op, 'takeBack');
});

test('a press on another pad gives the keyboard to the app for good, so that the next one need not wait', () => {
  const { pad, out, run } = setup();
  const got = [];
  const type = () => pad.beforeTyping(() => { got.push('typed'); pad.typed('Claude'); });
  const loan = () => { pad.receive({ op: 'keyboard', on: true }); type(); pad.receive({ op: 'keyboard', on: false }); run(500); run(120); };
  const back = () => out.filter(m => m.op === 'takeBack').length;
  pad.receive({ op: 'open' });
  pad.receive({ op: 'down', control: 'key10' });
  pad.elsewhere();
  loan();
  assert.equal(back(), 0);
  type();
  assert.deepEqual(got, ['typed', 'typed'], 'at once');
  pad.receive({ op: 'down', control: 'key11' });
  loan();
  assert.equal(back(), 1, 'a press in the window');
  pad.elsewhere();
  pad.receive({ op: 'turn', by: 1 });
  loan();
  assert.equal(back(), 2);
});

test('a keyboard you gave away yourself stays away', () => {
  const { pad, out, timers } = setup();
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.receive({ op: 'keyboard', on: false });
  pad.beforeTyping(() => pad.typed('Claude'));
  assert.equal(timers.length, 0);
  assert.ok(!out.some(m => ['giveBack', 'takeBack'].includes(m.op)));
});

test('a keyboard not given back in time: nothing is typed, and the deck is told', () => {
  const { pad, run } = setup();
  const got = [];
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.beforeTyping(() => got.push('typed'), () => got.push('refused'));
  run(200);
  run(10);
  assert.deepEqual(got, ['refused']);
  // The window goes away meanwhile: the keyboard is the app's again.
  pad.beforeTyping(() => got.push('typed'));
  pad.closed();
  run(500);
  assert.deepEqual(got, ['refused', 'typed']);
});

test('a deck that was busy, as when it draws a whole page, still reads the answer that came meanwhile', () => {
  const { pad, run } = setup();
  const got = [];
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.beforeTyping(() => got.push('typed'), () => got.push('refused'));
  run(200);
  pad.receive({ op: 'keyboard', on: false });
  run(500);
  assert.deepEqual(got, ['typed']);
});

test('the window takes the keyboard again before the keys went out: they are refused at once', () => {
  const { pad, timers } = setup();
  const got = [];
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  pad.beforeTyping(() => got.push('typed'), () => got.push('refused'));
  pad.receive({ op: 'keyboard', on: false });
  pad.receive({ op: 'keyboard', on: true });
  assert.deepEqual(got, ['refused']);
  assert.equal(timers.length, 0);
});

test('before the keys go out, the deck reads the apps again; what comes meanwhile waits its turn', async () => {
  let done;
  const { pad, run } = setup({ fresh: () => new Promise(r => { done = r; }) });
  const got = [];
  const press = n => pad.beforeTyping(() => got.push(`typed ${n}`), () => got.push(`refused ${n}`));
  pad.receive({ op: 'open' });
  pad.receive({ op: 'keyboard', on: true });
  press(1);
  pad.receive({ op: 'keyboard', on: false });
  run(500);
  press(2);
  await tick();
  assert.deepEqual(got, []);
  done();
  await tick();
  assert.deepEqual(got, ['typed 1', 'typed 2']);
  // The window takes the keyboard while the deck is reading.
  pad.receive({ op: 'keyboard', on: true });
  press(3);
  pad.receive({ op: 'keyboard', on: false });
  run(500);
  pad.receive({ op: 'keyboard', on: true });
  done();
  await tick();
  assert.deepEqual(got.slice(2), ['refused 3']);
});

test('the page is one file that loads nothing', () => {
  const html = page();
  assert.match(html, /^<!doctype html>/i);
  assert.doesNotMatch(html, /<(script|link|img)[^>]+(src|href)=/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /__\w+__/); // a blank left unfilled
});
