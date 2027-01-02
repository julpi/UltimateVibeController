// The other choices of a permission request, on the pad: hold Approve, and what the request offers
// comes up over the session keys: Allow once, which is Approve's own tap, Always allow, and Allow and
// switch to Auto. Hold Reject, and a window takes a note that goes to Claude with the rejection.
//
// Taps do what they always did, and until Approve is held no other key changes. On the page a
// choice acts at once: the hold was the second thought. Approve still allows once, Reject rejects.
//
// A `claude rc` request says itself what it offers. For a card of the Claude app (`ask.app`) the deck has
// to look at the card, which takes a moment: the page opens at once with Allow once dimmed, and fill() adds
// what the card offers. There a held Reject opens the card's own field for the note.
//
// Built like the page of a question's choices (question-page.js): it replaces whole bindings, and a
// binding names the request it is for, so a press that began on one never answers the next.
const C = require('./controls');
const { t } = require('./locale');
const { SETTLE_MS, OFF, LEAVES, areaOf, pieces, clean } = require('./question-page');

const GESTURES = [...C.GESTURES, ...C.TURNS];
const REMAP = {
  'page.toggle': 'allow.close', 'page.prev': 'allow.close',
  'voice.toggle': 'none', 'voice.send-slow': 'none', 'voice.call': 'none', 'voice.hold': 'none',
};
for (const a of OFF) REMAP[a] = 'none';

const ONCE = { id: 'once', scope: 'request', detail: '' };
const NAMES = { once: () => t('allow.once'), always: () => t('allow.always'), auto: () => t('allow.auto') };
// How far a choice reaches, as the plugin names it (plugin/hooks/link.mjs, choicesOf).
const CHIPS = {
  request: () => t('allow.request'), acceptEdits: () => t('allow.acceptEdits'), session: () => t('allow.session'),
  lasting: () => t('allow.lasting'), localSettings: () => t('allow.localSettings'), projectSettings: () => t('allow.projectSettings'), userSettings: () => t('allow.userSettings'),
};
const known = c => c && c.id !== ONCE.id && Object.hasOwn(NAMES, c.id) && Object.hasOwn(CHIPS, c.scope);

// base(id)      the control's binding without this page
// controls()    the layout in force
// canType()     whether a window for the note can open
// changed(same) called when controls change what they do; same(id): this one did not
function createAllowPage({ base, controls, canType = () => true, changed = () => {}, now = Date.now }) {
  let ask = null;
  let info = {};
  let st = null;     // { id, at, read } for `ask`
  let open = false;
  let window = null; // the open window for the note
  let seq = 0;

  // A card of the app gets no answer from here before it was read: until then there is no telling what it asks.
  const unread = () => !!ask.app && !ask.label;
  const choices = () => [ONCE, ...ask.choices.filter(known)];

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
  const close = () => { if (open) change(() => { open = false; }); };
  // What holding Reject does meanwhile. The layout's own hold wins, but for clearing the message box:
  // these sessions have none.
  const rejectHold = b => (canType() && (!b.long || b.long === 'composer.clear') ? { long: 'allow.note' } : {});

  // The request the keys are on now, or null. A question has its own page, and a plugin from before
  // this page sends no choices.
  function update(a, more = {}) {
    info = more;
    const next = a && !a.questions && Array.isArray(a.choices) ? a : null;
    if (next === ask) return;
    closeWindow();
    change(() => {
      open = false;
      ask = next;
      st = ask && { id: ++seq, at: 0, read: 0 };
    });
  }

  // What a look at the app's card found, for the `a` it was for: { summary, choices } or { error }.
  function fill(a, found) {
    if (a !== ask || !open) return;
    change(() => {
      Object.assign(ask, { label: found.label, summary: found.error ? t('allow.unread') : found.summary, choices: found.choices || [] });
      Object.assign(st, { id: ++seq, at: now(), read: 0 }); // what just came up is not for a press already begun
    });
  }

  function bind(id) {
    const b = open ? controls()[id] || {} : base(id);
    if (!ask) return b;
    const on = { on: st.id };
    if (!open) {
      if (b.single === 'approve' && !b.long) return { ...b, long: 'allow.open', ...on };
      return b.single === 'reject' && rejectHold(b).long ? { ...b, ...rejectHold(b), ...on } : b;
    }
    const items = choices().map(c => ({ face: 'allow.choice', single: 'allow.pick', option: c.id }));
    const area = areaOf(controls(), items.length + 1);
    if (id === area.card) return { face: 'allow.card', single: 'allow.close', ...on };
    const at = area.rest.indexOf(id);
    if (at !== -1) return items[at] ? { ...items[at], ...on } : { face: 'blank' };
    const turns = Object.fromEntries(C.TURNS.filter(g => b[g]).map(g => [g, b[g]]));
    if (id === 'knob') Object.assign(turns, { left: 'allow.read-prev', right: 'allow.read-next' });
    if (b.single === 'approve') return { face: 'allow.once', single: 'allow.once', ...turns, ...on };
    if (b.single === 'reject') return { face: 'allow.reject', single: 'allow.reject', ...rejectHold(b), ...turns, ...on };
    const own = { ...b, ...turns, ...(id === 'knob' ? on : {}) };
    for (const g of C.GESTURES) {
      if (b[g] === 'approve') own[g] = 'allow.once';
      else if (b[g] === 'reject') own[g] = 'allow.reject';
      else if (Object.hasOwn(REMAP, b[g])) own[g] = REMAP[b[g]];
      if (own[g] !== b[g] && /^allow\./.test(own[g])) Object.assign(own, on);
    }
    if (own.single !== b.single) {
      for (const f of ['image', 'icon', 'label', 'slot']) delete own[f];
      own.face = own.single === 'allow.close' ? 'allow.page' : 'blank';
    }
    return own;
  }

  // Runs one of the page's own actions, for the pressed control k. False: not one of them.
  // `d`: { ok, alert, log, draw, answerRequest, typeAnswer, readCard, cardNote }
  //   answerRequest(ask, 'allow' or 'deny', { choice, note }, index)   null, or why it was not sent
  //   typeAnswer(opts, done)                                    as for question-page.js
  //   readCard(ask), cardNote(ask, k)                           a card of the app: look at it, open its note
  function perform(d, action, k) {
    if (!/^allow\./.test(action)) {
      if (LEAVES.includes(action)) close();
      return false;
    }
    const no = why => { d.log(`allow: ${why}`); d.alert(k.index); return true; };
    const yes = () => { d.ok(k.index); return true; }; // which draws what changed, and only that
    if (!ask || k.on !== st.id || (action !== 'allow.note' && open === (action === 'allow.open'))) return no('the keys changed under this press');
    const send = (behavior, more) => {
      if (unread()) return no('the card was not read');
      if (now() - st.at < SETTLE_MS) return no('the choices only just came up');
      const why = d.answerRequest(ask, behavior, more, k.index);
      if (why) return no(why);
      if (ask && ask.app) close(); // the app is slower to say that it was answered
      return yes();
    };
    const read = step => { st.read = Math.max(0, Math.min(reading().length - 1, st.read + step)); d.draw(); return true; };
    switch (action) {
      case 'allow.open':
        change(() => {
          open = true; st.at = now(); st.read = 0;
          if (ask.app) Object.assign(ask, { label: '', summary: t('allow.reading'), choices: [] });
        });
        if (ask.app) d.readCard(ask);
        return yes();
      case 'allow.close': close(); return yes();
      case 'allow.pick': return send('allow', k.option === ONCE.id ? {} : { choice: k.option });
      case 'allow.once': return send('allow', {});
      case 'allow.reject': return send('deny', {});
      case 'allow.read-next': return read(1);
      case 'allow.read-prev': return read(-1);
      case 'allow.note': {
        if (ask.app) { d.cardNote(ask, k); return yes(); }
        if (window) return no('the window is already open');
        const mine = { close: () => {} };
        window = mine;
        const about = ask;
        mine.close = d.typeAnswer({
          title: info.title || '', text: '', button: t('window.reject'),
          question: `${ask.tool}: ${clean(ask.summary)}\n\n${t('window.rejectHint')}`,
        }, text => {
          if (window !== mine) return; // answered elsewhere meanwhile
          window = null;
          const note = String(text || '').trim();
          if (!note) return;
          const why = d.answerRequest(about, 'deny', { note });
          if (why) no(why); else yes();
        }) || mine.close;
        return yes();
      }
      default: return no(`unknown action ${action}`);
    }
  }

  // What the knob goes through: the request piece by piece, then each choice in full.
  function reading() {
    const cut = (text, option) => pieces(text).map((lines, i, all) => ({ lines, option, more: i < all.length - 1 }));
    return [...cut(ask.summary, null), ...choices().flatMap(c => cut(`${NAMES[c.id]()}: ${[CHIPS[c.scope]().toLowerCase(), c.detail].filter(Boolean).join(', ')}`, c.id))];
  }
  const readAt = () => reading()[Math.min(st.read, reading().length - 1)];
  const letter = id => String.fromCharCode(65 + choices().findIndex(c => c.id === id));

  // What a face of this page shows, for render.js.
  function show(b) {
    if (!ask || !open) return null;
    switch (b.face) {
      case 'allow.card': {
        const at = readAt();
        return { label: at.option ? t('allow.inFull') : clean(ask.tool).split('__').pop(), count: '', lines: at.lines, more: at.more, back: t('question.sessions') };
      }
      case 'allow.choice': {
        const c = choices().find(x => x.id === b.option);
        return { id: c.id, label: NAMES[c.id](), chip: CHIPS[c.scope](), detail: clean(c.detail), reading: readAt().option === c.id, ...(unread() ? { off: true } : {}) };
      }
      case 'allow.once': case 'allow.reject': return unread() ? { off: true } : null;
      default: return null;
    }
  }
  function strip() {
    if (!open) return null;
    const { option } = readAt();
    return {
      label: option === null ? t('question.short') : letter(option), at: option === null ? 0 : choices().findIndex(c => c.id === option) + 1,
      of: choices().length + 1, other: false,
    };
  }

  // Which choice a tap on Approve is, for the circle on that key.
  const tap = () => (ask ? ONCE.id : null);

  return { update, fill, bind, perform, show, strip, tap, isOpen: () => open };
}

module.exports = { createAllowPage, SETTLE_MS };
