// The virtual pad's window. It knows where the controls are and what the mouse and the keyboard do to
// them; what they mean, and every picture and word, comes from the deck (../index.js has the messages).
/* global DATA, EventSource, webkit */
(() => {
  const root = document.getElementById('pad');
  const app = window.webkit && webkit.messageHandlers && webkit.messageHandlers.pad;
  document.documentElement.classList.toggle('app', !!app);
  let keyboard = false; // the window has the focus, so the keys are the pad's
  let giving = false; // the keyboard is on its way to the app
  let lent = false; // it was given to the app for what the deck types, which it has not begun yet
  let typing = false; // the deck types in the app
  let gone = false; // in a browser: you went to another window
  let edit = null; // edit mode (edit.js)
  let help = null; // the "?" (help.js)
  let held = new Map(); // control id -> 'mouse' or the code of a key

  // The menu bar helper keeps some messages for itself: keyboard, drag and watch. In a browser the
  // page answers those on its own.
  const post = m => (app ? app.postMessage(m) : browser(m));
  let taking = false; // it asked for the keyboard again after that
  let sure = Date.now() + 500; // since then, when keys count as meant for the pad
  let line = Promise.resolve(); // one after the other, or an end could overtake its beginning
  function browser(m) {
    if (['drag', 'watch', 'shape', 'choose'].includes(m.op)) return;
    line = line.then(() => fetch('to', { method: 'POST', body: JSON.stringify(m) })).catch(() => {});
    if (m.op === 'keyboard') receive({ op: m.op, on: m.on });
  }

  // ---------- presses ----------
  const buttons = {};
  function down(id, by) {
    if (held.has(id)) return;
    held.set(id, by);
    buttons[id].classList.add('down');
    post({ op: 'down', control: id });
  }
  function up(id, op = 'up') {
    if (!held.delete(id)) return;
    buttons[id].classList.remove('down');
    post({ op, control: id });
  }
  // With a modifier a press is a long, a double or a triple one, at once. Command and Control are left
  // to the system.
  const asOf = e => (e.metaKey || e.ctrlKey ? null : e.altKey ? (e.shiftKey ? 'triple' : 'double') : e.shiftKey ? 'long' : null);
  function press(id, as) {
    post({ op: 'press', control: id, as });
    buttons[id].classList.add('down');
    setTimeout(() => { if (!held.has(id)) buttons[id].classList.remove('down'); }, 200);
  }
  let angle = 0;
  function turn(by) {
    if (!by) return;
    angle += by * 20;
    buttons.knob.style.setProperty('--turn', `${angle}deg`);
    post({ op: 'turn', by });
  }

  const add = (parent, tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; parent.append(e); return e; };
  // In units of the drawing, not of the window, which is wider while it shows something beside the pad.
  const ACROSS = { left: 624, width: 624, top: 1234, height: 1234 };
  const place = (e, at) => { for (const k of Object.keys(at)) e.style[k] = `calc(${at[k] * ACROSS[k] / 100} * var(--u))`; };
  const faces = {}; // screen id -> its <img>
  const hint = (e, text) => { add(e, 'kbd').textContent = text; };

  for (const c of DATA.controls) {
    if (c.kind !== 'strip') {
      const b = add(root, 'button', c.kind);
      b.id = c.id;
      place(b, c.at);
      buttons[c.id] = b;
      if (c.kind === 'knob') knob(b);
      else {
        b.addEventListener('pointerdown', e => {
          if (e.button !== 0) return;
          if (asOf(e)) { press(c.id, asOf(e)); return; }
          b.setPointerCapture(e.pointerId);
          down(c.id, 'mouse');
        });
        b.addEventListener('pointerup', () => up(c.id));
        b.addEventListener('pointercancel', () => up(c.id, 'cancel'));
      }
      b.addEventListener('pointerenter', () => help.point(c.id));
      // Pressed by a screen reader: a click with no finger behind it.
      b.addEventListener('click', e => { if (e.detail === 0 && !held.has(c.id)) { down(c.id, 'click'); up(c.id); } });
    }
    if (c.face) {
      faces[c.id] = add(root, 'img', `screen ${c.kind}`);
      faces[c.id].alt = '';
      faces[c.id].draggable = false;
      place(faces[c.id], c.face);
    }
  }
  for (const [code, [id]] of Object.entries(DATA.keyboard)) hint(buttons[id], code.replace(/^(Key|Digit)/, ''));

  // The knob: a click presses it, dragging around it turns it, and so does the wheel over it.
  function knob(b) {
    add(b, 'i');
    let from = null; // { x, y, angle, timer } while the mouse is down
    const at = e => { const r = b.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180 / Math.PI; };
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (asOf(e)) { press('knob', asOf(e)); return; }
      b.setPointerCapture(e.pointerId);
      // A moment to see whether it is a press or the start of a turn.
      from = { x: e.clientX, y: e.clientY, angle: at(e), turned: false, timer: setTimeout(() => down('knob', 'mouse'), 120) };
    });
    b.addEventListener('pointermove', e => {
      if (!from || held.has('knob')) return;
      if (!from.turned && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
      clearTimeout(from.timer);
      from.turned = true;
      b.classList.add('turning');
      let d = at(e) - from.angle;
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      const n = Math.trunc(d / 20);
      if (n) { from.angle += n * 20; turn(n); }
    });
    const end = op => {
      if (!from) return;
      clearTimeout(from.timer);
      if (!from.turned) { if (op === 'up') down('knob', 'mouse'); up('knob', op); }
      from = null;
      b.classList.remove('turning');
    };
    b.addEventListener('pointerup', () => end('up'));
    b.addEventListener('pointercancel', () => end('cancel'));
    // A wheel's click is a detent; a trackpad's glide is one for every 40 points.
    let rolled = 0;
    let last = 0;
    b.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.timeStamp - last > 250) rolled = 0;
      last = e.timeStamp;
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? -e.deltaY : e.deltaX;
      rolled += e.deltaMode ? d * 40 : d;
      const n = Math.trunc(rolled / 40);
      if (n) { rolled -= n * 40; turn(Math.max(-3, Math.min(3, n))); }
    }, { passive: false });
  }
  const arrow = (id, by, d) => {
    const b = add(root, 'button', 'turn');
    b.id = id;
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
    hint(b, by < 0 ? '←' : '→');
    b.addEventListener('click', () => turn(by));
    buttons[id] = b;
  };
  arrow('left', -1, 'M14.5 5 7.5 12l7 7');
  arrow('right', 1, 'M9.5 5l7 7-7 7');

  // ---------- what is at the bottom ----------
  const bar = add(root, 'div');
  bar.id = 'bar';
  const start = add(bar, 'button');
  start.id = 'edit';
  start.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-5L16.5 3.5a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3L9 19z"/></svg>';
  const editText = add(start, 'span');
  start.addEventListener('click', () => post({ op: 'edit', do: 'start' }));
  const query = add(bar, 'button');
  query.id = 'ask';
  query.textContent = '?';
  query.addEventListener('click', () => help.show(!help.on()));
  help = createHelp({ root, post, add, shape: width => post({ op: 'shape', width, height: 1234 }) });
  edit = createEdit({ root, post, add, place, faces, app: !!app });

  // ---------- the keyboard ----------
  // The window gets the focus by a click, as any other. But a click on a button of the pad leaves it
  // to the app you work in: what the button types gets there without a wait, and you go on writing.
  addEventListener('pointerdown', e => {
    if (keyboard || giving || lent || typing) return; // what the deck types would come here
    if (app && !edit.on() && [...Object.values(buttons), close].some(b => b.contains(e.target))) return;
    post({ op: 'keyboard', on: true });
  }, true);
  // In a browser the page has it or not, as the browser says.
  if (!app) {
    addEventListener('focus', () => { gone = false; if (!keyboard && !typing) post({ op: 'keyboard', on: true }); });
    addEventListener('blur', () => { gone = true; if (keyboard) post({ op: 'keyboard', on: false }); });
  }

  const PAUSE_MS = 500;
  const ARROWS = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
  const focused = () => Object.keys(buttons).find(id => buttons[id] === document.activeElement && !buttons[id].classList.contains('turn'));
  addEventListener('keydown', e => {
    if (edit.on() || e.metaKey || e.ctrlKey) return;
    // By what it writes: "?" is on another key in every language.
    if (e.key === '?') { e.preventDefault(); help.show(!help.on()); return; }
    if (help.on() && e.code === 'Escape') { e.preventDefault(); help.show(false); return; }
    if (!keyboard || giving) return;
    // You may just be writing in the app, and the window took the keyboard in the middle of a word. No
    // letter of it is to approve anything: after a loan the pad's keys work again once none came for a moment.
    // Nor is anything that the deck types, should it come here.
    if ((typing || Date.now() < sure) && e.code !== 'Escape') {
      e.preventDefault();
      sure = Date.now() + PAUSE_MS;
      const id = (DATA.keyboard[e.code] || [])[0];
      if (id && !e.repeat) { buttons[id].classList.add('refused'); setTimeout(() => buttons[id].classList.remove('refused'), 300); }
      return;
    }
    if (e.code === 'Escape') { e.preventDefault(); post({ op: 'keyboard', on: false }); return; }
    if (ARROWS[e.code]) { e.preventDefault(); turn(ARROWS[e.code]); return; }
    const id = (DATA.keyboard[e.code] || [])[0] || (['Space', 'Enter'].includes(e.code) && focused());
    if (!id) return;
    e.preventDefault();
    if (e.repeat) return;
    if (asOf(e)) press(id, asOf(e)); else down(id, e.code);
  });
  addEventListener('keyup', e => {
    for (const [id, by] of [...held]) if (by === e.code) { e.preventDefault(); up(id); }
  });
  // Taken away while a key is down, the press is not finished: it does nothing.
  addEventListener('blur', () => { if (!giving) for (const [id, by] of [...held]) if (by !== 'mouse') up(id, 'cancel'); });

  // The window has no title bar, so its close button is here. In a browser the tab has its own.
  const close = app && add(root, 'button');
  if (close) {
    close.id = 'close';
    close.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>';
    close.addEventListener('click', () => post({ op: 'close' }));
  }

  // The case moves the window.
  document.getElementById('case').addEventListener('pointerdown', e => { if (e.button === 0) post({ op: 'drag' }); });
  addEventListener('contextmenu', e => e.preventDefault());

  // ---------- from the deck ----------
  const showing = {}; // screen id -> the face it is to have
  let texts = {};
  async function show(id, svg) {
    showing[id] = svg;
    // Loaded before it takes the old one's place, so a screen never blinks.
    const next = new Image();
    next.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    try { await next.decode(); } catch { /* shown all the same */ }
    if (showing[id] === svg) faces[id].src = next.src;
  }
  function label() {
    document.title = texts.title || '';
    editText.textContent = texts.editButton || '';
    query.title = (texts.help || {}).title || '';
    query.setAttribute('aria-label', query.title);
    if (close) close.setAttribute('aria-label', texts.close || '');
    for (const [id, b] of Object.entries(buttons)) if ((texts.controls || {})[id]) b.setAttribute('aria-label', texts.controls[id]);
  }
  function receive(m) {
    if (m.op === 'edit') { if (m.on) help.show(false, true); edit.receive(m); }
    else if (m.op === 'help') help.receive(m);
    else if (m.op === 'chosen') edit.chosen(m);
    else if (m.op === 'screens') { for (const [id, svg] of Object.entries(m.screens)) if (faces[id]) show(id, svg); }
    else if (m.op === 'texts') { texts = m.texts; edit.texts(texts); help.texts(texts.help); label(); }
    else if (m.op === 'giveBack') {
      giving = true;
      // The window hears no more keys from here on: the helper says when these are let go.
      for (const [id, by] of held) if (DATA.keyboard[by]) post({ op: 'watch', control: id, key: DATA.keyboard[by][1] });
      lent = true;
      post({ op: 'keyboard', on: false, lent: true });
    } else if (m.op === 'typing') {
      if (typing && !m.on && keyboard) sure = Date.now() + PAUSE_MS;
      typing = m.on;
      lent = false;
    } else if (m.op === 'takeBack') {
      taking = true;
      // Not if you have gone elsewhere since.
      if (!gone) post({ op: 'keyboard', on: true, back: true, app: m.app });
      else post({ op: 'keyboard', on: false });
    } else if (m.op === 'released') up(m.control);
    else if (m.op === 'keyboard') {
      keyboard = m.on;
      giving = false;
      if (m.on) lent = false;
      if (m.on && taking) sure = Date.now() + PAUSE_MS;
      taking = false;
      root.classList.toggle('focused', keyboard);
    }
  }
  window.pad = { receive };
  if (!app) {
    const deck = new EventSource('from');
    deck.onopen = () => { post({ op: 'open' }); if (document.hasFocus()) post({ op: 'keyboard', on: true }); };
    deck.onmessage = e => receive(JSON.parse(e.data));
  } else post({ op: 'open' });
})();
