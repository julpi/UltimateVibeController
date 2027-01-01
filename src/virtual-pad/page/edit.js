// Edit mode in the virtual pad's window: dragging, the palette and the menus. It knows no button and
// no rule: what there is, what may go where and every word comes from the deck (../editor.js).
/* global DATA */
/* exported createEdit */
function createEdit({ root, post, add, place, app }) {
  const WIDE = 1184; // as in edit.css
  const TALL = 1234;
  let s = null;       // what the deck last told
  let words = { edit: {}, controls: {} };
  const faces = {};   // control id or "<kind> <face>" -> address of its picture
  let drag = null;    // { from: id } or { item }, with x, y, moved, over
  let typing = false; // the pad has the keyboard for a field
  const ask = m => post({ op: 'edit', ...m });
  const fill = (text, a, b) => String(text).replace('{a}', a).replace('{b}', b);

  const sheet = add(root, 'div');
  sheet.id = 'sheet';
  const spots = {};
  for (const c of DATA.controls) {
    const e = add(sheet, 'button', `spot ${c.kind}`);
    e.dataset.control = c.id;
    place(e, c.at);
    add(e, 'img').alt = '';
    e.addEventListener('pointerdown', ev => lift(ev, { from: c.id }, e));
    // Pressed by the keyboard or a screen reader.
    e.addEventListener('click', ev => { if (ev.detail === 0) ask({ do: 'select', id: c.id }); });
    spots[c.id] = e;
  }
  const side = add(root, 'div');
  side.id = 'side';

  // Anywhere else moves the window.
  for (const e of [sheet, side]) e.addEventListener('pointerdown', ev => { if (ev.button === 0 && ev.target === e) post({ op: 'drag' }); });

  // ---------- dragging ----------
  function lift(e, what, el) {
    if (e.button !== 0 || !s || s.busy) return;
    e.preventDefault();
    if (what.item && what.item.used) return;
    el.setPointerCapture(e.pointerId);
    drag = { ...what, el, x: e.clientX, y: e.clientY, moved: false, over: null };
    el.addEventListener('pointermove', follow);
    el.addEventListener('pointerup', drop);
    el.addEventListener('pointercancel', putBack);
  }
  // A screen under a wide widget stands for that widget.
  const real = id => s.controls[id].covered || id;
  const keyOf = d => (d.item ? `${d.item.kind} ${d.item.face}` : real(d.from));
  const nameOf = d => (d.item ? d.item.name : s.controls[real(d.from)].name);
  function follow(e) {
    if (!drag || drag.from === 'knob') return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.moved = true;
      drag.ghost = add(root, 'div');
      drag.ghost.id = 'ghost';
      add(drag.ghost, 'img').src = faces[keyOf(drag)] || '';
      drag.tip = add(root, 'div');
      drag.tip.id = 'tip';
      if (drag.from) spots[real(drag.from)].classList.add('lifted');
    }
    drag.ghost.style.left = `${e.clientX}px`;
    drag.ghost.style.top = `${e.clientY}px`;
    over(e);
    const wide = drag.tip.offsetWidth;
    drag.tip.style.left = `${Math.max(4, Math.min(innerWidth - wide - 4, e.clientX - wide / 2))}px`;
    const below = e.clientY + drag.ghost.offsetHeight * 0.9;
    drag.tip.style.top = `${below + drag.tip.offsetHeight > innerHeight ? e.clientY - drag.ghost.offsetHeight * 0.4 - drag.tip.offsetHeight : below}px`;
  }
  // What is under the pointer, and what letting go there would do.
  function over(e) {
    for (const x of sheet.querySelectorAll('.over')) x.classList.remove('over', 'bad');
    const at = document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest('[data-control]')).find(Boolean);
    const id = at && at.dataset.control;
    let why = null;
    let text = '';
    drag.over = null;
    if (id && !(drag.from && real(id) === real(drag.from))) {
      why = (drag.item ? s.targets.place[keyOf(drag)] : s.targets.move[drag.from])[id];
      text = why ? s.refused[why] : fill(drag.item ? words.edit.replace : words.edit.swap, nameOf(drag), s.controls[real(id)].name);
      drag.over = { id };
      spots[real(id)].classList.add('over');
      spots[real(id)].classList.toggle('bad', !!why);
    } else if (!id && drag.from && e.clientX > sheet.getBoundingClientRect().right) {
      text = fill(words.edit.off, nameOf(drag));
      drag.over = { off: true };
    }
    drag.tip.textContent = text;
    drag.tip.classList.toggle('bad', !!why);
    drag.ghost.classList.toggle('bad', !!why);
  }
  function putBack() {
    if (!drag) return;
    const { el, ghost, tip } = drag;
    el.removeEventListener('pointermove', follow);
    el.removeEventListener('pointerup', drop);
    el.removeEventListener('pointercancel', putBack);
    if (ghost) { ghost.remove(); tip.remove(); }
    for (const x of sheet.children) x.classList.remove('lifted', 'over', 'bad');
    drag = null;
  }
  function drop() {
    const d = drag;
    putBack();
    if (!d) return;
    if (!d.moved) { if (d.from) ask({ do: 'select', id: d.from }); return; }
    if (!d.over) return;
    if (d.over.off) ask({ do: 'remove', id: d.from });
    else if (d.item) ask({ do: 'place', item: { kind: d.item.kind, face: d.item.face }, to: d.over.id });
    else ask({ do: 'move', from: d.from, to: d.over.id });
  }

  // ---------- the side ----------
  const ICONS = {
    newProfile: '<path d="M12 5v14M5 12h14"/>', rename: '<path d="M4 20l1-5L16.5 3.5a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3L9 19z"/>',
    delete: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  };
  function button(parent, text, act, cls) {
    const b = add(parent, 'button', cls);
    b.textContent = text;
    b.addEventListener('click', act);
    return b;
  }
  function iconButton(parent, name, act) {
    const b = button(parent, '', act);
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
    b.title = words.edit[name];
    b.setAttribute('aria-label', words.edit[name]);
    return b;
  }
  function choice(parent, name, values, value, act) {
    const e = add(parent, 'select');
    e.setAttribute('aria-label', name);
    values.forEach((v, i) => { const o = add(e, 'option'); o.value = i; o.textContent = v.label; o.selected = v.value === value; });
    e.addEventListener('change', () => act(values[e.value].value));
    return e;
  }
  // A field takes the Mac's keyboard while you write in it, and Enter or leaving it is the end.
  function field(parent, name, value, act, placeholder = '') {
    const e = add(parent, 'input');
    e.value = value || '';
    e.placeholder = placeholder;
    e.spellcheck = false;
    e.setAttribute('aria-label', name);
    let done = false;
    const end = () => { if (done) return; done = true; keyboard(false); act(e.value.trim()); };
    e.addEventListener('pointerdown', () => keyboard(true));
    e.addEventListener('focus', () => { done = false; keyboard(true); });
    e.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') e.blur();
      if (ev.key === 'Escape') { e.value = value || ''; e.blur(); }
    });
    e.addEventListener('blur', end);
    return e;
  }
  function keyboard(on) {
    if (typing === on) return;
    typing = on;
    post({ op: 'keyboard', on });
  }

  let naming = false; // the profile's name is being written
  function drawProfile() {
    const box = add(side, 'div', 'profile');
    const now = s.profiles.find(p => p.on);
    if (naming) {
      const e = field(box, words.edit.rename, now.name, name => { naming = false; if (name && name !== now.name) ask({ do: 'rename', name }); else draw(); });
      setTimeout(() => { e.focus(); e.select(); });
      return;
    }
    choice(box, words.edit.profile, s.profiles.map(p => ({ value: p.id, label: `${words.edit.profile}: ${p.name}` })), now.id, id => ask({ do: 'profile', id }));
    iconButton(box, 'newProfile', () => { naming = true; ask({ do: 'create' }); });
    iconButton(box, 'rename', () => { naming = true; draw(); });
    iconButton(box, 'delete', () => ask({ do: 'delete' })).disabled = now.id === '';
  }
  // What can be done with the whole configuration: a menu, as its choices are seldom wanted.
  function drawConfig() {
    const w = words.edit;
    const DO = [
      ...s.pad.others.map(p => [fill(w.copyFrom, p.name), () => ask({ do: 'copyFrom', id: p.id })]),
      [w.loadFile, () => post({ op: 'file', do: 'loadFile' })],
      [w.saveFile, () => post({ op: 'file', do: 'saveFile', name: `${s.pad.name || s.profiles.find(p => p.on).name}.json` })],
      ...(s.pad.undo ? [[w.undoCopy, () => ask({ do: 'undoCopy' })]] : []),
    ];
    const title = s.pad.name || w.config;
    const e = choice(side, title, [{ value: null, label: title }, ...DO.map(([label, act]) => ({ value: act, label }))], null, act => { e.value = 0; if (act) act(); });
    e.className = 'config';
  }
  function drawPalette(body) {
    for (const [kind, title] of [['button', 'buttons'], ['widget', 'widgets']]) {
      add(body, 'h2').textContent = words.edit[title];
      const box = add(body, 'div', 'items');
      for (const item of s.palette.filter(p => p.kind === kind)) {
        const e = add(box, 'div', `item${item.used ? ' used' : ''}${item.many ? ' many' : ''}`);
        e.dataset.item = `${kind} ${item.face}`;
        const img = add(e, 'img');
        img.alt = '';
        img.src = faces[e.dataset.item] || '';
        add(e, 'span').textContent = item.name;
        e.addEventListener('pointerdown', ev => lift(ev, { item }, e));
      }
    }
    const pages = add(body, 'label');
    add(pages, 'span').textContent = words.edit.pages;
    choice(pages, words.edit.pages, Array.from({ length: s.maxPages }, (_, i) => ({ value: i + 1, label: String(i + 1) })), s.pages, n => ask({ do: 'pages', pages: n }));
    if (s.note) add(body, 'p', 'dim').textContent = s.note;
  }
  function drawOptions(body) {
    const { id, name, about, options, fixed } = s.selected;
    const head = add(body, 'div', 'head');
    const img = add(head, 'img');
    img.alt = '';
    img.dataset.face = id;
    img.src = faces[id] || '';
    const title = add(head, 'div');
    add(title, 'b').textContent = name;
    add(title, 'span', 'dim').textContent = about;
    for (const o of options) {
      const row = add(body, 'label');
      row.dataset.field = o.field;
      add(row, 'span').textContent = o.label;
      const set = value => ask({ do: 'set', id, field: o.field, value });
      if (o.values) { choice(row, o.label, o.values, o.value, set); continue; }
      const box = add(row, 'span', 'file');
      field(box, o.label, o.value, v => { if (v !== (o.value || '')) set(v || null); else draw(); }, words.edit.standard);
      if (o.type === 'file' && app) button(box, words.edit.choose, e => { e.preventDefault(); post({ op: 'choose', control: id, field: o.field }); });
    }
    if (!fixed) button(body, words.edit.remove, () => ask({ do: 'remove', id }), 'off');
  }
  function draw() {
    // While a file is loaded there is nothing to write in, nor to press but Cancel.
    if (s.busy && typing) document.activeElement.blur();
    // Not under someone writing in a field: its end draws, here or through the deck's answer.
    if (typing) return;
    const was = side.querySelector('.body');
    const scrolled = was && was.dataset.of === String(s.selected && s.selected.id) ? was.scrollTop : 0;
    // A menu that was used keeps the focus, for the keyboard.
    const label = side.contains(document.activeElement) && document.activeElement.tagName === 'SELECT' && document.activeElement.getAttribute('aria-label');
    side.textContent = '';
    drawConfig();
    drawProfile();
    if (s.selected) button(side, `‹ ${words.edit.back}`, () => ask({ do: 'select', id: null })).style.alignSelf = 'flex-start';
    const body = add(side, 'div', 'body');
    body.dataset.of = String(s.selected && s.selected.id);
    if (s.selected) drawOptions(body); else drawPalette(body);
    body.scrollTop = scrolled;
    const said = add(side, 'div', `said${s.fine || s.busy ? ' fine' : ''}`);
    said.setAttribute('role', 'status');
    said.textContent = s.said || '';
    const foot = add(side, 'div', 'foot');
    button(foot, words.edit.cancel, () => ask({ do: 'cancel' })).id = 'cancel';
    const save = button(foot, words.edit.save, () => ask({ do: 'save' }), 'main');
    save.id = 'save';
    save.disabled = !s.dirty || !!s.busy;
    for (const e of [sheet, ...side.children]) e.inert = !!s.busy && e !== said && e !== foot;
    if (label) { const again = [...side.querySelectorAll('select')].find(x => x.getAttribute('aria-label') === label); if (again) again.focus(); }
    for (const [id, e] of Object.entries(spots)) {
      e.classList.toggle('picked', !!s.selected && real(id) === s.selected.id);
      e.setAttribute('aria-label', `${words.controls[id] || id}: ${s.controls[real(id)].name}`);
    }
  }
  function showFaces(fresh) {
    for (const [k, svg] of Object.entries(fresh)) {
      const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      faces[k] = src;
      if (spots[k]) spots[k].querySelector('img').src = src;
      for (const e of side.querySelectorAll('[data-item], [data-face]')) {
        if (e.dataset.item === k) e.querySelector('img').src = src;
        if (e.dataset.face === k) e.src = src;
      }
    }
  }

  function receive(m) {
    if (m.faces) { showFaces(m.faces); return; }
    putBack();
    const began = m.on && !s;
    const ended = !m.on && s;
    s = m.on ? m : null;
    root.classList.toggle('editing', !!s);
    if (began) { root.classList.remove('keys'); post({ op: 'keyboard', on: false }); post({ op: 'shape', width: WIDE, height: TALL }); }
    if (ended) { naming = false; keyboard(false); side.textContent = ''; post({ op: 'shape', width: 624, height: TALL }); }
    if (s) draw();
    else if (m.said) sayFor(m.said);
  }
  // Said over the pad itself, as there is no side to say it in.
  function sayFor(text) {
    const e = add(root, 'div', 'toast');
    e.setAttribute('role', 'status');
    e.textContent = text;
    setTimeout(() => e.remove(), 6000);
  }
  return {
    on: () => !!s,
    receive,
    chosen: m => { if (s && !s.busy) ask({ do: 'set', id: m.control, field: m.field, value: m.path }); },
    texts: t => { words = t; for (const [id, e] of Object.entries(spots)) e.setAttribute('aria-label', words.controls[id] || id); },
  };
}
