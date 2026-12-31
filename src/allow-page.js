// The other choices of a permission request, on the pad: hold Approve, and what the request offers
// besides "allow once" and "deny" comes up over the session keys. Always allow, Allow and switch to
// Auto, and a note for Claude that goes out with Reject.
//
// A tap on Approve does what it always did, and until the hold no other key changes. On the page a
// choice acts at once: the hold was the second thought. Approve still allows once, Reject rejects.
//
// Built like the page of a question's choices (question-page.js): it replaces whole bindings, and a
// binding names the request it is for, so a press that began on one never answers the next.
const C = require('./controls');
const { SETTLE_MS, OFF, LEAVES, areaOf, pieces, clean } = require('./question-page');

const GESTURES = [...C.GESTURES, ...C.TURNS];
const REMAP = {
  'page.toggle': 'allow.close', 'page.prev': 'allow.close',
  'voice.toggle': 'allow.note', 'voice.send-slow': 'none', 'voice.call': 'none', 'voice.hold': 'none',
};
for (const a of OFF) REMAP[a] = 'none';

const LABELS = { always: 'Always allow', auto: 'Allow, then Auto' };
// How far a choice reaches, as the plugin names it (plugin/hooks/link.mjs, choicesOf).
const CHIPS = { acceptEdits: 'ACCEPT EDITS', session: 'WHOLE SESSION', localSettings: 'THIS PROJECT', projectSettings: 'PROJECT, TEAM', userSettings: 'EVERYWHERE' };
const known = c => c && Object.hasOwn(LABELS, c.id) && Object.hasOwn(CHIPS, c.scope);

// base(id)      the control's binding without this page
// controls()    the layout in force
// canType()     whether a window for the note can open
// changed(same) called when controls change what they do; same(id): this one did not
function createAllowPage({ base, controls, canType = () => true, changed = () => {}, now = Date.now }) {
  let ask = null;
  let info = {};
  let st = null;     // { id, at, read, note } for `ask`
  let open = false;
  let window = null; // the open window for the note
  let seq = 0;
  const kept = new WeakMap(); // ask -> its st, so a note outlives a visit to another session

  const choices = () => ask.choices.filter(known);

  function change(fn) {
    const all = () => new Map(C.PRESSABLE.map(c => [c.id, JSON.stringify(bind(c.id))]));
    const before = all();
    fn();
    const after = all();
    if ([...after].some(([id, b]) => b !== before.get(id))) changed(id => before.get(id) === after.get(id));
  }
  function closeWindow() {
    const w = window;
    window = null;
    if (w) w.close();
  }
  const close = () => { if (open) { closeWindow(); change(() => { open = false; }); } };

  // The request the keys are on now, or null. A question has its own page, and a plugin from before
  // this page sends no choices.
  function update(a, more = {}) {
    info = more;
    const next = a && !a.questions && Array.isArray(a.choices) && (a.choices.some(known) || canType()) ? a : null;
    if (next === ask) return;
    closeWindow();
    change(() => {
      open = false;
      ask = next;
      if (ask && !kept.has(ask)) kept.set(ask, { id: ++seq, at: 0, read: 0, note: '' });
      st = ask && kept.get(ask);
    });
  }

  function bind(id) {
    const b = open ? controls()[id] || {} : base(id);
    if (!ask) return b;
    const on = { on: st.id };
    if (!open) return b.single === 'approve' && !b.long ? { ...b, long: 'allow.open', ...on } : b;
    const items = choices().map(c => ({ face: 'allow.choice', single: 'allow.pick', option: c.id }));
    if (canType()) items.push({ face: 'allow.note', single: 'allow.note', ...(st.note ? { long: 'allow.clear' } : {}) });
    const area = areaOf(controls(), items.length + 1);
    if (id === area.card) return { face: 'allow.card', single: 'allow.close', ...on };
    const at = area.rest.indexOf(id);
    if (at !== -1) return items[at] ? { ...items[at], ...on } : { face: 'blank' };
    const turns = Object.fromEntries(C.TURNS.filter(g => b[g]).map(g => [g, b[g]]));
    if (id === 'knob') Object.assign(turns, { left: 'allow.read-prev', right: 'allow.read-next' });
    if (b.single === 'approve') return { face: 'allow.once', single: 'allow.once', ...turns, ...on };
    if (b.single === 'reject') return { face: 'allow.reject', single: 'allow.reject', ...turns, ...on };
    const own = { ...b, ...turns, ...(id === 'knob' ? on : {}) };
    for (const g of C.GESTURES) {
      if (b[g] === 'approve') own[g] = 'allow.once';
      else if (b[g] === 'reject') own[g] = 'allow.reject';
      else if (Object.hasOwn(REMAP, b[g])) own[g] = REMAP[b[g]];
      if (own[g] === 'allow.note' && !canType()) own[g] = 'none';
      if (own[g] !== b[g] && /^allow\./.test(own[g])) Object.assign(own, on);
    }
    if (own.single !== b.single) {
      for (const f of ['image', 'icon', 'label', 'slot']) delete own[f];
      if (own.single === 'allow.note') Object.assign(own, { face: 'voice', label: 'Note' });
      else own.face = own.single === 'allow.close' ? 'allow.page' : 'blank';
    }
    return own;
  }

  // Runs one of the page's own actions, for the pressed control k. False: not one of them.
  // `d`: { ok, alert, log, draw, answerRequest, typeAnswer }
  //   answerRequest(ask, 'allow' or 'deny', { choice, note })   null, or why it was not sent
  //   typeAnswer(opts, done)                                    as for question-page.js
  function perform(d, action, k) {
    if (!/^allow\./.test(action)) {
      if (LEAVES.includes(action)) close();
      return false;
    }
    const no = why => { d.log(`allow: ${why}`); d.alert(k.index); return true; };
    const yes = () => { d.ok(k.index); return true; }; // which draws what changed, and only that
    if (!ask || k.on !== st.id || open === (action === 'allow.open')) return no('the keys changed under this press');
    const send = (behavior, more) => {
      if (now() - st.at < SETTLE_MS) return no('the choices only just came up');
      if (window) return no('the note is still being written');
      const why = d.answerRequest(ask, behavior, more);
      return why ? no(why) : yes();
    };
    const read = step => { st.read = Math.max(0, Math.min(reading().length - 1, st.read + step)); d.draw(); return true; };
    switch (action) {
      case 'allow.open': change(() => { open = true; st.at = now(); st.read = 0; }); return yes();
      case 'allow.close': close(); return yes();
      case 'allow.pick': return send('allow', { choice: k.option });
      case 'allow.once': return send('allow', {});
      case 'allow.reject': return send('deny', st.note ? { note: st.note } : {});
      case 'allow.read-next': return read(1);
      case 'allow.read-prev': return read(-1);
      case 'allow.clear': change(() => { st.note = ''; }); return yes();
      case 'allow.note': {
        if (window) return no('the window is already open');
        const mine = { close: () => {} };
        window = mine;
        mine.close = d.typeAnswer({
          title: info.title || '', question: `${ask.tool}: ${clean(ask.summary)}\n\nYour note goes to Claude when you press Reject on the pad.`,
          text: st.note, button: 'Use this note',
        }, text => {
          if (window !== mine) return;
          window = null;
          if (text !== null) change(() => { st.note = String(text).trim(); });
          d.draw();
        }) || mine.close;
        return yes();
      }
      default: return no(`unknown action ${action}`);
    }
  }

  // What the knob goes through: the request piece by piece, then each choice in full.
  function reading() {
    const cut = (text, option) => pieces(text).map((lines, i, all) => ({ lines, option, more: i < all.length - 1 }));
    return [...cut(ask.summary, null), ...choices().flatMap(c => cut(`${LABELS[c.id]}: ${c.detail || CHIPS[c.scope].toLowerCase()}`, c.id))];
  }
  const readAt = () => reading()[Math.min(st.read, reading().length - 1)];
  const letter = id => String.fromCharCode(65 + choices().findIndex(c => c.id === id));

  // What a face of this page shows, for render.js.
  function show(b) {
    if (!ask || !open) return null;
    switch (b.face) {
      case 'allow.card': {
        const at = readAt();
        return { label: at.option ? 'In full' : clean(ask.tool).split('__').pop(), count: '', lines: at.lines, more: at.more, back: 'Sessions' };
      }
      case 'allow.choice': {
        const c = choices().find(x => x.id === b.option);
        return { id: c.id, label: LABELS[c.id], chip: CHIPS[c.scope], detail: clean(c.detail), reading: readAt().option === c.id };
      }
      case 'allow.note': return { text: clean(st.note), waiting: !!window };
      default: return null;
    }
  }
  function strip() {
    if (!open) return null;
    const { option } = readAt();
    return {
      label: option === null ? 'Q' : letter(option), at: option === null ? 0 : choices().findIndex(c => c.id === option) + 1,
      of: choices().length + 1, other: canType(), voice: 'NOTE',
    };
  }

  return { update, bind, perform, show, strip, isOpen: () => open };
}

module.exports = { createAllowPage, SETTLE_MS };
