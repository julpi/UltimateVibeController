// Finding and pressing the buttons of the Claude app's own permission card, by their accessibility
// names (src/app-card.js). The app here is a made-up tree that reacts to presses like the real card.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cardIn, read, pick, tap, note, leftChat, sameRequest } = require('../src/app-card');

const EN = { group: 'Permission request: Run rm made.txt', note: 'Add note', deny: 'Deny', more: 'More allow options', field: 'Note for Claude', always: 'Always allow', once: 'Allow once', auto: 'Allow and switch to Auto' };
const IT = { group: 'Richiesta di autorizzazione: rm made.txt', note: 'Aggiungi nota', deny: 'Nega', more: 'Altre opzioni di autorizzazione', field: 'Nota per Claude', always: 'Consenti sempre', once: 'Consenti una volta', auto: 'Consenti e passa alla modalità automatica' };

// `lead`: the button beside the menu. `menu`: what the menu holds; none: no menu.
function app({ names = EN, lead = 'always', menu = ['once', 'auto'], withNote = true, deaf = false, off = [], onWait = () => {} } = {}) {
  const a = { pressed: [], open: false, gone: false, typing: false, waited: 0, names };
  const button = (key, name = names[key]) => ({ role: 'AXButton', names: [name], key, enabled: !off.includes(key) });
  a.root = () => ({ role: 'AXWindow', names: ['Claude'], children: [
    { role: 'AXGroup', names: ['Chat'], children: [button('other', 'Allow listing'), { role: 'AXStaticText', names: ['Always allow'] }] },
    ...(a.gone ? [] : [{ role: 'AXGroup', names: [names.group], children: a.typing
      ? [{ role: 'AXTextArea', names: [names.field], key: 'field' }]
      : [{ role: 'AXGroup', names: [], children: [...(withNote ? [button('note')] : []), button('deny'), button(lead), ...(menu.length ? [{ ...button('more'), role: 'AXPopUpButton' }] : [])] }] }]),
    ...(a.foreign ? [{ role: 'AXMenu', names: [], children: ['once', 'always', 'auto'].map(k => ({ role: 'AXMenuItem', names: [names[k]], key: `foreign ${k}` })) }] : []),
    ...(a.open ? [{ role: 'AXMenu', names: [], children: menu.map(k => ({ ...button(k), role: 'AXMenuItem' })) }] : []),
  ] });
  a.ax = {
    root: () => a.root(), role: e => e.role, names: e => e.names, children: e => e.children || [], enabled: e => e.enabled !== false,
    press(e) {
      a.pressed.push(e.key);
      if (e.key === 'more') a.open = !a.open;
      else if (e.key === 'note') a.typing = true;
      else if (!deaf) { a.gone = true; a.open = false; }
      return true;
    },
    expanded: e => (e.key === 'more' ? a.open : null),
    focus(e) { a.focused = e.key; },
    wait(ms) { a.waited += ms; onWait(a); },
    moved: () => !!a.moved, late: () => !!a.late,
  };
  return a;
}
const LABEL = EN.group;

test('reads what the card offers, and leaves its menu closed and nothing allowed', () => {
  const a = app();
  assert.deepEqual(read(a.ax), { label: LABEL, summary: 'Run rm made.txt', note: true, choices: [{ id: 'always', scope: 'lasting', name: EN.always, detail: '' }, { id: 'auto', scope: 'session', name: EN.auto, detail: '' }] });
  assert.deepEqual([a.pressed, a.open], [['more', 'more'], false]);
});

test('the two allow buttons can swap places, and the order on the pad stays', () => {
  assert.deepEqual(read(app({ lead: 'once', menu: ['always', 'auto'] }).ax).choices.map(c => c.id), ['always', 'auto']);
});

test('a card that offers less shows less', () => {
  assert.deepEqual(read(app({ lead: 'once', menu: [], withNote: false }).ax), { label: LABEL, summary: 'Run rm made.txt', note: false, choices: [] });
  assert.deepEqual(read(app({ menu: ['once'] }).ax).choices.map(c => c.id), ['always']);
  assert.deepEqual(read(app({ off: ['always'] }).ax).choices.map(c => c.id), ['auto'], 'a button that is off is no choice');
});

test('says how far a choice reaches, by the name the card gives it', () => {
  const scope = always => read(app({ names: { ...EN, always } }).ax).choices[0].scope;
  assert.deepEqual(['Allow for this session', 'Allow session', 'Allow for all tasks', 'Always allow reads on this host', 'Always allow ⇧⌘⏎'].map(scope), ['session', 'session', 'userSettings', 'lasting', 'lasting']);
});

test('finds the card in Italian, also by its buttons when its name is another one', () => {
  assert.equal(read(app({ names: IT }).ax).summary, 'rm made.txt');
  const a = app({ names: { ...IT, group: 'Richiesta: rm made.txt' } });
  assert.match(note(a.ax, {}), /^err/, 'nobody can tell that it is the only one');
  assert.deepEqual(a.pressed, []);
  const r = read(a.ax);
  assert.deepEqual([r.choices.map(c => c.id), r.note], [['always', 'auto'], true]);
  assert.equal(pick(a.ax, { label: r.label, choice: 'auto', name: IT.auto }), 'ok auto');
});

test('no card on screen: nothing is pressed', () => {
  const a = app();
  a.gone = true;
  assert.equal(cardIn(a.ax), null);
  assert.match(read(a.ax).error, /no card/);
  assert.match(pick(a.ax, { label: LABEL, choice: 'always', name: EN.always }), /^err no card/);
  assert.match(note(a.ax, { label: LABEL }), /^err no card/);
  assert.deepEqual(a.pressed, []);
});

test('presses the button itself, or the one in the menu', () => {
  for (const [lead, menu, choice, pressed] of [['always', ['once', 'auto'], 'always', ['always']], ['once', ['always', 'auto'], 'always', ['more', 'always']], ['always', ['once', 'auto'], 'auto', ['more', 'auto']]]) {
    const a = app({ lead, menu });
    assert.equal(pick(a.ax, { label: LABEL, choice, name: EN[choice] }), `ok ${choice}`);
    assert.deepEqual(a.pressed, pressed);
  }
});

test('allow once, on the card that was read: as a button, in the menu, or under its short name', () => {
  for (const [opts, pressed] of [[{}, ['more', 'once']], [{ lead: 'once', menu: ['always'] }, ['once']], [{ lead: 'once', menu: [], names: { ...EN, once: 'Allow' } }, ['once']]]) {
    const a = app(opts);
    assert.equal(pick(a.ax, { label: LABEL, choice: 'once' }), 'ok once');
    assert.deepEqual(a.pressed, pressed);
  }
  const lasting = app({ lead: 'always', menu: [], names: { ...EN, always: 'Allow for this session' } });
  assert.match(pick(lasting.ax, { label: LABEL, choice: 'once' }), /^err the card does not offer/, 'never one that lasts');
});

test('another request than the one on the pad gets no answer', () => {
  const a = app();
  assert.match(pick(a.ax, { label: 'Permission request: Run ls', choice: 'always', name: EN.always }), /^err another request/);
  assert.match(note(a.ax, { label: 'Permission request: Run ls' }), /^err another request/);
  assert.deepEqual(a.pressed, []);
});

test('a choice the card does not offer: the menu closes again and nothing is allowed', () => {
  const a = app({ menu: ['once'] });
  assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err the card does not offer/);
  assert.deepEqual([a.pressed, a.open], [['more', 'more'], false]);
  assert.match(pick(a.ax, { label: LABEL, choice: 'once; rm' }), /^err/);
});

test('a press the app ignored is reported, and never repeated', () => {
  const a = app({ deaf: true });
  assert.match(pick(a.ax, { label: LABEL, choice: 'always', name: EN.always }), /^err the card is still open/);
  assert.deepEqual(a.pressed, ['always']);
});

test('a note: opens the field of the card and puts the cursor there, denying nothing', () => {
  const a = app();
  assert.equal(note(a.ax, { label: LABEL }), 'ok note');
  assert.deepEqual([a.pressed, a.focused, a.gone], [['note'], 'field', false]);
  assert.equal(note(a.ax, {}), 'ok note', 'the pad may not have read the card yet, and the field can be open');
  assert.match(note(app({ withNote: false }).ax, {}), /^err the card takes no note/);
});

test('a card without a name of its own cannot be told from another, so nothing on it is offered or pressed', () => {
  const a = app({ names: { ...IT, group: '' } });
  a.root = (old => () => { const r = old(); for (const c of r.children) c.names = c.names.filter(Boolean); r.children = r.children.slice(1); return r; })(a.root);
  assert.match(read(a.ax).error, /no name/);
  assert.match(pick(a.ax, { label: '', choice: 'always', name: IT.always }), /^err/);
  assert.deepEqual(a.pressed, []);
});

test('a choice goes only to the very option that was on the pad, never to one that reaches further', () => {
  const a = app({ lead: 'always', menu: ['once'], names: { ...EN, always: 'Allow for all tasks' } });
  assert.match(pick(a.ax, { label: LABEL, choice: 'always', name: 'Allow for this session' }), /^err the card does not offer/);
  assert.match(pick(a.ax, { label: LABEL, choice: 'always' }), /^err/, 'nor without saying which one');
  assert.ok(!a.pressed.includes('always'));
  assert.equal(read(app({ names: { ...EN, always: 'Always allow reads on this host' } }).ax).choices[0].detail, 'Always allow reads on this host', 'the pad shows a name that says more');
});

test('another chat on screen, or a press that waited too long: nothing is pressed', () => {
  for (const why of ['moved', 'late']) {
    const a = app();
    a[why] = true;
    assert.match(pick(a.ax, { label: LABEL, choice: 'always', name: EN.always }), /^err/);
    assert.match(note(a.ax, { label: LABEL }), /^err/);
    assert.deepEqual(a.pressed, []);
  }
});

test('the chat, or the request, changes while the menu opens: the item is not pressed', () => {
  for (const change of [a => { a.moved = true; }, a => { a.names = a.names; a.root().children; a.swapped = true; }]) {
    const a = app();
    const press = a.ax.press;
    a.ax.press = e => { const r = press(e); if (e.key === 'more' && a.open) { change(a); if (a.swapped) { const root = a.root; a.root = () => { const t = root(); t.children[1].names = ['Permission request: Run ls']; return t; }; } } return r; };
    assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err/);
    assert.ok(!a.pressed.includes('auto'));
  }
});

test('the app log tells whether the chat on screen changed since', () => {
  const focus = id => `2027-01-01 [info] [CCD] LocalSessions.setFocusedSession: sessionId=${id}\n`;
  assert.equal(leftChat('', 'local_a'), false);
  assert.equal(leftChat(`other\n${focus('local_a')}`, 'local_a'), false);
  for (const log of [focus('local_b'), focus('null'), focus('local_b') + focus('local_a'), '[startup-perf] main window created\n', '[info] LocalSessions.setFoc', 'setFocusedSession: sessionId=local_']) assert.equal(leftChat(log, 'local_a'), true, log);
  assert.equal(leftChat(null, 'local_a'), true, 'a log that cannot be read');
});

test('a request is known by the record the hook keeps of it, not by its words alone', () => {
  const ask = { tool: 'Bash', agent: '', call: 'abc', detail: 'Allow Bash?', at: 1 };
  const key = JSON.stringify([ask]);
  assert.equal(sameRequest(JSON.stringify({ at: 1, detail: 'Allow Bash?', asks: [ask] }), key), true);
  assert.equal(sameRequest(JSON.stringify({ at: 9, detail: 'a reminder', asks: [ask] }), key), true);
  for (const asks of [[{ ...ask, at: 2 }], [], undefined, [ask, { ...ask, call: 'x' }]]) assert.equal(sameRequest(JSON.stringify({ asks }), key), false);
  for (const text of ['', null, '{']) assert.equal(sameRequest(text, key), false);
  assert.equal(sameRequest('{}', undefined), false);
});

test('a card that changes chat or request while it is read gives nothing', () => {
  const a = app();
  const press = a.ax.press;
  a.ax.press = e => { a.moved = true; return press(e); };
  assert.match(read(a.ax).error, /changed/);
});

test('a menu that is already open may belong to another card: nothing is read from it or pressed in it', () => {
  for (const which of ['open', 'foreign']) {
    const a = app();
    a[which] = true;
    assert.match(read(a.ax).error, /menu/);
    assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err .*menu/);
    assert.deepEqual(a.pressed, []);
  }
});

test('a menu that comes up instead of the card\'s own, or beside it, gets no press', () => {
  const refused = a => assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err/);
  for (const own of ['fails', 'does nothing', 'opens too']) {
    const a = app();
    const press = a.ax.press;
    a.ax.press = e => {
      if (e.key !== 'more' || a.foreign) return press(e);
      a.foreign = true;
      if (own === 'opens too') return press(e);
      a.pressed.push('more');
      return own !== 'fails';
    };
    refused(a);
    assert.ok(a.pressed.every(k => k === 'more'), `${own}: ${a.pressed}`);
    a.foreign = false;
    a.open = false;
    assert.deepEqual(read(a.ax).choices.map(c => c.id), ['always'], `${own}: only what is on the card itself`);
  }
  const a = app(); // an app that does not tell whose menu is open
  a.ax.expanded = () => null;
  refused(a);
});

test('a window too big to look through whole: another menu could be in the rest, so no menu is used', () => {
  const big = () => {
    const a = app();
    const { root } = a;
    a.root = () => { const r = root(); r.children.splice(1, 0, ...Array.from({ length: 8001 }, () => ({ role: 'AXGroup', names: [] }))); return r; };
    return a;
  };
  const a = big();
  assert.match(read(a.ax).error, /too big/);
  assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err .*too big/);
  assert.deepEqual(a.pressed, []);
  const b = app(); // it grows, with another menu in it, once the card's own is open
  const press = b.ax.press;
  b.ax.press = e => { if (e.key === 'more' && !b.foreign) { b.foreign = true; b.root = (root => () => { const r = root(); r.children.splice(-1, 0, ...Array.from({ length: 8001 }, () => ({ role: 'AXGroup', names: [] }))); return r; })(b.root); } return press(e); };
  assert.match(pick(b.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err/);
  assert.ok(b.pressed.every(k => k === 'more'), b.pressed.join());
});

test('a part of the window that could not be read may hold another menu, so no menu is used', () => {
  for (const what of ['role', 'children']) {
    for (const when of ['before', 'after']) {
      const a = app();
      const { press } = a.ax;
      const whole = a.ax[what];
      const broken = e => (e.role === 'AXMenu' || (when === 'before' && e.role === 'AXGroup' && e.names[0] === 'Chat') ? null : whole(e));
      if (when === 'before') a.ax[what] = broken;
      a.ax.press = e => { if (e.key === 'more') { a.foreign = true; a.ax[what] = e2 => (e2.role === 'AXMenu' && !(e2.children[0].key || '').startsWith('foreign') ? null : whole(e2)); } return press(e); };
      assert.match(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), /^err/, `${what} ${when}`);
      assert.ok(a.pressed.every(k => k === 'more'), `${what} ${when}: ${a.pressed}`);
      if (when === 'before') assert.match(read(a.ax).error, /could not be read/);
    }
  }
  const a = app(); // an element that went away while the page was drawn: looked at again
  let n = 0;
  const { role } = a.ax;
  a.ax.role = e => (e.names[0] === 'Chat' && n++ === 0 ? null : role(e));
  assert.equal(pick(a.ax, { label: LABEL, choice: 'auto', name: EN.auto }), 'ok auto');
});

test('two cards in the window, and a read that fails once at any moment: only the card that was read is pressed', () => {
  for (const choice of ['once', 'deny']) {
    for (let fail = 0; fail < 60; fail++) {
      const pressed = [];
      const card = (id, label) => ({ role: 'AXGroup', names: [label], id, children: ['Deny', 'Allow once'].map(n => ({ role: 'AXButton', names: [n], press: () => pressed.push(`${id} ${n}`) })) });
      const root = { role: 'AXWindow', names: [], children: [card('B', 'Permission request: Run ls'), card('A', LABEL)] };
      let n = 0;
      const ax = { ...app().ax, root: () => root, press(e) { e.press(); return true; }, role: e => (e.id === 'A' && n++ === fail ? null : e.role) };
      pick(ax, { label: LABEL, choice });
      assert.ok(pressed.every(p => p.startsWith('A ')), `${choice}, read ${fail}: ${pressed}`);
    }
  }
});

test('Deny is pressed on the card that was read, and on no other', () => {
  const a = app();
  assert.equal(pick(a.ax, { label: LABEL, choice: 'deny' }), 'ok deny');
  assert.deepEqual(a.pressed, ['deny']);
  for (const why of ['moved', 'late']) {
    const b = app();
    b[why] = true;
    assert.match(pick(b.ax, { label: LABEL, choice: 'deny' }), /^err/);
    assert.deepEqual(b.pressed, []);
  }
  const c = app();
  assert.match(pick(c.ax, { label: 'Permission request: Run ls', choice: 'deny' }), /^err/);
});

test('the chat, the request or the time changes at any moment of the last look: nothing is pressed after it', () => {
  const asked = (choice, name) => ax => pick(ax, { label: LABEL, choice, name });
  const KINDS = { once: asked('once'), deny: asked('deny'), auto: asked('auto', EN.auto), always: asked('always', EN.always), note: ax => note(ax, { label: LABEL }) };
  for (const [kind, run] of Object.entries(KINDS)) {
    for (const why of ['moved', 'late']) {
      for (let at = 0; ; at++) {
        const a = app();
        let n = 0;
        const { root, children, press, focus } = a.ax;
        const tick = () => { if (n++ === at) a[why] = true; };
        Object.assign(a.ax, {
          root: () => { tick(); return root(); }, children: e => { tick(); return children(e); },
          moved: () => { tick(); return !!a.moved; }, // reads files, which takes a moment too
          press: e => { assert.ok(!a[why] || e.key === 'more', `${kind}: pressed after it ${why}, at ${at}`); return press(e); },
          focus: e => { assert.ok(!a.moved, `${kind}: the field of another chat, at ${at}`); return focus(e); },
        });
        run(a.ax);
        if (n <= at) break; // the whole of it went by
      }
    }
  }
});

test('a note goes to the field of its own card, never to one that is open on another', () => {
  // A second card in the window, as in a side chat. `typing`: its field for a note is open.
  const beside = (a, { label, typing, last, names = EN }) => {
    const root = a.ax.root;
    const other = { role: 'AXGroup', names: [label], children: typing ? [{ role: 'AXTextArea', names: [names.field], key: 'foreign field' }]
      : ['note', 'deny', 'always'].map(k => ({ role: 'AXButton', names: [names[k]], key: `foreign ${k}` })) };
    a.ax.root = () => { const r = root(); return { ...r, children: last ? [...r.children, other] : [other, ...r.children] }; };
    return a;
  };
  for (const [names, foreign] of [[EN, 'Permission request: Run ls'], [IT, 'Richiesta di autorizzazione: ls']]) {
    for (const last of [false, true]) {
      for (const typing of [false, true]) {
        for (const mine of [false, true]) { // its own field is open already
          const make = label => { const a = beside(app({ names }), { label, typing, last, names }); a.typing = mine; return a; };
          const a = make(foreign);
          assert.equal(note(a.ax, { label: names.group }), 'ok note');
          assert.deepEqual([a.pressed, a.focused], [mine ? [] : ['note'], 'field']);
          const same = make(names.group);
          assert.match(note(same.ax, { label: names.group }), /^err more than one/, 'two of the same name');
          assert.deepEqual([same.pressed, same.focused], [[], undefined]);
          const unread = make(foreign);
          assert.match(note(unread.ax, {}), /^err/, 'the pad has not read which one it is');
          assert.deepEqual([unread.pressed, unread.focused], [[], undefined]);
        }
      }
    }
  }
  const gone = beside(app(), { label: 'Permission request: Run ls', typing: true });
  gone.gone = true;
  assert.match(note(gone.ax, { label: LABEL }), /^err another request/);
  assert.equal(gone.focused, undefined);
  // What could not be read may be another card.
  const blind = app();
  const { children } = blind.ax;
  blind.ax.children = e => (e.names[0] === 'Chat' ? null : children(e));
  assert.match(note(blind.ax, { label: LABEL }), /^err the window/);
  assert.deepEqual(blind.pressed, []);
});

test('a tap for a card the pad has not read: on the one card in the window, and never into a note', () => {
  for (const names of [EN, IT]) {
    for (const [choice, pressed] of [['once', ['more', 'once']], ['deny', ['deny']]]) {
      const a = app({ names });
      assert.equal(tap(a.ax, { choice }), `ok ${choice}`);
      assert.deepEqual(a.pressed, pressed);
      const writing = app({ names });
      writing.typing = true; // the card has its field for a note instead of its buttons
      assert.match(tap(writing.ax, { choice }), /^err the card does not offer/);
      const two = app({ names });
      const { root } = two.ax;
      two.ax.root = () => { const r = root(); return { ...r, children: [...r.children, { role: 'AXGroup', names: [`${names.group} twice`], children: [] }] }; };
      assert.match(tap(two.ax, { choice }), /^err more than one/);
      assert.deepEqual([...writing.pressed, ...two.pressed], []);
    }
  }
  assert.match(tap(app().ax, { choice: 'always' }), /^err/, 'only what Approve and Reject say');
  assert.match(tap(app({ names: { ...IT, group: 'Richiesta: rm' } }).ax, { choice: 'deny' }), /^err the card was not read/);
});

test('two cards of the same name cannot be told apart, in whatever order they come: nothing is pressed', () => {
  const twin = (a, when = () => true) => {
    const { root } = a.ax;
    let flip = false;
    a.ax.root = () => {
      const r = root();
      if (!when(a)) return r;
      flip = !flip;
      const other = { role: 'AXGroup', names: [LABEL], children: ['note', 'deny', 'once', 'always'].map(k => ({ role: 'AXButton', names: [EN[k]], key: `foreign ${k}` })) };
      return { ...r, children: flip ? [...r.children, other] : [other, ...r.children] };
    };
    return a;
  };
  for (const [choice, name] of [['once'], ['deny'], ['always', EN.always], ['auto', EN.auto]]) {
    const a = twin(app());
    assert.match(pick(a.ax, { label: LABEL, choice, name }), /^err more than one/);
    assert.deepEqual(a.pressed, []);
    // It comes up while the card's own menu is open.
    const later = twin(app(), x => x.open);
    const said = pick(later.ax, { label: LABEL, choice, name });
    assert.ok(!later.pressed.some(k => /^foreign/.test(k)), `${choice}: ${later.pressed} ${said}`);
  }
  const a = twin(app());
  assert.match(read(a.ax).error, /more than one/);
  assert.deepEqual(a.pressed, []);
});

test('a name that could not be read may be that of another card: nothing is pressed', () => {
  // As in the window of two chats: one card was read, then a second of the same name is there and the
  // name of the first cannot be read, for a moment or for good.
  for (const [what, run] of Object.entries({
    once: ax => pick(ax, { label: LABEL, choice: 'once' }), deny: ax => pick(ax, { label: LABEL, choice: 'deny' }),
    auto: ax => pick(ax, { label: LABEL, choice: 'auto', name: EN.auto }), tap: ax => tap(ax, { choice: 'once' }),
    note: ax => note(ax, { label: LABEL }), 'note, unread': ax => note(ax, {}), read: ax => read(ax),
  })) {
    for (const last of [false, true]) {
      const a = app();
      const { root, names } = a.ax;
      const other = { role: 'AXGroup', names: [LABEL], children: ['note', 'deny', 'once'].map(k => ({ role: 'AXButton', names: [EN[k]], key: `foreign ${k}` })) };
      a.ax.root = () => { const r = root(); return { ...r, children: last ? [...r.children, other] : [other, ...r.children] }; };
      a.ax.names = e => (e !== other && e.names.includes(LABEL) ? null : names(e));
      const said = run(a.ax);
      assert.match(said.error || said, /could not be read/, what);
      assert.deepEqual([a.pressed, a.focused], [[], undefined], what);
    }
    // Unread only once: the look for a second card is taken again, and it goes on.
    const went = [0, 1, 2, 3].filter(at => {
      const b = app();
      const { names } = b.ax;
      let n = 0;
      b.ax.names = e => (e.names.includes(LABEL) && n++ === at ? null : names(e));
      const said = run(b.ax);
      return !/^err/.test(said.error ? 'err' : said);
    });
    assert.ok(went.includes(2), `${what}: ${went}`);
  }
});
