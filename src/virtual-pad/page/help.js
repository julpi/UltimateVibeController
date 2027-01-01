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
  const MODIFIERS = { double: mac ? '⌥' : 'Alt', long: mac ? '⇧' : 'Shift', triple: mac ? '⌥⇧' : 'Alt Shift', left: '←', right: '→' };
  const keyOf = Object.fromEntries(Object.entries(DATA.keyboard).map(([code, [id]]) => [id, code.replace(/^(Key|Digit)/, '')]));

  function draw() {
    const scrolled = box.scrollTop;
    box.textContent = '';
    add(box, 'h1').textContent = words.title || '';
    add(box, 'p').textContent = (words.how || '').replace('{long}', MODIFIERS.long).replace('{double}', MODIFIERS.double).replace('{triple}', MODIFIERS.triple);
    for (const r of rows) {
      const row = add(box, 'div', 'row');
      row.dataset.controls = r.controls.join(' ');
      const keys = add(row, 'div', 'keys-of');
      for (const id of r.controls) add(keys, 'b').textContent = keyOf[id];
      const all = add(row, 'div', 'does');
      add(all, 'strong').textContent = r.name;
      if (!r.does.length) add(all, 'div', 'dim').textContent = words.nothing || '';
      for (const d of r.does) {
        const line = add(all, 'div', 'line');
        add(line, 'span', 'mod').textContent = MODIFIERS[d.gesture] || '';
        const what = add(line, 'span', 'what');
        // A tap is what anyone tries first: only the others are named.
        if (d.gesture !== 'single') add(what, 'span', 'dim').textContent = `${d.how}: `;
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
