// The virtual pad: a window that shows the pad and is used with the mouse and the keyboard. To the
// deck it is one more pad (the events of device.js), beside the real one or without it; both show the
// same and do the same.
//
// The window is a page (page/), drawn by the menu bar helper on a Mac (DeckMenu.swift) and by a browser
// in the simulator. Either way the two sides talk in small messages:
//
//   window to deck   { op: 'open' }                  it is up, and shows nothing yet
//                    { op: 'close' }
//                    { op: 'down' | 'up' | 'cancel', control }   cancel: let go without acting
//                    { op: 'press', control, as }    a whole 'long', 'double' or 'triple' press at once
//                    { op: 'press', control, as, wait }   the same while its modifier is still held: it runs, or
//                    { op: 'pressed', wait, on }     not, when this comes with the same number
//                    { op: 'help', on }              whether it shows what the buttons do
//                    { op: 'turn', by }              the knob, in detents
//                    { op: 'keyboard', on }          whether it has the Mac's keyboard
//                    { op: 'edit', ... }             edit mode, as in editor.js
//   deck to window   { op: 'texts', texts }
//                    { op: 'screens', screens: { key1: '<svg …>' } }   the ones that changed
//                    { op: 'help', rows }            as in help.js, whenever it changes
//                    { op: 'giveBack' }              the keyboard, to the app in front: a loan
//                    { op: 'typing', on }            whether the deck is typing in the app
//                    { op: 'takeBack', app }         what the deck had to type is typed. `app`: who got it. The
//                                                    window says 'keyboard' on, or off when you have gone elsewhere
const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');
const C = require('../controls');
const { WIDTH, HEIGHT, PLACES, padSvg } = require('./drawing');

// The window answers in a few ms. One that does not: the press is refused while you still look at it.
const GIVE_BACK_MS = 200;
const UNREAD_MS = 10;
// Claude takes no shortcuts for a moment after its window gets the keyboard (sendkeys-mac.js).
const SETTLE_MS = 500;
// Nothing more to type for this long: the loan is over. And how often it looks while it may not end.
const QUIET_MS = 120;
const LATER_MS = 400;
const AGAIN_MS = 5000; // until it asks anew whether all is typed, when nobody could tell
const MOST_DETENTS = 10; // in one message
const AS = ['double', 'triple', 'long'];

const targetId = target => (typeof target === 'number' ? `key${target + 1}` : `strip${Number(target.slice('strip:'.length)) + 1}`);
const pressable = id => C.PRESSABLE.find(c => c.id === id) || null;

// send(message): false when the window has not taken what it was sent before; then call drained()
// once it has. texts(): the window's words, in the language in force. fresh(): reads the apps again,
// before keys that waited go out. finished(then): then(true) once all the deck gave out to be typed is
// typed, then(false) when nobody can tell.
// keep(): the app needs the keyboard a while longer, as it does while you dictate.
function createVirtualPad({ send, texts, fresh = null, finished = then => then(true), keep = () => false, log = () => {}, timers = globalThis }) {
  const pad = new EventEmitter();
  let open = false;
  let editing = false; // it shows a draft, and its presses press nothing
  let keyboard = false;
  const held = new Map();  // control id -> the control
  const waits = new Set(); // the numbers of presses whose modifier is still held
  const shown = new Map(); // control id -> the face it has, or is about to have
  let next = {};           // faces to send
  let due = false;
  let full = false;

  // ---------- faces ----------
  function flush() {
    due = false;
    if (!open || full || !Object.keys(next).length) return;
    const screens = next;
    next = {};
    full = send({ op: 'screens', screens }) === false;
  }
  function soon() { if (!due) { due = true; setImmediate(flush); } }
  // `target`: a key's index, or "strip:0".
  pad.show = (target, svg) => {
    const id = targetId(target);
    if (!open || editing || shown.get(id) === svg) return;
    shown.set(id, svg);
    next[id] = svg;
    soon();
  };
  // In edit mode the window shows the draft's faces, which come with its own messages. After it,
  // every face is sent anew.
  pad.setEditing = on => {
    if (editing === on) return;
    editing = on;
    letGo();
    shown.clear();
    next = {};
  };
  pad.drained = () => { full = false; soon(); };
  pad.showTexts = () => { if (open) send({ op: 'texts', texts: texts() }); };

  // ---------- presses ----------
  function down(c) {
    if (held.has(c.id)) return;
    held.set(c.id, c);
    if (c.kind === 'knob') pad.emit('knobPress'); else pad.emit('down', c.kind, c.index);
  }
  function up(c, cancelled) {
    if (!held.delete(c.id)) return;
    if (c.kind === 'knob') pad.emit('knobRelease', cancelled); else pad.emit('up', c.kind, c.index, cancelled);
  }
  function pressed(n, on) { if (waits.delete(n)) pad.emit('gestureEnd', n, on); }
  const letGo = () => { for (const c of [...held.values()]) up(c, true); for (const n of [...waits]) pressed(n, false); };

  // ---------- the keyboard ----------
  // What the deck types goes to whatever has the keyboard. If that is the pad's window, it must give
  // the keyboard back to the app first, and takes it again once that is done: the window you are in
  // stays the one you are in.
  let waiting = []; // { type, refuse }, in order
  let timer = null;
  let round = 0;    // goes up when a wait ends, so that a reading begun for it changes nothing any more
  function stopWaiting(how) {
    timers.clearTimeout(timer);
    timer = null;
    round++;
    for (const w of waiting.splice(0)) w[how]();
    pad.typed();
  }
  let asked = false; // it was asked to give the keyboard back
  let lent = null;   // { app } while the app has the keyboard only for what the deck types
  let here = false;  // whether the last press was in the window
  // While the deck types, the window must not get the keyboard, by a click either, and presses nothing
  // with a key that comes all the same.
  let typing = false;
  let last = 0;      // the number of the last thing given out to be typed
  let ending = null; // what comes after it
  function wait(ms, then) { timers.clearTimeout(ending); ending = timers.setTimeout(then, ms); }
  // The deck has given something out to be typed, or to be opened, in `app`.
  pad.typed = app => {
    if (!open) return;
    if (lent && app) lent = { app };
    if (!typing) { typing = true; send({ op: 'typing', on: true }); }
    timers.clearTimeout(ending);
    untilTyped(++last);
  };
  function untilTyped(mine) {
    let told = false;
    finished(all => {
      if (told || mine !== last) return;
      told = true;
      // Some of it may still come, and has to go to the app: it keeps the keyboard.
      if (!all) { lent = null; wait(AGAIN_MS, () => untilTyped(mine)); return; }
      typing = false;
      send({ op: 'typing', on: false });
      if (lent) wait(QUIET_MS, takeBack);
    });
  }
  function takeBack() {
    if (!lent || waiting.length) return;
    if (keep()) { wait(LATER_MS, takeBack); return; }
    const { app } = lent;
    lent = null;
    if (!here) return;
    keyboard = true; // from here on keys would go to the window; it says so if they do not
    send({ op: 'takeBack', app });
  }
  // A press on another pad. You are not at the window then, so what that press types leaves the keyboard
  // with the app, and what the next one types goes there without a wait.
  pad.elsewhere = () => { here = false; };
  // You are to type in the app now: it keeps the keyboard it was lent.
  pad.stayInApp = () => { lent = null; };
  function settled() {
    if (!fresh) { stopWaiting('type'); return; }
    const mine = round;
    const end = how => () => { if (round === mine) stopWaiting(how); };
    fresh().then(end('type'), end('refuse'));
  }
  function after(ms, then) {
    timers.clearTimeout(timer);
    timer = timers.setTimeout(then, ms);
  }
  // Whether keys typed now would have to wait.
  pad.holdsKeys = () => keyboard || waiting.length > 0;
  pad.waiting = () => waiting.length > 0;
  pad.giveBack = () => { if (keyboard && !waiting.length) { asked = true; send({ op: 'giveBack' }); } };
  // `type` runs at once when it can, `refuse` when the window keeps the keyboard.
  pad.beforeTyping = (type, refuse = () => {}) => {
    if (!pad.holdsKeys()) { type(); return; }
    pad.giveBack();
    waiting.push({ type, refuse });
    if (waiting.length > 1) return;
    // A deck that was busy meanwhile may have the answer before it, unread: that one comes first.
    after(GIVE_BACK_MS, () => after(UNREAD_MS, () => stopWaiting('refuse')));
  };
  function setKeyboard(on) {
    if (keyboard === on) return;
    keyboard = on;
    const loan = asked && !on;
    asked = false;
    lent = loan ? { app: null } : null;
    if (!waiting.length) { if (loan) pad.typed(); return; }
    if (on) stopWaiting('refuse'); // taken again: the keys would go to the window
    else after(SETTLE_MS, settled);
  }

  // ---------- the window ----------
  pad.isOpen = () => open;
  pad.send = m => { if (open) send(m); };
  // It is gone, or it never said goodbye.
  pad.closed = () => {
    if (!open) return;
    letGo();
    open = false;
    editing = false;
    full = false;
    shown.clear();
    next = {};
    setKeyboard(false);
    lent = null;
    typing = false;
    last++;
    timers.clearTimeout(ending);
    log('virtual pad closed');
    pad.emit('closed');
  };
  pad.receive = m => {
    const op = m && m.op;
    if (op === 'open') {
      pad.closed(); // loaded anew
      open = true;
      log('virtual pad opened');
      pad.showTexts();
      pad.emit('open');
      return;
    }
    if (!open) return;
    if (op === 'close') pad.closed();
    else if (op === 'keyboard') setKeyboard(m.on === true);
    else if (op === 'edit') pad.emit('edit', m);
    else if (op === 'help') pad.emit('help', m.on === true);
    else if (editing) return;
    else if (op === 'pressed') pressed(m.wait, m.on === true);
    else if (op === 'turn') {
      here = true;
      const by = Math.max(-MOST_DETENTS, Math.min(MOST_DETENTS, Math.trunc(Number(m.by)) || 0));
      for (let i = 0; i < Math.abs(by); i++) pad.emit('knob', Math.sign(by));
    } else {
      const c = pressable(m && m.control);
      if (!c) return;
      here = true;
      if (op === 'press') {
        if (!AS.includes(m.as)) return;
        if (!Number.isInteger(m.wait)) pad.emit('gesture', c, m.as);
        else if (!waits.has(m.wait)) { waits.add(m.wait); pad.emit('gesture', c, m.as, m.wait); }
      }
      else if (op === 'down') down(c);
      else if (op === 'up' || op === 'cancel') up(c, op === 'cancel');
    }
  };
  return pad;
}

// Which key of the keyboard is which control, by where it is on the keyboard (KeyboardEvent.code), so
// that it is the same with every language's letters. `mac`: its number on a Mac.
const KEYBOARD = {
  Digit1: ['key1', 18], Digit2: ['key2', 19], Digit3: ['key3', 20], Digit4: ['key4', 21], Digit5: ['key5', 23], Digit6: ['key6', 22],
  KeyQ: ['key7', 12], KeyW: ['key8', 13], KeyE: ['key9', 14],
  KeyA: ['key10', 0], KeyS: ['key11', 1], KeyD: ['key12', 2],
  KeyZ: ['key13', 6], KeyX: ['key14', 7], KeyC: ['key15', 8],
  KeyR: ['round1', 15], KeyT: ['round2', 17], KeyY: ['knob', 16],
};

// The window's page, whole in one file: it loads nothing, and in the app it can reach nothing.
// `connect`: in a browser, where it talks to the simulator it came from.
function page({ connect = false } = {}) {
  const read = f => fs.readFileSync(path.join(__dirname, 'page', f), 'utf8');
  const percent = p => ({ left: 100 * p.x / WIDTH, top: 100 * p.y / HEIGHT, width: 100 * p.size / WIDTH, height: 100 * p.size / HEIGHT });
  const controls = Object.entries(PLACES).map(([id, p]) => ({ id, kind: p.kind, at: percent(p), face: p.face && percent(p.face) }));
  const fill = {
    __CSP__: `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'${connect ? "; connect-src 'self'" : ''}`,
    __CSS__: read('pad.css') + read('edit.css') + read('help.css'),
    __CASE__: padSvg(),
    __DATA__: JSON.stringify({ controls, keyboard: KEYBOARD, ratio: WIDTH / HEIGHT }),
    __JS__: read('edit.js') + read('help.js') + read('pad.js'),
  };
  return read('pad.html').replace(/__(CSP|CSS|CASE|DATA|JS)__/g, m => fill[m]);
}

module.exports = { createVirtualPad, page, KEYBOARD };
