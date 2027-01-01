// The assistant page: a page over the session keys that lists the subthreads of an assistant the
// app runs for you (Codex: your Dot). One key anywhere in the layout opens it (the
// "assistant.open" action); that key is then Back, and every session key one subthread. The other
// keys stay where they are if they mean something to an assistant (REMAP below).
//
// An app offers it by having `assistant: { name, url, threads(config) }` in its provider. url opens
// the chat with the assistant itself, if there is a link to it.
// `available(config)`, if it has one, returns false when it is sure you have none (not set up, or not
// in your plan); anything else counts as yes, and opening it is then up to the app. threads()
// returns null when there is no source, and then the key opens the assistant itself; else a list of
//   { id, title, state, since, url }
// state: working, done, input (needs you) or error; since: ms; url: what a press opens, if any;
// and `sample: true` on made-up ones. Nothing here knows which app it is.
//
// While the page is open it replaces each session key's whole binding (bind()), so what is drawn
// and what a press does cannot differ, and a hold on a subthread cannot reach the session under it.
// Kept apart from main.js so it can be tested without a pad.
const C = require('./controls');
const { t } = require('./locale');

const OPEN = 'assistant.open';
const ORDER = { input: 0, error: 1, working: 2, done: 3 };
const GESTURES = ['single', 'double', 'triple', 'long', 'left', 'right'];

// The keys sessions are shown on, and the assistant's own.
const sessionKeys = controls => C.KEYS.filter(k => {
  const b = controls[k.id] || {};
  return b.face === 'slot' || b.single === OPEN || /^slot\./.test(b.single || '');
});

// The keys the page takes, in a layout: `back`, the `rest` in key order, and `turn`, the one of
// them that turns the page when one page is not enough (null when another control still does).
// `opener`: the control that opened the page, which is Back if it is one of these keys.
function areaOf(controls, opener = null) {
  const has = (k, test) => test(controls[k.id] || {});
  let keys = sessionKeys(controls);
  // Too few to list anything on: the whole grid, but for the key that goes on to the next project.
  if (keys.length < 3) keys = C.KEYS.filter(k => !has(k, b => GESTURES.some(g => b[g] === 'project.next')));
  const back = (keys.find(k => k.id === opener) || keys.find(k => has(k, b => b.single === OPEN)) || keys[0]).id;
  const rest = keys.map(k => k.id).filter(id => id !== back);
  const turned = C.PRESSABLE.some(k => !keys.includes(k) && has(k, b => GESTURES.some(g => b[g] === 'page.toggle' || b[g] === 'page.prev')));
  return { back, rest, turn: turned ? null : rest[rest.length - 1] };
}

// The assistant an app offers now, or null. Not being able to tell is not a no: the app then shows
// its own way to set one up.
const offered = (assistant, config) => (assistant && (!assistant.available || assistant.available(config) !== false) ? assistant : null);

// Emoji have no glyph in the deck's font and would draw as boxes.
const clean = s => String(s || '').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u20e3]/gu, '').replace(/\s+/g, ' ').trim();

// Waiting on you first, then failed, working, done; the newest first in each.
function arrange(threads) {
  return threads
    .filter(t => t && t.id && Object.hasOwn(ORDER, t.state))
    .map(x => ({ ...x, title: clean(x.title) || t('session.thread'), since: Number(x.since) || Date.now() }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.since - a.since);
}

// What the controls beside the page do differently while it is open. Page and Needs you are about
// the subthreads, and New, of which an assistant has none, opens its chat. What only makes sense in
// a coding session is off: Ship, Plan and Model type into the message box, so in the assistant's
// chat they could send "push", "/plan" or a model's name as a message. The rest (Approve, Reject,
// Stop, Voice, the knob) acts on the chat on screen, as always. Project stays too: the assistant is
// one of the places it goes through (actions.js), so it leads out of the page.
const REMAP = {
  'page.toggle': 'assistant.next', 'page.prev': 'assistant.prev', [OPEN]: 'assistant.back',
  new: 'assistant.chat', next: 'assistant.waiting',
  'slot.jump': 'none', 'slot.hide': 'none',
  ship: 'none', plan: 'none', 'code-review': 'none', 'model.next': 'none', 'model.default': 'none',
};
// What Needs you and New do depends on the place the Project key is on, not on the page: while it
// is on another one, they are the ordinary keys.
const PLACED = ['new', 'next'];
const FACES = { 'assistant.chat': 'assistant.chat', 'assistant.waiting': 'assistant.waiting', none: 'blank' };

// `changed()`: called when the page opens or closes.
function createAssistantPage({ changed = () => {} } = {}) {
  let open = false;
  let page = 0;
  let away = false;    // the page is open, but the Project key is on another place (peeking)
  let name = '';
  let url = null;
  let list = null; // null: no source
  let controls = {};   // the layout in force
  let opener = null;   // the control that opened the page
  let reachable = false; // some control opens the page
  let area = areaOf(controls);

  const perPage = () => (area.turn && list && list.length > area.rest.length ? area.rest.length - 1 : area.rest.length);
  const pages = () => Math.max(1, Math.ceil((list ? list.length : 0) / perPage()));
  const set = v => { page = 0; away = false; if (open !== v) { open = v; changed(); } };
  const close = () => { set(false); opener = null; };

  // The active app's subthreads, as of now, and the controls of the layout in force.
  function update(assistant, config, inForce) {
    controls = inForce;
    reachable = Object.values(controls).some(b => GESTURES.some(g => b[g] === OPEN));
    area = areaOf(controls, opener);
    const threads = assistant ? assistant.threads(config) : null;
    name = assistant ? assistant.name : '';
    url = (assistant && assistant.url) || null;
    list = Array.isArray(threads) ? arrange(threads) : null;
    if (!list || !reachable) close();
    page = Math.min(page, pages() - 1);
  }

  const count = state => (list || []).filter(t => t.state === state).length;
  const summary = () => ({
    name, ready: !!(list || url), known: !!list, sample: !!list && list.some(t => t.sample),
    waiting: count('input'), failed: count('error'), working: count('working'),
  });

  // What a control does and shows now: `b`, its own binding, unless the page is open.
  const bind = (id, b) => (open ? over(id, b) : b);
  // Whether opening or closing the page changes what this control does.
  const changes = (id, b) => JSON.stringify(over(id, b)) !== JSON.stringify(b);
  function over(id, b) {
    if (id === area.back) return { face: 'assistant.back', single: 'assistant.back' };
    const at = area.rest.indexOf(id);
    if (at === -1) {
      const own = { ...b };
      for (const g of GESTURES) if (Object.hasOwn(REMAP, b[g]) && !(away && PLACED.includes(b[g]))) own[g] = REMAP[b[g]] === 'assistant.chat' && !url ? 'none' : REMAP[b[g]];
      // A key whose press changed shows what it does now, not its own picture or name.
      if (own.single !== b.single && FACES[own.single]) { own.face = FACES[own.single]; delete own.image; delete own.icon; delete own.label; }
      return own;
    }
    if (id === area.turn && pages() > 1) return { face: 'assistant.next', single: 'assistant.next' };
    const t = (list || [])[page * perPage() + at];
    return t ? { face: 'assistant.thread', single: 'assistant.thread', thread: t.id } : { face: 'assistant.empty' };
  }

  // Runs one of the page's own actions, for the pressed control k. False: not one of them.
  // `d`: { ok, alert, openUrl, log, repaintAll }
  function perform(d, action, k) {
    const turn = step => { page = (page + step + pages()) % pages(); d.repaintAll(); d.ok(k.index); };
    switch (action) {
      case OPEN:
        // Nothing to list: straight to the assistant itself.
        if (!list && url) { d.openUrl(url); d.ok(k.index); return true; }
        if (!list) { d.log('assistant: nothing to show in this app'); d.alert(k.index); return true; }
        // Already open: only the Project key gets here, coming back to the assistant.
        if (open) { away = false; changed(); d.repaintAll(); return true; }
        opener = k.id;
        area = areaOf(controls, opener);
        set(true);
        d.repaintAll();
        return true;
      case 'assistant.back': close(); d.repaintAll(); return true;
      case 'assistant.next': turn(1); return true;
      case 'assistant.prev': turn(-1); return true;
      case 'assistant.chat':
        if (url) { d.openUrl(url); d.ok(k.index); } else d.alert(k.index);
        return true;
      // The subthread that has waited longest on you, else the one that failed first.
      case 'assistant.waiting': {
        const t = waiting()[0];
        if (!t) d.ok(k.index); else if (t.url) { d.openUrl(t.url); d.ok(k.index); } else { d.log('assistant: this subthread has nothing to open'); d.alert(k.index); }
        return true;
      }
      case 'assistant.thread': {
        const t = (list || []).find(x => x.id === k.thread);
        if (t && t.url) { d.openUrl(t.url); d.ok(k.index); } else { d.log('assistant: this subthread has nothing to open'); d.alert(k.index); }
        return true;
      }
      default: return false;
    }
  }

  // What Needs you goes through on the page: those waiting on you, longest first, then the failed.
  const waiting = () => ['input', 'error'].flatMap(s => (list || []).filter(t => t.state === s).reverse());
  // The Project key moves on to another place while the page stays.
  // changed() first, so changes() still says that New and Needs you do something else here.
  const peek = () => { if (open && !away) { changed(); away = true; } };
  // Whether the page can be opened: there is something to list, and a key of its own for it.
  const canOpen = () => !!list && reachable;
  // The real subthreads that need you, longest wait first. Made-up ones would send a press nowhere.
  const needs = () => (list || []).filter(t => !t.sample && t.url && (t.state === 'input' || t.state === 'error')).sort((a, b) => a.since - b.since);
  const thread = id => (list || []).find(t => t.id === id) || null;
  return { update, bind, changes, perform, close, peek, canOpen, needs, waiting, summary, thread, isOpen: () => open, isPlace: () => open && !away, page: () => page, pages, perPage };
}

// Made-up subthreads, to try the page before an app can supply real ones.
function sampleThreads(now = Date.now()) {
  const min = 60e3;
  return [
    ['input', 'Pick a hotel for the May trip', 4], ['input', 'Confirm the dentist slot', 52],
    ['error', 'Export the photo archive', 38],
    ['working', 'Compare standing desks', 1], ['working', 'Weekly reading list', 9], ['working', 'Track the parcel', 16],
    ['working', 'Draft the newsletter', 25], ['working', 'Watch flight prices', 71], ['working', 'Sort the recipe notes', 130],
    ['done', 'Book the bike service', 95], ['done', 'Summarise the lease', 200], ['done', 'Plan the garden beds', 420],
    ['done', 'Renew the library card', 900], ['done', 'Find a piano teacher', 1500], ['done', 'Clean up the contacts', 2900],
    ['done', 'Translate the menu', 4300],
  ].map(([state, title, ago], i) => ({ id: `sample-${i + 1}`, state, title, since: now - ago * min, sample: true }));
}

module.exports = { sessionKeys, createAssistantPage, areaOf, offered, sampleThreads, OPEN };
