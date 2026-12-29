// The assistant page: a page over the whole key grid that lists the subthreads of an assistant
// the app runs for you (Codex: your Dot). One key anywhere in the layout opens it (the
// "assistant.open" action); key1 is then Back, and every other key one subthread.
//
// An app offers it by having `assistant: { name, threads(config) }` in its provider. threads()
// returns null when there is no source, else a list of
//   { id, title, state, since, url }
// state: working, done, input (needs you) or error; since: ms; url: what a press opens, if any;
// and `sample: true` on made-up ones. Nothing here knows which app it is.
//
// While the page is open it replaces each control's whole binding (bind()), so what is drawn and
// what a press does cannot differ, and a hold on a subthread cannot reach the session under it.
// Kept apart from main.js so it can be tested without a pad.
const C = require('./controls');

const OPEN = 'assistant.open';
const ORDER = { input: 0, error: 1, working: 2, done: 3 };
const BACK = C.KEYS[0].id;
const REST = C.KEYS.slice(1).map(k => k.id);  // the keys after Back
const TURN = REST[REST.length - 1];           // turns the page, when one page is not enough

// Emoji have no glyph in the deck's font and would draw as boxes.
const clean = s => String(s || '').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u20e3]/gu, '').replace(/\s+/g, ' ').trim();

// Waiting on you first, then failed, working, done; the newest first in each.
function arrange(threads) {
  return threads
    .filter(t => t && t.id && Object.hasOwn(ORDER, t.state))
    .map(t => ({ ...t, title: clean(t.title) || 'Untitled', since: Number(t.since) || Date.now() }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.since - a.since);
}

// What buttons without a screen may still do while the page is open: things that act on the chat in
// front, or on the deck. Anything else (a new action too) could act on what the page hides.
const LIVE = new Set(['voice.toggle', 'voice.send-slow', 'voice.call', 'voice.hold', 'stop', 'model.next', 'model.default', 'effort.down', 'effort.up', 'effort.apply', 'app.cycle', 'fireworks', 'none']);
const REMAP = { 'page.toggle': 'assistant.next', 'page.prev': 'assistant.prev', [OPEN]: 'assistant.back' };

// `changed()`: called when the page opens or closes.
function createAssistantPage({ changed = () => {} } = {}) {
  let open = false;
  let page = 0;
  let name = '';
  let list = null; // null: no source

  const perPage = () => (list && list.length > REST.length ? REST.length - 1 : REST.length);
  const pages = () => Math.max(1, Math.ceil((list ? list.length : 0) / perPage()));
  const set = v => { page = 0; if (open !== v) { open = v; changed(); } };
  const close = () => set(false);

  // The active app's subthreads, as of now. `reachable`: some control can still open the page.
  function update(assistant, config, reachable) {
    const threads = assistant ? assistant.threads(config) : null;
    name = assistant ? assistant.name : '';
    list = Array.isArray(threads) ? arrange(threads) : null;
    if (!list || !reachable) close();
    page = Math.min(page, pages() - 1);
  }

  const count = state => (list || []).filter(t => t.state === state).length;
  const summary = () => ({
    name, ready: !!list, sample: !!list && list.some(t => t.sample),
    waiting: count('input'), failed: count('error'), working: count('working'),
  });

  // What a control does and shows now: `b`, its own binding, unless the page is open.
  function bind(id, b) {
    if (!open) return b;
    const kind = C.BY_ID[id].kind;
    if (kind === 'strip') return b;
    if (kind !== 'key') {
      const over = {};
      for (const g of C.fieldsFor(id)) if (b[g]) over[g] = REMAP[b[g]] || (LIVE.has(b[g]) ? b[g] : 'none');
      return over;
    }
    if (id === BACK) return { face: 'assistant.back', single: 'assistant.back' };
    if (id === TURN && pages() > 1) return { face: 'assistant.next', single: 'assistant.next' };
    const t = list[page * perPage() + REST.indexOf(id)];
    return t ? { face: 'assistant.thread', single: 'assistant.thread', thread: t.id } : { face: 'assistant.empty' };
  }

  // Runs one of the page's own actions, for the pressed control k. False: not one of them.
  // `d`: { ok, alert, openUrl, log, repaintAll }
  function perform(d, action, k) {
    const turn = step => { page = (page + step + pages()) % pages(); d.repaintAll(); d.ok(k.index); };
    switch (action) {
      case OPEN:
        if (!list) { d.log('assistant: nothing to show in this app'); d.alert(k.index); return true; }
        set(true);
        d.repaintAll();
        return true;
      case 'assistant.back': close(); d.repaintAll(); return true;
      case 'assistant.next': turn(1); return true;
      case 'assistant.prev': turn(-1); return true;
      case 'assistant.thread': {
        const t = (list || []).find(x => x.id === k.thread);
        if (t && t.url) { d.openUrl(t.url); d.ok(k.index); } else { d.log('assistant: this subthread has nothing to open'); d.alert(k.index); }
        return true;
      }
      default: return false;
    }
  }

  const thread = id => (list || []).find(t => t.id === id) || null;
  return { update, bind, perform, close, summary, thread, isOpen: () => open, page: () => page, pages };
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

module.exports = { createAssistantPage, sampleThreads, OPEN };
