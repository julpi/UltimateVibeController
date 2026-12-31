// A question with choices, answered from the pad: pick one, pick many, or your own words ("Other").
//
// While the session the keys drive waits on a question, Approve and Reject are Answer and Skip and
// nothing else changes. Answer opens the page: the question on the first session key, a choice on
// each of the others. One press answers a pick-one question; on a pick-many one presses tick, and
// Answer's key sends. Several questions asked at once come one after the other, and then all their
// answers on one page before they are sent.
//
// Like the assistant's page (assistant-page.js) it replaces whole bindings, so what a key shows and
// what it does cannot differ. A binding also names the question it is for: a press that began on
// one never answers the next.
// Kept apart from main.js so it can be tested without a pad.
const C = require('./controls');

// Choices that came up less than this long ago are not acted on: the press was for what was there.
const SETTLE_MS = 500;
const GESTURES = [...C.GESTURES, ...C.TURNS];
const LINE = 14; // characters on a line of the question's key, and how many lines it has
const LINES = 5;

// What the other controls do while the page is open. What only makes sense on a session, or would
// send it a message, is off. Stop, Needs you and Project stay.
const REMAP = {
  'page.toggle': 'question.page', 'page.prev': 'question.page-prev',
  'voice.toggle': 'question.other', 'voice.send-slow': 'none', 'voice.call': 'none', 'voice.hold': 'none',
};
const OFF = ['slot.jump', 'slot.hide', 'assistant.open', 'new', 'ship', 'plan', 'code-review', 'model.next', 'model.default',
  'composer.clear', 'effort.up', 'effort.down', 'effort.apply'];
for (const a of OFF) REMAP[a] = 'none';
// These lead somewhere else, so the page closes and they do their own work.
const LEAVES = ['next', 'project.next', 'project.all', 'app.cycle'];

const clean = s => String(s || '').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u20e3]/gu, '').replace(/\s+/g, ' ').trim();
const STAR = /\s*\(recommended\)\s*$/i;
const nameOf = o => clean(o.label.replace(STAR, '')) || clean(o.label);
const letter = n => String.fromCharCode(65 + n);

// A text in pieces the question's key can show, one after the other.
function pieces(text) {
  const lines = [''];
  for (let w of clean(text).split(' ')) {
    while (w.length > LINE) {
      if (lines.at(-1)) lines.push('');
      lines[lines.length - 1] = w.slice(0, LINE);
      w = w.slice(LINE);
      lines.push('');
    }
    const cur = lines.at(-1);
    if (!w) continue;
    if (cur && cur.length + 1 + w.length > LINE) lines.push(w); else lines[lines.length - 1] = cur ? `${cur} ${w}` : w;
  }
  if (!lines.at(-1) && lines.length > 1) lines.pop();
  return Array.from({ length: Math.ceil(lines.length / LINES) }, (_, i) => lines.slice(i * LINES, (i + 1) * LINES));
}

// The keys the page takes: the session keys, the first of them for the question. Too few to choose
// on: every key but those the page needs beside it.
function areaOf(controls) {
  const has = (k, test) => test(controls[k.id] || {});
  let keys = C.KEYS.filter(k => has(k, b => b.face === 'slot' || b.single === 'assistant.open' || /^slot\./.test(b.single || '')));
  if (keys.length < 3) keys = C.KEYS.filter(k => !has(k, b => ['approve', 'reject', 'page.toggle', 'page.prev', ...LEAVES].some(a => GESTURES.some(g => b[g] === a))));
  const [card, ...rest] = keys.map(k => k.id);
  const turned = C.PRESSABLE.some(c => !keys.includes(c) && has(c, b => GESTURES.some(g => b[g] === 'page.toggle' || b[g] === 'page.prev')));
  return { card, rest, turned };
}

// base(id)      the control's binding without this page
// controls()    the layout in force
// canType()     whether a window for "Other" can open
// changed(same) called when controls change what they do; same(id): this one did not
function createQuestionPage({ base, controls, canType = () => true, changed = () => {}, now = Date.now }) {
  let ask = null;
  let info = {};
  let st = null;           // where you are in `ask`, below
  let open = false;
  let window = null;       // the open "Other" window: { q, close }
  let seq = 0;
  const kept = new WeakMap(); // ask -> its st, so ticks outlive Back and a visit to another session

  const fresh = a => ({
    id: ++seq, q: 0, at: 0, page: 0, read: 0,
    given: a.questions.map(() => ({ picks: new Set(), text: '' })),
  });
  const several = () => ask.questions.length > 1;
  const reviewing = () => st.q === ask.questions.length;
  const question = () => ask.questions[st.q];
  const many = () => !reviewing() && question().multiSelect;
  const count = g => g.picks.size + (g.text ? 1 : 0);
  const answerOf = i => {
    const { options, multiSelect } = ask.questions[i];
    const { picks, text } = st.given[i];
    const list = [...options.filter((_, n) => picks.has(n)).map(o => o.label), ...(text ? [text] : [])];
    return multiSelect ? list : list[0];
  };

  // Every change goes through here, so the taps being counted on what changed can be dropped.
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

  // The question the keys are on now, or null. A permission request is not one.
  function update(a, more = {}) {
    info = more;
    const next = a && a.questions ? a : null;
    if (next === ask) return;
    closeWindow();
    change(() => {
      open = false;
      ask = next;
      if (ask && !kept.has(ask)) kept.set(ask, fresh(ask));
      st = ask && kept.get(ask);
    });
  }

  function go(q) {
    closeWindow();
    change(() => Object.assign(st, { q, page: 0, read: 0, at: now() }));
  }
  // On to the next question without an answer; with none left, to the answers.
  function advance() {
    const left = ask.questions.map((_, i) => i).filter(i => !count(st.given[i]));
    go(left.find(i => i > st.q) ?? left[0] ?? ask.questions.length);
  }

  // ---------- what the controls do ----------
  // The keys' contents in order: the choices and "Other", or on the last page the answers.
  function items() {
    if (reviewing()) return ask.questions.map((_, n) => ({ face: 'question.review', single: 'question.edit', option: n }));
    const list = question().options.map((_, n) => ({ face: 'question.option', single: 'question.pick', option: n }));
    if (canType()) {
      const clear = many() && st.given[st.q].text ? { long: 'question.clear' } : {};
      list.push({ face: 'question.other', single: 'question.other', ...clear });
    }
    return list;
  }
  function paging() {
    const area = areaOf(controls());
    const list = items();
    const turn = !area.turned && list.length > area.rest.length ? area.rest.at(-1) : null;
    const per = Math.max(1, area.rest.length - (turn ? 1 : 0));
    return { ...area, list, turn, per, pages: Math.max(1, Math.ceil(list.length / per)) };
  }

  function bind(id) {
    // Open, it lies over any other page: what counts is the layout, not what that page made of it.
    const b = open ? controls()[id] || {} : base(id);
    if (!ask) return b;
    const on = { on: st.id };
    const turns = Object.fromEntries(C.TURNS.filter(g => b[g]).map(g => [g, b[g]]));
    if (open) {
      on.q = st.q;
      const p = paging();
      if (id === p.card) return { face: 'question.card', single: 'question.close', ...on };
      if (id === p.turn) return { face: 'question.page', single: 'question.page', ...on };
      const at = p.rest.indexOf(id);
      if (at !== -1) {
        const item = p.list[Math.min(st.page, p.pages - 1) * p.per + at];
        return item ? { ...item, ...on } : { face: 'blank' };
      }
      if (id === 'knob') Object.assign(turns, { left: 'question.read-prev', right: 'question.read-next' });
    }
    if (b.single === 'reject') return { face: 'question.skip', single: 'question.hold', long: 'question.skip', ...turns, ...on };
    if (b.single === 'approve') {
      if (!open) return { face: 'question.answer', single: 'question.open', ...turns, ...on };
      return many() || reviewing() ? { face: 'question.send', single: 'question.send', ...turns, ...on } : { face: 'blank', single: 'none', ...turns };
    }
    const own = { ...b, ...turns, ...(open && id === 'knob' ? on : {}) };
    for (const g of C.GESTURES) {
      if (b[g] === 'approve') own[g] = open ? 'question.send' : 'question.open';
      else if (b[g] === 'reject') own[g] = 'question.skip';
      else if (open && Object.hasOwn(REMAP, b[g])) own[g] = REMAP[b[g]];
      if (own[g] === 'question.other' && (reviewing() || !canType())) own[g] = 'none';
      if (own[g] !== b[g] && /^question\./.test(own[g])) Object.assign(own, on);
    }
    if (own.single !== b.single) {
      // A key whose press changed shows what it does now, not its own picture or name.
      for (const f of ['image', 'icon', 'label', 'slot']) delete own[f];
      if (own.single === 'question.other') Object.assign(own, { face: 'voice', label: 'Other' });
      else own.face = /^question\.page/.test(own.single) ? 'question.page' : 'blank';
    }
    return own;
  }

  // Runs one of the page's own actions, for the pressed control k (its binding's fields and index).
  // False: not one of them. `d`: { ok, alert, log, repaintAll, answerQuestion, typeAnswer }
  //   answerQuestion(ask, 'allow' or 'deny', answers)   null, or why it was not sent
  //   typeAnswer({ title, question, ticked, text }, done)   opens the window; returns what closes it.
  //                                                     done(text), or done(null) if it was closed
  function perform(d, action, k) {
    if (!/^question\./.test(action)) {
      if (LEAVES.includes(action)) close();
      return false;
    }
    const no = why => { d.log(`question: ${why}`); d.alert(k.index); return true; };
    const yes = () => { d.repaintAll(); d.ok(k.index); return true; };
    if (!ask || k.on !== st.id || (k.q !== undefined && !(open && k.q === st.q))) return no('the keys changed under this press');
    const soon = () => now() - st.at < SETTLE_MS;
    const send = (behavior, answers) => {
      const why = d.answerQuestion(ask, behavior, answers);
      return why ? no(why) : yes();
    };
    const sendAll = () => send('allow', Object.fromEntries(ask.questions.map((q, i) => [q.question, answerOf(i)])));
    const done = () => { if (!several()) return sendAll(); advance(); return yes(); };
    const turn = step => { const n = paging().pages; change(() => { st.page = (Math.min(st.page, n - 1) + step + n) % n; }); return yes(); };
    const read = step => {
      st.read = Math.max(0, Math.min(reading().length - 1, st.read + step));
      const { option } = reading()[st.read];
      if (option !== null) change(() => { st.page = Math.floor(option / paging().per); });
      d.repaintAll();
      return true;
    };
    const given = st.given[st.q];
    switch (action) {
      case 'question.open': change(() => { open = true; st.at = now(); st.read = 0; }); return yes();
      case 'question.close': close(); return yes();
      case 'question.hold': return no('hold Skip to skip');
      case 'question.skip': return send('deny');
      case 'question.page': return turn(1);
      case 'question.page-prev': return turn(-1);
      case 'question.read-next': return read(1);
      case 'question.read-prev': return read(-1);
      case 'question.edit': if (soon()) return no('the answers only just came up'); go(k.option); return yes();
      case 'question.pick':
        if (soon()) return no('the choices only just came up');
        if (many()) { if (!given.picks.delete(k.option)) given.picks.add(k.option); return yes(); }
        Object.assign(given, { picks: new Set([k.option]), text: '' });
        return done();
      case 'question.clear': change(() => { given.text = ''; }); return yes();
      case 'question.other': {
        if (window) return no('the window is already open');
        const mine = { q: st.q, close: () => {} };
        window = mine;
        const { options } = question();
        mine.close = d.typeAnswer({
          title: info.title || '', question: question().question, text: given.text,
          ticked: many() ? options.filter((_, n) => given.picks.has(n)).map(nameOf) : [],
        }, text => {
          if (window !== mine) return; // answered elsewhere, or you moved on
          window = null;
          const words = text === null ? null : String(text).trim();
          if (words && !many()) {
            Object.assign(given, { picks: new Set(), text: words });
            done();
          } else if (words !== null && many()) change(() => { given.text = words; });
          d.repaintAll();
        }) || mine.close;
        return yes();
      }
      case 'question.send':
        if (soon()) return no('the answers only just came up');
        if (sending().inactive) return no('nothing to send yet');
        return reviewing() ? sendAll() : done();
      default: return no(`unknown action ${action}`);
    }
  }

  // ---------- what the controls show ----------
  // What the knob goes through: the question piece by piece, then each choice in full.
  function reading() {
    const cut = (text, option) => pieces(text).map((lines, i, all) => ({ lines, option, more: i < all.length - 1 }));
    if (reviewing()) return [...cut('Send these answers?', null), ...ask.questions.flatMap((q, n) => cut(`${q.question} ${said(n)}`, n))];
    return [...cut(question().question, null), ...question().options.flatMap((o, n) => cut([nameOf(o), clean(o.description)].filter(Boolean).join(': '), n))];
  }
  const readAt = () => reading()[Math.min(st.read, reading().length - 1)];
  // An answer in words, for the last page.
  const said = i => [...ask.questions[i].options.filter((_, n) => st.given[i].picks.has(n)).map(nameOf), ...(st.given[i].text ? [`"${clean(st.given[i].text)}"`] : [])].join(', ');
  const sending = () => {
    if (reviewing()) return { label: 'Send all', inactive: false };
    const n = many() ? count(st.given[st.q]) : 0;
    return { label: several() ? 'Next' : n ? `Send ${n}` : 'Send', inactive: !n || !!window };
  };

  // What a face of this page shows, for render.js.
  function show(b) {
    if (!ask) return null;
    const at = open ? readAt() : null;
    switch (b.face) {
      case 'question.answer': return { title: info.title || '', text: clean(ask.questions[0].question), count: ask.questions.length };
      case 'question.card': return {
        label: at.option === null ? clean(reviewing() ? 'Answers' : question().header) || 'Question' : `${reviewing() ? at.option + 1 : letter(at.option)} in full`,
        count: several() && !reviewing() ? `${st.q + 1}/${ask.questions.length}` : '', lines: at.lines, more: at.more, title: info.title || '',
      };
      case 'question.option': {
        const o = question().options[b.option];
        return {
          letter: letter(b.option), many: many(), on: st.given[st.q].picks.has(b.option), star: STAR.test(o.label),
          label: nameOf(o), description: clean(o.description), reading: at.option === b.option,
        };
      }
      case 'question.other': return { many: many(), text: clean(st.given[st.q].text), waiting: !!window };
      case 'question.review': return { header: clean(ask.questions[b.option].header) || `Question ${b.option + 1}`, answer: said(b.option), reading: at.option === b.option };
      case 'question.send': return sending();
      default: return null;
    }
  }
  // What the strip says while the page is open: what the knob is on, and whether Voice is Other.
  function strip() {
    if (!open) return null;
    const { option } = readAt();
    const of = (reviewing() ? ask.questions.length : question().options.length) + 1;
    return { label: option === null ? 'Q' : reviewing() ? String(option + 1) : letter(option), at: option === null ? 0 : option + 1, of, other: canType() && !reviewing() };
  }

  return { update, bind, perform, close, show, strip, isOpen: () => open, page: () => (open ? Math.min(st.page, paging().pages - 1) : 0), pages: () => (open ? paging().pages : 1), perPage: () => (open ? paging().per : 1) };
}

module.exports = { createQuestionPage, SETTLE_MS };
