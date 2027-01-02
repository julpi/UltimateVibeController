// The "?": what every button does and which key of the keyboard it is, beside the pad, which goes on
// working. The rows come from the deck (../help.js).
/* global DATA */
/* exported createHelp */
function createHelp({ root, post, add, shape }) {
  // As in help.css: the pad alone, with the legend beside it, and with the strip that is left of it.
  const NARROW = 624;
  const WIDE = 1184;
  const FOLDED = 680;
  const box = add(root, 'div');
  box.id = 'help';
  // Folds the legend away: the letters stay on the buttons, and a strip with this button beside them.
  const fold = add(root, 'button');
  fold.id = 'fold';
  fold.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5 7.5 12l7 7"/></svg>';
  let folded = false; // stays so until you unfold it
  fold.addEventListener('click', () => { folded = !folded; root.classList.toggle('folded', on && folded); shape(width()); label(); });
  const width = () => (!on ? NARROW : folded ? FOLDED : WIDE);
  function label() {
    fold.title = (folded ? words.unfold : words.fold) || '';
    fold.setAttribute('aria-label', fold.title);
  }
  let rows = [];
  let words = {};
  let on = false;
  const mac = /Mac/.test(navigator.platform);
  // The keys held down for a press, and the ones that are the press.
  const HELD = { long: ['Shift'], double: [mac ? 'Option' : 'Alt'], triple: [mac ? 'Option' : 'Alt', 'Shift'] };
  const ITSELF = { left: '←', right: '→' };
  const sign = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const SIGNS = { Shift: sign('M12 3.5 3.5 12.5H8V20h8v-7.5h4.5z'), Option: sign('M3.5 6H9l6 12.5h5.5M14.5 6h6') };
  const keyOf = Object.fromEntries(Object.entries(DATA.keyboard).map(([code, [id]]) => [id, code.replace(/^(Key|Digit)/, '')]));

  // A key, drawn as the letters on the pad are.
  function keyIn(e, name) {
    const b = add(e, 'b');
    if (SIGNS[name]) { b.innerHTML = SIGNS[name]; b.setAttribute('aria-label', name); b.setAttribute('role', 'img'); b.title = name; } else b.textContent = name;
  }
  // As in a game's manual: the key to hold, a plus, and the key of each button it works on.
  function pressIn(line, gesture, controls) {
    const e = add(line, 'div', 'press');
    for (const k of HELD[gesture] || []) { keyIn(e, k); add(e, 'i').textContent = '+'; }
    const keys = add(e, 'div', 'keys-of');
    for (const k of ITSELF[gesture] ? [ITSELF[gesture]] : controls.map(id => keyOf[id])) keyIn(keys, k);
  }

  function draw() {
    const scrolled = box.scrollTop;
    box.textContent = '';
    add(box, 'h1').textContent = words.title || '';
    const how = add(box, 'p');
    (words.how || '').split(/\{(\w+)\}/).forEach((part, i) => {
      if (i % 2 === 0) { how.append(part); return; }
      const e = add(how, 'span', 'press');
      for (const k of HELD[part] || []) keyIn(e, k);
    });
    for (const r of rows) {
      const row = add(box, 'div', 'row');
      row.dataset.controls = r.controls.join(' ');
      for (const d of r.does.length ? r.does : [null]) {
        const line = add(row, 'div', 'line');
        pressIn(line, d && d.gesture, r.controls);
        const what = add(line, 'div', 'what');
        if (!line.previousSibling) add(what, 'strong').textContent = r.name;
        if (!d) { add(what, 'span', 'dim').textContent = words.nothing || ''; continue; }
        what.append(d.about);
        if (d.more) add(what, 'small').textContent = ` ${d.more}`;
      }
      row.addEventListener('pointerenter', () => point(r.controls[0]));
    }
    box.scrollTop = scrolled;
  }
  // The row of the button under the mouse says more.
  function point(id) {
    if (!on) return;
    for (const row of box.querySelectorAll('.row')) {
      const now = row.dataset.controls.split(' ').includes(id);
      if (now && !row.classList.contains('now')) row.scrollIntoView({ block: 'nearest' });
      row.classList.toggle('now', now);
    }
  }
  // `next`: something else takes the room beside the pad.
  function show(to, next = false) {
    if (on === to) return;
    on = to;
    root.classList.toggle('helping', on);
    root.classList.toggle('folded', on && folded);
    if (!next) shape(width());
    post({ op: 'help', on });
    if (on) draw();
  }
  return { on: () => on, show, point, receive: m => { rows = m.rows; if (on) draw(); }, texts: w => { words = w || {}; label(); if (on) draw(); } };
}
